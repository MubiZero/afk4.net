namespace AFK4.Shared.Contracts.Sessions;

/// <summary>Как платформа подписывает аренду сессии: этим именем сервер помечает подпись, а агент её принимает.</summary>
public static class SessionLeaseSigning
{
    public const string Algorithm = "ECDSA-P256-SHA256";
}
