using System.Security.Cryptography;

namespace AFK4.Platform.Api.Configuration;

/// <summary>
/// Настройки, без которых сервер поднимается «здоровым», а клуб не работает: без ключа сессий не
/// запускается ни одна сессия, без ключа шифрования не работают вход платформы и банк, без токена SMS
/// игрок ждёт код, который не придёт. Вне Development отсутствие такой настройки останавливает запуск:
/// выкладка падает на месте, а прежний контейнер продолжает отвечать.
/// </summary>
public static class StartupSettingsCheck
{
    /// <summary>
    /// Запуск без боевых ключей нарочно: проверка восстановленной копии базы (postgres-backup-restore.md).
    /// </summary>
    public const string AllowMissingKey = "Startup:AllowMissingSecrets";

    public static void Run(IConfiguration configuration, IHostEnvironment environment, ILogger logger)
    {
        if (environment.IsDevelopment())
        {
            return;
        }

        var missing = MissingRequired(configuration);
        if (missing.Count > 0)
        {
            var message = $"Missing or broken required settings: {string.Join("; ", missing)}.";
            if (!configuration.GetValue<bool>(AllowMissingKey))
            {
                throw new InvalidOperationException(message);
            }

            logger.LogWarning("{Message} Started anyway because {Key} is set.", message, AllowMissingKey);
        }

        // Без них работает всё главное, поэтому только предупреждение.
        string[] optional =
        [
            "Install:ApiBaseUrl",
            "Install:UpdatePackageSigningPublicKeyPem",
            "Notifications:SmtpHost",
            "Notifications:FromAddress",
            "Media:S3:Endpoint",
            "SupportAccess:OrganizationAdminBaseUrl"
        ];
        foreach (var key in optional.Where(key => string.IsNullOrWhiteSpace(configuration[key])))
        {
            logger.LogWarning("Setting {Key} is not configured; the feature that needs it will not work.", key);
        }
    }

    internal static IReadOnlyList<string> MissingRequired(IConfiguration configuration)
    {
        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(configuration.GetConnectionString("PlatformDatabase")))
        {
            missing.Add("ConnectionStrings:PlatformDatabase");
        }

        var pem = configuration["Sessions:SigningPrivateKeyPem"];
        if (string.IsNullOrWhiteSpace(pem) || !CanSign(pem))
        {
            missing.Add("Sessions:SigningPrivateKeyPem (ECDSA private key in PEM)");
        }

        if (!IsKey(configuration["Secrets:EncryptionKeyBase64"]))
        {
            missing.Add("Secrets:EncryptionKeyBase64 (32 bytes in base64)");
        }

        if (string.IsNullOrWhiteSpace(configuration["Sms:ApiToken"]))
        {
            missing.Add("Sms:ApiToken");
        }

        return missing;
    }

    private static bool CanSign(string pem)
    {
        try
        {
            using var key = ECDsa.Create();
            key.ImportFromPem(pem);
            key.SignData([0], HashAlgorithmName.SHA256);
            return true;
        }
        catch (Exception exception) when (exception is ArgumentException or CryptographicException)
        {
            return false;
        }
    }

    private static bool IsKey(string? base64)
    {
        var buffer = new byte[64];
        return !string.IsNullOrWhiteSpace(base64)
            && Convert.TryFromBase64String(base64, buffer, out var written)
            && written == 32;
    }
}
