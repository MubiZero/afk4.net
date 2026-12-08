using System.Security.Cryptography;
using System.Text;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Формат непрозрачного токена доступа и обновления: «идентификатор.секрет». В базе лежит только
/// SHA-256 всей строки; по идентификатору находят строку, по хешу проверяют секрет. Один формат у
/// игрока, личности, сотрудника и админа платформы: выданные токены переживают обновления сервера.
/// </summary>
internal static class OpaqueToken
{
    public static string Create(Guid tokenId) =>
        $"{tokenId:N}.{Convert.ToHexString(RandomNumberGenerator.GetBytes(32))}";

    public static (Guid TokenId, string Token) CreateNew()
    {
        var tokenId = Guid.NewGuid();
        return (tokenId, Create(tokenId));
    }

    public static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    public static bool TryReadId(string? token, out Guid tokenId)
    {
        tokenId = Guid.Empty;
        if (string.IsNullOrWhiteSpace(token))
        {
            return false;
        }

        var parts = token.Split('.');
        return parts.Length == 2 && Guid.TryParse(parts[0], out tokenId);
    }
}
