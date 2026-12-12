using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.OrganizationAdmin.App.Offline;

/// <summary>
/// Офлайн у стойки со стороны ПК администратора: подписать аренду ключом этого ПК и передать её ПК в
/// зале по сети клуба. Подпись делает хост, а не страница: приватный ключ в браузер не попадает.
/// </summary>
public sealed class OfflineDesk(Func<OfflineDeskKey> key, HttpClient http, Func<OfflineDeskKey>? rotate = null)
{
    /// <summary>
    /// Сколько ждём ответ ПК. Открытие ПК у агента занимает секунды (политики машины, автозапуск), и при
    /// обрыве запроса раньше агент всё равно открывает машину, а Панель решает, что не вышло.
    /// </summary>
    public static readonly TimeSpan PcAnswerTimeout = TimeSpan.FromSeconds(12);

    public (string KeyId, string PublicKeyPem) PublicKey()
    {
        var current = key();
        return (current.KeyId, current.PublicKeyPem);
    }

    /// <summary>Выпустить новый ключ этого ПК вместо отозванного сервером.</summary>
    public (string KeyId, string PublicKeyPem) RotateKey()
    {
        var current = (rotate ?? throw new InvalidOperationException("Key rotation is not available in this host.")).Invoke();
        return (current.KeyId, current.PublicKeyPem);
    }

    public async Task<OfflineSeatResponse> SendLeaseAsync(string address, SessionLeaseDto unsigned, CancellationToken cancellationToken)
    {
        // Аренды уходят только на ПК в сети клуба: страница не должна суметь отправить подписанное куда угодно.
        if (!IPAddress.TryParse(address, out var ip) || !IsPrivateIPv4(ip))
        {
            throw new InvalidOperationException("The PC address is not a private club network address.");
        }

        var signer = key();
        var lease = unsigned with { SignatureAlgorithm = OfflineLeaseSigning.Algorithm(signer.KeyId), Signature = string.Empty };
        var payload = SessionLeasePayloadCanonicalizer.CreatePayload(lease);
        var signature = signer.Key.SignData(Encoding.UTF8.GetBytes(payload), System.Security.Cryptography.HashAlgorithmName.SHA256);
        lease = lease with { Signature = Convert.ToBase64String(signature) };

        var url = new Uri($"http://{ip}:{OfflineLeaseSigning.AgentLanPort}{OfflineLeaseSigning.AgentLeasePath}");
        using var response = await http.PostAsJsonAsync(url, lease, OrganizationAdminBridgeJson.Default.SessionLeaseDto, cancellationToken);
        return await ReadAnswerAsync(response, cancellationToken);
    }

    /// <summary>
    /// Ответ ПК, даже если тела нет или оно не JSON (агент старой версии, прокси): пустой ответ с кодом
    /// 400/404/500 раньше ронял разбор JsonException, и кассир видел «ошибку» вместо причины отказа.
    /// </summary>
    public static async Task<OfflineSeatResponse> ReadAnswerAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!string.IsNullOrWhiteSpace(text))
        {
            try
            {
                var parsed = System.Text.Json.JsonSerializer.Deserialize(text, OrganizationAdminBridgeJson.Default.OfflineSeatResponse);
                if (parsed is not null)
                {
                    return parsed;
                }
            }
            catch (System.Text.Json.JsonException)
            {
                // Не JSON: ниже ответ по коду статуса.
            }
        }

        return new OfflineSeatResponse(
            Accepted: false,
            Reason: $"The PC answered {(int)response.StatusCode} without a result.",
            IsLocked: true,
            ActiveSessionId: null,
            LeaseExpiresAtUtc: null,
            ReasonCode: OfflineSeatRefusalCodes.PcRefused);
    }

    internal static bool IsPrivateIPv4(IPAddress ip)
    {
        if (ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork)
        {
            return false;
        }

        var bytes = ip.GetAddressBytes();
        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }
}
