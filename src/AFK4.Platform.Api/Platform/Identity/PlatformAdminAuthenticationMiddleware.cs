using AFK4.Platform.Api.Identity;

namespace AFK4.Platform.Api.Platform.Identity;

public sealed class PlatformAdminAuthenticationMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(
        HttpContext httpContext,
        OpaquePlatformAdminTokenService tokenService,
        PlatformAdminContextAccessor contextAccessor)
    {
        if (BearerToken.Read(httpContext) is { } token)
        {
            contextAccessor.Current = await tokenService.ValidateAsync(token, httpContext.RequestAborted);
        }

        await next(httpContext);
    }
}
