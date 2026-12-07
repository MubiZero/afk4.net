using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AFK4.Platform.Api.Platform.Idempotency;

/// <summary>
/// Правила повтора запроса с тем же ключом: как хранится ключ и тело и сколько живёт запись.
/// Все сервисы с идемпотентными командами (касса, сессии, смены, склад, платформа) берут их
/// отсюда: запись, написанную одним путём, читает другой, и разный формат хеша значил бы, что
/// повтор не узнаёт сам себя.
/// </summary>
public static class IdempotencyRules
{
    /// <summary>Сколько помнится ответ: повтор после сбоя сети приходит в пределах суток.</summary>
    public static readonly TimeSpan Retention = TimeSpan.FromDays(1);

    /// <summary>Длина ключа из заголовка Idempotency-Key; столько же вмещает колонка платформенных записей.</summary>
    public const int MaxKeyLength = 128;

    /// <summary>Ключ хранится хешем: сырой ключ клиента в базе не нужен, а сравнивать хеши можно.</summary>
    public static string HashKey(string idempotencyKey) => Sha256Hex(idempotencyKey.Trim());

    /// <summary>Отпечаток тела: тот же ключ с другим телом — конфликт, а не повтор.</summary>
    public static string HashRequest<TRequest>(TRequest request) =>
        Sha256Hex(JsonSerializer.Serialize(request, JsonSerializerOptions.Web));

    private static string Sha256Hex(string value) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}
