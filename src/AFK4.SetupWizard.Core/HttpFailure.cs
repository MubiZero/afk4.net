using System.Net;

namespace AFK4.SetupWizard.Core;

/// <summary>
/// Ошибка HTTP с кодом ответа: по нему мастер решает, повторять ли запрос.
/// </summary>
internal static class HttpFailure
{
    public static HttpRequestException For(HttpStatusCode status, string message)
    {
        return new HttpRequestException(message, null, status);
    }
}
