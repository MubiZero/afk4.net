using System.Security.Cryptography;
using System.Text.Json;
using AFK4.Agent.Service.Cleanup;
using AFK4.Agent.Service.Protection;
using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.LauncherSignIns;

/// <summary>Уборка после сессии отдаёт вход в лаунчеры игроку до того, как сотрёт его с ПК.</summary>
public interface ILauncherSignInHandoff
{
    /// <summary>
    /// Программы игрока закрыты, следы ещё не стёрты: снять вход и отправить на сервер. Что бы ни
    /// случилось, уборка идёт дальше; тело на диске ПК не остаётся.
    /// </summary>
    Task CaptureAsync(Guid? endedSessionId, PlayerSessionUser user, string? steamDirectory, CancellationToken cancellationToken);
}

/// <summary>
/// Входы игроков в лаунчеры (docs/design/2026-12-20-player-shell-journey.md, §3). Клуб разрешает
/// лаунчер в профиле ПК (<c>KeepLauncherSignIns</c>), игрок соглашается у себя в профиле; согласие
/// видит только сервер, поэтому агент отправляет и спрашивает, а сервер отказывает или отдаёт пусто.
/// Пока только Steam.
/// </summary>
public sealed class LauncherSignInService(
    IPlayerSessionHost host,
    IProtectionEnforcer protection,
    ILauncherSignInClient client,
    IOptions<AgentOptions> options,
    ILogger<LauncherSignInService> logger,
    ShellHeartbeatSnapshot? heartbeat = null,
    IShellStateSignal? shellState = null,
    Func<TimeSpan, CancellationToken, Task>? delay = null) : ILauncherSignInHandoff
{
    /// <summary>Дольше вход не держит ни уборку, ни начало сессии: игрок войдёт сам.</summary>
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

    /// <summary>Сколько ждать, пока закрытый Steam выйдет, перед возвратом входа.</summary>
    private static readonly TimeSpan SteamExitWait = TimeSpan.FromSeconds(5);

    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(250);

    private static readonly ISet<string> SteamProcesses = SessionTraceCatalog.ProcessesToClose([SessionTraceNames.Steam]);

    private readonly Lock gate = new();
    private Guid? restoreAttemptedFor;
    private (Guid SessionId, IReadOnlyList<string> Launchers)? restored;

    /// <summary>Лаунчеры, вход в которые возвращён в начале сессии <paramref name="sessionId"/>: «Steam уже вошёл».</summary>
    public IReadOnlyList<string> RestoredFor(Guid? sessionId)
    {
        lock (gate)
        {
            return sessionId is { } id && restored is { } done && done.SessionId == id ? done.Launchers : [];
        }
    }

    private bool KeepsSteam => protection.Profile.KeepLauncherSignIns?.Contains(LauncherSignInNames.Steam) == true;

    public async Task CaptureAsync(Guid? endedSessionId, PlayerSessionUser user, string? steamDirectory, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            // Сессия кончилась: «Steam уже вошёл» следующему игроку не принадлежит.
            restored = null;
        }

        if (endedSessionId is not { } sessionId || !KeepsSteam || steamDirectory is null)
        {
            return;
        }

        // Гость у стойки и сессия без владельца: хранить вход не за кем. Не знаем владельца — тоже
        // не снимаем: сервер всё равно примет только от сессии игрока.
        if (heartbeat?.LastOwnerOf(sessionId) is not { Kind: DeviceSessionOwnerKindNames.Player })
        {
            logger.LogInformation("Session {SessionId} was not a player's: launcher sign-ins are not kept.", sessionId);
            return;
        }

        byte[]? body = null;
        try
        {
            var payload = SteamSignInFiles.Capture(host, user, steamDirectory);
            if (payload is null)
            {
                logger.LogInformation("Nothing to keep of the Steam sign-in after session {SessionId}.", sessionId);
                return;
            }

            body = JsonSerializer.SerializeToUtf8Bytes(payload, AgentJson.Default.LauncherSignInPayload);
            if (body.Length > LauncherSignInLimits.MaxPayloadBytes)
            {
                logger.LogWarning("The Steam sign-in after session {SessionId} is {Bytes} bytes, over the limit; it is not kept.", sessionId, body.Length);
                return;
            }

            var agentOptions = options.Value;
            await client.UploadAsync(
                new CaptureDeviceLauncherSignInsRequest(
                    agentOptions.OrganizationId,
                    agentOptions.BranchId,
                    sessionId,
                    [new DeviceLauncherSignInUploadDto(LauncherSignInNames.Steam, Convert.ToBase64String(body))]),
                cancellationToken);
            logger.LogInformation("The Steam sign-in after session {SessionId} went to the player's account.", sessionId);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            // Без тела и без текста ответа: в журнале только то, что не вышло. Игрок войдёт заново.
            logger.LogWarning("The Steam sign-in after session {SessionId} was not kept: {Error}.", sessionId, Describe(exception));
        }
        finally
        {
            if (body is not null)
            {
                CryptographicOperations.ZeroMemory(body);
            }
        }
    }

    /// <summary>
    /// Сессия началась: до автозапуска вернуть вход игрока, если сервер его отдаст. Один раз на
    /// сессию; без связи, у гостя и на офлайн-аренде — ничего.
    /// </summary>
    /// <param name="sessionStartedAtUtc">Steam, запущенный до этого, закрывается; запущенный после — значит, игрок уже в нём, и вход не трогаем.</param>
    public async Task RestoreAsync(Guid sessionId, bool offlineLease, DateTimeOffset sessionStartedAtUtc, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            if (restoreAttemptedFor == sessionId)
            {
                return;
            }

            restoreAttemptedFor = sessionId;
        }

        // Офлайн-аренду Панели сервер не знает: спрашивать не о чем.
        if (offlineLease || !KeepsSteam || !host.IsSupported)
        {
            return;
        }

        // Владелец новой сессии обычно ещё неизвестен (сердцебиение о ней не пришло) — тогда решает
        // сервер. Известно, что не игрок, — не спрашиваем вовсе.
        if (heartbeat?.SessionOwnerFor(sessionId) is { } owner && owner.Kind != DeviceSessionOwnerKindNames.Player)
        {
            return;
        }

        if (host.ConsoleUser() is not { } user || host.SteamDirectory(user) is not { } steamDirectory)
        {
            return;
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(Timeout);
        byte[]? body = null;
        try
        {
            var answer = await client.GetAsync(sessionId, timeout.Token);
            var steam = answer.SessionId == sessionId
                ? answer.Items.FirstOrDefault(item => item.Launcher == LauncherSignInNames.Steam)
                : null;
            if (steam is null)
            {
                return;
            }

            body = Convert.FromBase64String(steam.PayloadBase64);
            var payload = JsonSerializer.Deserialize(body, AgentJson.Default.LauncherSignInPayload);
            if (payload is not { Format: LauncherSignInPayload.CurrentFormat })
            {
                logger.LogWarning("The saved Steam sign-in has an unknown format; it is not restored.");
                return;
            }

            if (!await StopSteamStartedBeforeAsync(user, sessionStartedAtUtc, timeout.Token))
            {
                logger.LogInformation("Steam is already running in session {SessionId}: the saved sign-in is not restored over it.", sessionId);
                return;
            }

            if (SteamSignInFiles.Restore(host, user, steamDirectory, payload, logger) == 0)
            {
                return;
            }

            lock (gate)
            {
                restored = (sessionId, new[] { LauncherSignInNames.Steam });
            }

            shellState?.Notify();
            logger.LogInformation("The player's Steam sign-in is back for session {SessionId}.", sessionId);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning("The saved Steam sign-in was not restored for session {SessionId}: {Error}.", sessionId, Describe(exception));
        }
        finally
        {
            if (body is not null)
            {
                CryptographicOperations.ZeroMemory(body);
            }
        }
    }

    /// <summary>
    /// Открытый Steam перепишет свои файлы при выходе, поэтому возвращать вход можно только в
    /// закрытый. Запущенный до сессии (с утра, автозагрузкой Windows) закрывается; запущенный в
    /// сессии — игрок уже им пользуется, и false.
    /// </summary>
    private async Task<bool> StopSteamStartedBeforeAsync(PlayerSessionUser user, DateTimeOffset sessionStartedAtUtc, CancellationToken cancellationToken)
    {
        var steam = host.Processes(user).Where(process => SteamProcesses.Contains(process.ImageName)).ToList();
        if (steam.Count == 0)
        {
            return true;
        }

        if (steam.Any(process => process.StartedAtUtc is { } started && started >= sessionStartedAtUtc))
        {
            return false;
        }

        foreach (var process in steam)
        {
            host.TryTerminate(process.ProcessId);
        }

        var waited = TimeSpan.Zero;
        while (steam.Any(process => host.IsRunning(process.ProcessId)))
        {
            if (waited >= SteamExitWait)
            {
                return false;
            }

            await (delay ?? Task.Delay)(PollInterval, cancellationToken);
            waited += PollInterval;
        }

        return true;
    }

    private static string Describe(Exception exception) => exception switch
    {
        HttpRequestException { StatusCode: { } status } => $"the platform answered {(int)status}",
        HttpRequestException => "the platform could not be reached",
        OperationCanceledException or TimeoutException => "it took too long",
        _ => exception.GetType().Name
    };
}
