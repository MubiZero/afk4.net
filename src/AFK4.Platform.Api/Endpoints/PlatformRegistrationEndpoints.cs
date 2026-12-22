using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Identity;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// Дверь, у которой нет клуба и нет администратора: человек заводит себя сам. Тот же маршрут
/// впускает и того, кто уже есть, — иначе сама пара «зарегистрироваться / войти» рассказывала бы
/// звонящему, знаком нам его номер или нет.
/// </summary>
internal static class PlatformRegistrationEndpoints
{
    public static void MapPlatformRegistrationEndpoints(this WebApplication app)
    {
        app.MapPost("/api/public/register/start", async (
            RegistrationStartRequest request,
            EfPlatformRegistrationService registrationService,
            CancellationToken cancellationToken) =>
        {
            var result = await registrationService.StartAsync(request.PhoneNumber, cancellationToken);

            return result.Status switch
            {
                PhoneVerificationStartStatus.Sent => Results.Ok(
                    new RegistrationStartedResponse(result.ExpiresInSeconds, result.ResendAfterSeconds)),
                PhoneVerificationStartStatus.InvalidPhone => Results.BadRequest(new { error = PhoneVerificationErrorCodeNames.InvalidPhone }),
                // Служба сейчас прячет эти три исхода под «отправлено» (иначе по ответу считали бы,
                // чей номер у нас есть). Если она однажды начнёт их называть, отказ уйдёт с кодом
                // и честным статусом, как у входа сотрудника, а не голым 500 «сервер упал».
                PhoneVerificationStartStatus.CooldownActive => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.CooldownActive, resendAfterSeconds = result.ResendAfterSeconds },
                    statusCode: StatusCodes.Status429TooManyRequests),
                PhoneVerificationStartStatus.RateLimited => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.RateLimited }, statusCode: StatusCodes.Status429TooManyRequests),
                PhoneVerificationStartStatus.SmsFailed => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.SmsUnavailable }, statusCode: StatusCodes.Status502BadGateway),
                _ => Results.StatusCode(StatusCodes.Status500InternalServerError),
            };
        }).RequireRateLimiting("register-public");

        app.MapPost("/api/public/register/confirm", async (
            RegistrationConfirmRequest request,
            EfPlatformRegistrationService registrationService,
            CancellationToken cancellationToken) =>
        {
            var result = await registrationService.ConfirmAsync(
                request.PhoneNumber, request.Code, cancellationToken);

            return result.Status switch
            {
                PlatformRegistrationConfirmStatus.SignedIn => Results.Ok(result.Session),
                PlatformRegistrationConfirmStatus.InvalidCode => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.InvalidCode, remainingAttempts = result.RemainingAttempts },
                    statusCode: StatusCodes.Status400BadRequest),
                PlatformRegistrationConfirmStatus.Expired => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.CodeExpired }, statusCode: StatusCodes.Status410Gone),
                PlatformRegistrationConfirmStatus.NoActiveCode => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.NoActiveCode }, statusCode: StatusCodes.Status410Gone),
                PlatformRegistrationConfirmStatus.TooManyAttempts => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.TooManyAttempts }, statusCode: StatusCodes.Status429TooManyRequests),
                // Здесь ответ уже можно давать честный: код из SMS доказал, что номер этот.
                PlatformRegistrationConfirmStatus.PersonDeactivated => Results.Json(
                    new { error = "account_disabled" }, statusCode: StatusCodes.Status403Forbidden),
                _ => Results.StatusCode(StatusCodes.Status500InternalServerError),
            };
        }).RequireRateLimiting("register-public");
    }
}
