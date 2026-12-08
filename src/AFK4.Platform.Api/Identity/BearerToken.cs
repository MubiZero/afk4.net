namespace AFK4.Platform.Api.Identity;

/// <summary>Токен из заголовка <c>Authorization: Bearer …</c>; схема без учёта регистра, как в RFC 6750.</summary>
public static class BearerToken
{
    private const string Prefix = "Bearer ";

    public static string? Read(HttpContext httpContext)
    {
        var authorization = httpContext.Request.Headers.Authorization.ToString();
        return authorization.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)
            ? authorization[Prefix.Length..].Trim()
            : null;
    }
}
