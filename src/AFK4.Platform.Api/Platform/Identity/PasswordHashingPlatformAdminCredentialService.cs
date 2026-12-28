using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Identity;

public sealed class PasswordHashingPlatformAdminCredentialService(
    PlatformDbContext dbContext,
    PlatformAdminTwoFactorService twoFactorService,
    TimeProvider timeProvider)
{
    private readonly PasswordHasher<PlatformAdminUserEntity> passwordHasher = new();

    public async Task<PlatformAdminSignInResult> SignInAsync(
        PlatformAdminSignInRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.UserName) || string.IsNullOrWhiteSpace(request.Password))
        {
            return PlatformAdminSignInResult.Rejected();
        }

        var normalizedUserName = request.UserName.Trim().ToUpperInvariant();
        var user = await dbContext.PlatformAdminUsers.SingleOrDefaultAsync(
            candidate => candidate.NormalizedUserName == normalizedUserName && candidate.IsActive,
            cancellationToken);

        if (user is null)
        {
            // Несуществующий логин отвечает тем же «неверно», что и неверный пароль: иначе перебор
            // сначала находит живые логины, а уже потом подбирает к ним пароль.
            return PlatformAdminSignInResult.Rejected();
        }

        var now = timeProvider.GetUtcNow();
        var counted = await AttemptCounter.ChangeAsync(dbContext, user, row =>
        {
            if (AttemptCounter.Lockout(row.FailedPasswordAttempts, row.PasswordLockedUntilUtc, now) is not { } next)
            {
                return false;
            }

            (row.FailedPasswordAttempts, row.PasswordLockedUntilUtc) = next;
            return true;
        }, cancellationToken);
        if (!counted)
        {
            return PlatformAdminSignInResult.LockedOut();
        }

        var result = passwordHasher.VerifyHashedPassword(user, user.PasswordHash, request.Password);
        if (result == PasswordVerificationResult.Failed)
        {
            return user.FailedPasswordAttempts >= CredentialLockoutLimits.MaxFailedAttempts
                ? PlatformAdminSignInResult.LockedOut()
                : PlatformAdminSignInResult.Rejected();
        }

        // Верный пароль снимает счётчик: иначе пять промахов за месяц однажды запрут того, кто
        // каждый раз заходил успешно.
        await AttemptCounter.ChangeAsync(dbContext, user, row =>
        {
            row.FailedPasswordAttempts = 0;
            row.PasswordLockedUntilUtc = null;
            return true;
        }, cancellationToken);

        var challenge = await twoFactorService.StartChallengeAsync(user, cancellationToken);
        return PlatformAdminSignInResult.Started(challenge);
    }
}
