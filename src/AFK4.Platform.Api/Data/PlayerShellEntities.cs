namespace AFK4.Platform.Api.Data;

/// <summary>
/// «Мои настройки» игрока (docs/design/2026-12-20-player-shell-journey.md, §2). Живут у личности, а
/// не у клуба: один раз настроил — в любом клубе сети то же самое. Строки нет — человек ничего не
/// менял, и оболочка всё оставляет как у клуба.
/// </summary>
public sealed class PlayerShellPreferencesEntity
{
    public Guid PlatformPersonId { get; set; }

    public int? MouseSpeed { get; set; }

    public bool? MouseAcceleration { get; set; }

    public bool? MouseSwapButtons { get; set; }

    public int? DoubleClickMs { get; set; }

    public int? Volume { get; set; }

    public bool? MicMuted { get; set; }

    /// <summary>Одно из ShellKeyboardLayoutNames.</summary>
    public string? KeyboardLayout { get; set; }

    public string? Locale { get; set; }

    /// <summary>JSON-список ключей игр: CatalogGameId игры из каталога или AppId своей игры клуба.</summary>
    public string FavoriteGamesJson { get; set; } = "[]";

    /// <summary>Последние запущенные, новые первыми, те же ключи.</summary>
    public string RecentGamesJson { get; set; } = "[]";

    /// <summary>Согласие хранить входы в лаунчеры за аккаунтом. Выключение стирает их сразу.</summary>
    public bool RememberLauncherSignIns { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }
}

/// <summary>
/// Сохранённый вход игрока в лаунчер (§3 дизайна): одна строка на пару «человек, лаунчер». Тело
/// зашифровано AesGcmSecretProtector (ключ вне базы); сервер его не разбирает и не пишет в журнал.
/// </summary>
public sealed class PlayerLauncherSignInEntity
{
    public Guid PlatformPersonId { get; set; }

    /// <summary>Одно из LauncherSignInNames.</summary>
    public string Launcher { get; set; } = string.Empty;

    /// <summary>Конверт AesGcmSecretProtector над base64 тела агента.</summary>
    public string Ciphertext { get; set; } = string.Empty;

    /// <summary>Размер тела до шифрования, байт: виден поддержке без расшифровки.</summary>
    public int SizeBytes { get; set; }

    public DateTimeOffset CapturedAtUtc { get; set; }

    public Guid CapturedDeviceId { get; set; }

    public Guid CapturedOrganizationId { get; set; }

    public Guid CapturedBranchId { get; set; }
}
