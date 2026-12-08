namespace AFK4.Platform.Api.Identity;

public sealed class StaffAuthenticationMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(
        HttpContext httpContext,
        IStaffTokenService tokenService,
        IStaffContextAccessor staffContextAccessor)
    {
        if (BearerToken.Read(httpContext) is { } token)
        {
            staffContextAccessor.Current = await tokenService.ValidateAsync(token, httpContext.RequestAborted);
        }

        await next(httpContext);
    }
}
