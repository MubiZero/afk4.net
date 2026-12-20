using System.Buffers;
using System.Text.Json;
using AFK4.Player.Shell.Identity;
using AFK4.Player.Shell.Realtime;
using AFK4.Player.Shell.Workstation;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Player.Shell.Web;

/// <summary>
/// Мост хост ↔ страница оболочки, версия 2 (спека оболочки, §4.4). Конверт — общий из
/// @afk4/host-bridge: запрос {type, requestId, payload}, ответ host:response, событие {type,
/// payload}. Имена и тела — из ShellBridgeContracts, те же, что у страницы.
/// </summary>
public sealed class ShellBridgeHost(
    IShellAgentRequests agent,
    DevicePlayerSession session,
    Func<PlayerShellStateDto?> latestState,
    ISystemControls? system = null,
    IAppWindowControl? appWindows = null,
    PlayerPreferences? preferences = null)
{
    /// <summary>Язык, выбранный на экране; живёт до выхода игрока.</summary>
    public string? Locale { get; private set; }

    /// <summary>Вход или выход поменял, кто за ПК: окну надо разослать auth.changed.</summary>
    public event Action<ShellAuthStateDto>? AuthChanged;

    /// <summary>Агент запустил игру: окну пора отступить и выпустить её окно вперёд.</summary>
    public event Action? AppLaunched;

    /// <summary>Хост сам поменял звук или раскладку («Мои настройки» или их возврат): странице — system.changed.</summary>
    public event Action<ShellSystemStateDto>? SystemChanged;

    /// <summary>
    /// Вернуть настройки клуба: игрок вышел, сессия кончилась, хост закрывается. Повторный вызов
    /// ничего не делает — возвращать уже нечего.
    /// </summary>
    public void RestorePreferences()
    {
        if (preferences?.Restore() == true && system is not null)
        {
            SystemChanged?.Invoke(system.Read());
        }
    }

    /// <summary>Новое состояние агента: кончилась сессия — настройки клуба возвращаются без просьбы страницы.</summary>
    public void ObserveState(PlayerShellStateDto state)
    {
        if (preferences?.ObserveSession(state.SessionId) == true && system is not null)
        {
            SystemChanged?.Invoke(system.Read());
        }
    }

    public async Task<string> HandleAsync(string requestJson, CancellationToken cancellationToken)
    {
        string requestId;
        string type;
        JsonElement payload;
        try
        {
            using var document = JsonDocument.Parse(requestJson);
            var root = document.RootElement;
            requestId = root.TryGetProperty("requestId", out var id) && id.ValueKind == JsonValueKind.String ? id.GetString()! : "";
            type = root.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString()! : "";
            payload = root.TryGetProperty("payload", out var p) ? p.Clone() : default;
        }
        catch (JsonException)
        {
            return Error("", ShellPipeErrorCodeNames.InvalidPayload, "The request is not valid JSON.");
        }

        return type switch
        {
            ShellBridgeRequestTypeNames.ShellReady => Ok(requestId, new ShellSnapshotDto(latestState(), session.Current, system?.Read())),
            ShellBridgeRequestTypeNames.AuthSignIn => await SignInAsync(requestId, payload, cancellationToken),
            ShellBridgeRequestTypeNames.AuthSignOut => await SignOutAsync(requestId, cancellationToken),
            ShellBridgeRequestTypeNames.AuthRefresh => await RefreshAuthAsync(requestId, cancellationToken),
            ShellBridgeRequestTypeNames.AppLaunch => await LaunchAsync(requestId, payload, cancellationToken),
            ShellBridgeRequestTypeNames.AppFocus => FocusApp(requestId, payload),
            ShellBridgeRequestTypeNames.AppClose => await CloseAppAsync(requestId, payload, cancellationToken),
            ShellBridgeRequestTypeNames.AssistCall => await AskAgentAsync(
                requestId, ShellPipeRequestTypeNames.Assist, new Dictionary<string, string>(), cancellationToken),
            ShellBridgeRequestTypeNames.MaintenanceReturn => await AskAgentAsync(
                requestId, ShellPipeRequestTypeNames.MaintenanceReturn, new Dictionary<string, string>(), cancellationToken),
            ShellBridgeRequestTypeNames.UiSetLocale => SetLocale(requestId, payload),
            ShellBridgeRequestTypeNames.ShowcaseImpression => await ImpressionAsync(requestId, payload, cancellationToken),
            ShellBridgeRequestTypeNames.SystemSetVolume or ShellBridgeRequestTypeNames.SystemSetMicMuted
                or ShellBridgeRequestTypeNames.SystemSetLayout when system is not null => ChangeSystem(requestId, type, payload),
            ShellBridgeRequestTypeNames.SystemApplyPreferences when preferences is not null => ApplyPreferences(requestId, payload),
            _ => Error(requestId, ShellBridgeErrorCodeNames.NotSupported, $"The shell host does not handle '{type}' yet.")
        };
    }

    /// <summary>Событие для страницы: {type, payload}.</summary>
    public static string Event(string type, object? payload) =>
        Envelope(writer =>
        {
            writer.WriteString("type", type);
            WritePayload(writer, payload);
        });

    private async Task<string> SignInAsync(string requestId, JsonElement payload, CancellationToken cancellationToken)
    {
        var phone = ReadString(payload, "phone");
        var pin = ReadString(payload, "pin");
        if (string.IsNullOrWhiteSpace(phone) || string.IsNullOrWhiteSpace(pin))
        {
            return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "auth.signIn needs a phone and a PIN.");
        }

        // Удачный ответ пуст: сам вход приходит от агента кадром auth и доезжает до страницы
        // событием auth.changed — тем же путём, что и вход по QR.
        return await AskAgentAsync(
            requestId,
            ShellPipeRequestTypeNames.SignInPin,
            new Dictionary<string, string> { ["phone"] = phone, ["pin"] = pin },
            cancellationToken);
    }

    private async Task<string> SignOutAsync(string requestId, CancellationToken cancellationToken)
    {
        await session.SignOutAsync(cancellationToken);
        Locale = null;
        RestorePreferences();
        var signedOut = session.Current;
        AuthChanged?.Invoke(signedOut);
        return Ok(requestId, signedOut);
    }

    /// <summary>
    /// Страница получила 401. Доступ мог просто истечь за время обрыва связи — тогда хост
    /// обновляет его и игрок остаётся за своей сессией; сервер отказал и обновлению — вход кончился.
    /// </summary>
    private async Task<string> RefreshAuthAsync(string requestId, CancellationToken cancellationToken)
    {
        if (await session.EnsureFreshAsync(cancellationToken, force: true))
        {
            Locale = null;
            if (!session.Current.SignedIn)
            {
                RestorePreferences();
            }

            AuthChanged?.Invoke(session.Current);
        }

        return Ok(requestId, session.Current);
    }

    private Task<string> LaunchAsync(string requestId, JsonElement payload, CancellationToken cancellationToken)
    {
        var appId = ReadString(payload, "appId");
        return string.IsNullOrWhiteSpace(appId)
            ? Task.FromResult(Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "app.launch needs an appId."))
            : AskAgentAsync(
                requestId,
                ShellPipeRequestTypeNames.Launch,
                new Dictionary<string, string> { ["appId"] = appId },
                cancellationToken,
                onOk: () => AppLaunched?.Invoke());
    }

    /// <summary>«Вернуться»: окна игры ищет хост — служба в сессии 0 окон игрока не видит.</summary>
    private string FocusApp(string requestId, JsonElement payload)
    {
        if (!Guid.TryParse(ReadString(payload, "launchId"), out var launchId))
        {
            return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "app.focus needs a launchId.");
        }

        var app = latestState()?.LaunchedApps?.FirstOrDefault(candidate => candidate.LaunchId == launchId);
        if (app is null)
        {
            return Error(requestId, ShellPipeErrorCodeNames.AppNotRunning, "This app is no longer running.");
        }

        return appWindows?.Focus(app.ProcessIds) == true
            ? Ok(requestId, null)
            : Error(requestId, ShellBridgeErrorCodeNames.AppWindowNotFound, "The app has no window to bring back yet.");
    }

    private Task<string> CloseAppAsync(string requestId, JsonElement payload, CancellationToken cancellationToken)
    {
        var launchId = ReadString(payload, "launchId");
        return !Guid.TryParse(launchId, out _)
            ? Task.FromResult(Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "app.close needs a launchId."))
            : AskAgentAsync(requestId, ShellPipeRequestTypeNames.CloseApp, new Dictionary<string, string> { ["launchId"] = launchId! }, cancellationToken);
    }

    /// <summary>Показ карточки витрины — агенту: он решает, что считать, и копит суммы.</summary>
    private Task<string> ImpressionAsync(string requestId, JsonElement payload, CancellationToken cancellationToken)
    {
        var cardId = ReadString(payload, "cardId");
        var shownMs = ReadInt(payload, "shownMs");
        return string.IsNullOrWhiteSpace(cardId) || shownMs is null or < 0
            ? Task.FromResult(Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "showcase.impression needs a cardId and shownMs."))
            : AskAgentAsync(
                requestId,
                ShellPipeRequestTypeNames.ShowcaseImpression,
                new Dictionary<string, string>
                {
                    ["cardId"] = cardId,
                    ["shownMs"] = shownMs.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)
                },
                cancellationToken);
    }

    private string SetLocale(string requestId, JsonElement payload)
    {
        var locale = ReadString(payload, "locale");
        if (string.IsNullOrWhiteSpace(locale))
        {
            return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, "ui.setLocale needs a locale.");
        }

        Locale = locale;
        return Ok(requestId, null);
    }

    /// <summary>Ответ — что стало на ПК после изменения: страница сверяет с тем, что показала заранее.</summary>
    private string ChangeSystem(string requestId, string type, JsonElement payload)
    {
        var controls = system!;
        try
        {
            switch (type)
            {
                case ShellBridgeRequestTypeNames.SystemSetVolume when ReadInt(payload, "volume") is { } volume:
                    controls.SetVolume(volume);
                    break;
                case ShellBridgeRequestTypeNames.SystemSetMicMuted when ReadBool(payload, "micMuted") is { } muted:
                    controls.SetMicMuted(muted);
                    break;
                case ShellBridgeRequestTypeNames.SystemSetLayout when ReadString(payload, "layout") is { } layout
                                                                    && KeyboardLayouts.KlidFor(layout) is not null:
                    controls.SetLayout(layout);
                    // Windows меняет раскладку сообщением окну — чтение сразу вернуло бы старую. Отвечаем
                    // запрошенной, а настоящую подтвердит опрос через секунду.
                    return Ok(requestId, controls.Read() with { Layout = layout });
                default:
                    return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, $"{type} has an invalid payload.");
            }
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or InvalidOperationException
                                              or InvalidCastException)
        {
            PlayerShellStartupLog.Write($"{type} failed.", exception);
            return Error(requestId, ShellBridgeErrorCodeNames.SystemUnavailable, "Windows did not allow the change.");
        }

        return Ok(requestId, controls.Read());
    }

    /// <summary>
    /// «Мои настройки» вошедшего игрока — только группы, которые разрешил клуб; остальное молча
    /// пропускается. Ответ — что стало со звуком и раскладкой, как у остальных system.*.
    /// </summary>
    private string ApplyPreferences(string requestId, JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object)
        {
            return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, $"{ShellBridgeRequestTypeNames.SystemApplyPreferences} needs a payload.");
        }

        // Без вошедшего игрока вернуть было бы некому и не по какому выходу.
        if (!session.Current.SignedIn)
        {
            return Error(requestId, ShellPipeErrorCodeNames.InvalidPayload, $"{ShellBridgeRequestTypeNames.SystemApplyPreferences} needs a signed-in player.");
        }

        var applied = preferences!.Apply(
            new ShellApplyPreferencesDto(
                MouseSpeed: ReadInt(payload, "mouseSpeed"),
                MouseAcceleration: ReadBool(payload, "mouseAcceleration"),
                MouseSwapButtons: ReadBool(payload, "mouseSwapButtons"),
                DoubleClickMs: ReadInt(payload, "doubleClickMs"),
                Volume: ReadInt(payload, "volume"),
                MicMuted: ReadBool(payload, "micMuted"),
                KeyboardLayout: ReadString(payload, "keyboardLayout")),
            latestState()?.PlayerSettings);
        if (system is null)
        {
            return Ok(requestId, null);
        }

        // Раскладку Windows меняет сообщением окну — чтение сразу вернуло бы старую.
        var now = applied.Layout is { } layout ? system.Read() with { Layout = layout } : system.Read();
        if (applied.SystemChanged)
        {
            SystemChanged?.Invoke(now);
        }

        return Ok(requestId, now);
    }

    /// <summary>Коды отказов агента идут на страницу как есть: у канала и моста они общие.</summary>
    private async Task<string> AskAgentAsync(
        string requestId,
        string pipeType,
        IReadOnlyDictionary<string, string> pipePayload,
        CancellationToken cancellationToken,
        Action? onOk = null)
    {
        var reply = await agent.RequestAsync(pipeType, pipePayload, cancellationToken);
        if (reply.Ok)
        {
            onOk?.Invoke();
        }

        return reply.Ok
            ? Ok(requestId, null)
            : Error(requestId, reply.ErrorCode ?? ShellBridgeErrorCodeNames.AgentUnavailable, reply.Message ?? "The PC service refused.");
    }

    private static int? ReadInt(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.Number
        && value.TryGetInt32(out var number)
            ? number
            : null;

    private static bool? ReadBool(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty(name, out var value)
        && value.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? value.GetBoolean()
            : null;

    private static string? ReadString(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static string Ok(string requestId, object? payload) =>
        Envelope(writer =>
        {
            writer.WriteString("type", "host:response");
            writer.WriteString("requestId", requestId);
            writer.WriteBoolean("ok", true);
            WritePayload(writer, payload);
        });

    private static string Error(string requestId, string code, string message) =>
        Envelope(writer =>
        {
            writer.WriteString("type", "host:response");
            writer.WriteString("requestId", requestId);
            writer.WriteBoolean("ok", false);
            writer.WriteStartObject("error");
            writer.WriteString("code", code);
            writer.WriteString("message", message);
            writer.WriteEndObject();
        });

    private static string Envelope(Action<Utf8JsonWriter> body)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            body(writer);
            writer.WriteEndObject();
        }

        return System.Text.Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    // Без отражения: тела — только записи из ShellBridgeJson. Пустое тело в конверт не попадает.
    private static void WritePayload(Utf8JsonWriter writer, object? payload)
    {
        switch (payload)
        {
            case null:
                return;
            case ShellSnapshotDto snapshot:
                writer.WritePropertyName("payload");
                JsonSerializer.Serialize(writer, snapshot, ShellBridgeJson.Default.ShellSnapshotDto);
                return;
            case ShellAuthStateDto auth:
                writer.WritePropertyName("payload");
                JsonSerializer.Serialize(writer, auth, ShellBridgeJson.Default.ShellAuthStateDto);
                return;
            case ShellSystemStateDto system:
                writer.WritePropertyName("payload");
                JsonSerializer.Serialize(writer, system, ShellBridgeJson.Default.ShellSystemStateDto);
                return;
            case PlayerShellStateDto state:
                writer.WritePropertyName("payload");
                JsonSerializer.Serialize(writer, state, ShellBridgeJson.Default.PlayerShellStateDto);
                return;
            default:
                throw new InvalidOperationException($"{payload.GetType().Name} has no JSON contract for the shell bridge.");
        }
    }
}
