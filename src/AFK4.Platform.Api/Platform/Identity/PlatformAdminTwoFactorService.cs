using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Security;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Identity;

public enum TwoFactorError
{
    None,
    InvalidChallenge,
    InvalidCode,
    LockedOut,
    AlreadyConfigured
}

// Second-factor lifecycle for platform admins: sign-in challenges, TOTP enrollment, verification
// (TOTP or a one-time recovery code), and admin-initiated reset. Every method here is reachable
// either anonymously via a challenge token (setup/verify) or under ManagePlatformAdmins (reset) —
// none of it goes through the normal PlatformAdminAuthorizationService session path, by design.
public sealed class PlatformAdminTwoFactorService(
    PlatformDbContext dbContext,
    OpaquePlatformAdminTokenService tokenService,
    AesGcmSecretProtector secretProtector,
    TimeProvider timeProvider)
{
    private static readonly TimeSpan ChallengeLifetime = TimeSpan.FromMinutes(2);
    private const int TotpSecretByteLength = 20;
    private const int RecoveryCodeCount = 10;
    private const int RecoveryCodeByteLength = 5; // 5 bytes -> 10 hex chars

    public async Task<PlatformAdminSignInChallengeResponse> StartChallengeAsync(
        PlatformAdminUserEntity user,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var token = GenerateChallengeToken();
        var challenge = new PlatformAdminSignInChallengeEntity
        {
            ChallengeId = Guid.NewGuid(),
            PlatformAdminUserId = user.PlatformAdminUserId,
            TokenHash = HashText(token),
            ExpiresAtUtc = now.Add(ChallengeLifetime)
        };

        dbContext.PlatformAdminSignInChallenges.Add(challenge);
        await dbContext.SaveChangesAsync(cancellationToken);

        return new PlatformAdminSignInChallengeResponse(token, challenge.ExpiresAtUtc, user.TotpEnabledAtUtc is not null);
    }

    public async Task<(string? Secret, string? OtpAuthUri, TwoFactorError Error)> BeginSetupAsync(
        string challengeToken,
        CancellationToken cancellationToken)
    {
        var (_, user) = await FindActiveChallengeAsync(challengeToken, cancellationToken);
        if (user is null)
        {
            return (null, null, TwoFactorError.InvalidChallenge);
        }

        if (user.TotpEnabledAtUtc is not null)
        {
            return (null, null, TwoFactorError.AlreadyConfigured);
        }

        var secretBytes = RandomNumberGenerator.GetBytes(TotpSecretByteLength);
        user.TotpSecretEncrypted = secretProtector.Protect(Convert.ToBase64String(secretBytes));
        await dbContext.SaveChangesAsync(cancellationToken);

        var base32Secret = TotpCodeGenerator.ToBase32(secretBytes);
        return (base32Secret, BuildOtpAuthUri(user.UserName, base32Secret), TwoFactorError.None);
    }

    // PlatformAdminUserId is returned separately from Session so the caller can attribute a Denied
    // audit entry to the account being probed even when the code was wrong — the whole point of an
    // auth audit trail is telling "someone typo'd" apart from "this specific account is being
    // brute-forced". It is populated whenever the challenge resolved to a real user, regardless of
    // whether the code check itself then succeeded.
    public async Task<(PlatformAdminSignInResponse? Session, IReadOnlyList<string> RecoveryCodes, Guid? PlatformAdminUserId, TwoFactorError Error)> CompleteSetupAsync(
        string challengeToken,
        string code,
        CancellationToken cancellationToken)
    {
        var (challenge, user) = await FindActiveChallengeAsync(challengeToken, cancellationToken);
        if (challenge is null || user is null)
        {
            return (null, [], null, TwoFactorError.InvalidChallenge);
        }

        if (user.TotpEnabledAtUtc is not null)
        {
            return (null, [], user.PlatformAdminUserId, TwoFactorError.AlreadyConfigured);
        }

        if (string.IsNullOrWhiteSpace(user.TotpSecretEncrypted))
        {
            // No prior call to BeginSetupAsync produced a pending secret to confirm.
            return (null, [], user.PlatformAdminUserId, TwoFactorError.InvalidChallenge);
        }

        var now = timeProvider.GetUtcNow();
        var secretBytes = Convert.FromBase64String(secretProtector.Unprotect(user.TotpSecretEncrypted));
        var step = TotpCodeGenerator.MatchStep(secretBytes, code, now.ToUnixTimeSeconds());
        if (step is null || !await TryClaimTotpStepAsync(user, step.Value, cancellationToken))
        {
            return (null, [], user.PlatformAdminUserId, TwoFactorError.InvalidCode);
        }

        if (!await TryConsumeChallengeAsync(challenge, now, cancellationToken))
        {
            return (null, [], user.PlatformAdminUserId, TwoFactorError.InvalidChallenge);
        }

        var recoveryCodes = GenerateRecoveryCodes();
        user.RecoveryCodeHashesJson = SerializeRecoveryCodeHashes(recoveryCodes);
        user.TotpEnabledAtUtc = now;
        user.LastSignInAtUtc = now;
        user.FailedTwoFactorAttempts = 0;
        user.TwoFactorLockedUntilUtc = null;

        // IssueAsync persists its own new token entities via SaveChangesAsync on this same tracked
        // context, which also flushes the user/challenge mutations above in the same round trip.
        var session = await tokenService.IssueAsync(user, cancellationToken);

        return (session, recoveryCodes, user.PlatformAdminUserId, TwoFactorError.None);
    }

    // See CompleteSetupAsync above for why PlatformAdminUserId travels separately from Session.
    // LockedUntilUtc rides along the same way, only ever populated for TwoFactorError.LockedOut —
    // the endpoint hands it to the caller so the lockout screen can say when to try again instead
    // of a bare "too many attempts".
    public async Task<(PlatformAdminSignInResponse? Session, Guid? PlatformAdminUserId, DateTimeOffset? LockedUntilUtc, TwoFactorError Error)> VerifyAsync(
        string challengeToken,
        string code,
        CancellationToken cancellationToken)
    {
        var (challenge, user) = await FindActiveChallengeAsync(challengeToken, cancellationToken);
        if (challenge is null || user is null)
        {
            return (null, null, null, TwoFactorError.InvalidChallenge);
        }

        var now = timeProvider.GetUtcNow();
        // Попытка засчитывается до сверки кода: залп параллельных вводов не пройдёт мимо предела.
        var counted = await AttemptCounter.ChangeAsync(dbContext, user, row =>
        {
            if (AttemptCounter.Lockout(row.FailedTwoFactorAttempts, row.TwoFactorLockedUntilUtc, now) is not { } next)
            {
                return false;
            }

            (row.FailedTwoFactorAttempts, row.TwoFactorLockedUntilUtc) = next;
            return true;
        }, cancellationToken);
        if (!counted)
        {
            return (null, user.PlatformAdminUserId, user.TwoFactorLockedUntilUtc, TwoFactorError.LockedOut);
        }

        var succeeded = false;
        if (!string.IsNullOrWhiteSpace(user.TotpSecretEncrypted))
        {
            var secretBytes = Convert.FromBase64String(secretProtector.Unprotect(user.TotpSecretEncrypted));
            var step = TotpCodeGenerator.MatchStep(secretBytes, code, now.ToUnixTimeSeconds());
            // Уже предъявленный код считается неверным: иначе подсмотренный код открывал бы вторую
            // сессию ещё полторы минуты окна.
            succeeded = step is not null && await TryClaimTotpStepAsync(user, step.Value, cancellationToken);
        }

        if (!succeeded)
        {
            var hashes = ParseRecoveryCodeHashes(user.RecoveryCodeHashesJson);
            var candidateHash = HashRecoveryCodeHex(code);
            if (hashes.Remove(candidateHash))
            {
                // Recovery-код одноразовый: список хешей меняется условным UPDATE «был такой-то
                // список». Параллельный вход другим challenge тем же кодом увидит уже другой список.
                succeeded = await TrySpendRecoveryCodeAsync(user, JsonSerializer.Serialize(hashes), cancellationToken);
            }
        }

        if (!succeeded)
        {
            return (null, user.PlatformAdminUserId, null, TwoFactorError.InvalidCode);
        }

        // Challenge тоже одноразовый: два параллельных verify с одним challenge не получат две сессии.
        if (!await TryConsumeChallengeAsync(challenge, now, cancellationToken))
        {
            return (null, null, null, TwoFactorError.InvalidChallenge);
        }

        user.FailedTwoFactorAttempts = 0;
        user.TwoFactorLockedUntilUtc = null;
        user.LastSignInAtUtc = now;

        var session = await tokenService.IssueAsync(user, cancellationToken);
        return (session, user.PlatformAdminUserId, null, TwoFactorError.None);
    }

    /// <summary>Гасит challenge одним условным UPDATE; false, если его уже погасил соседний запрос.</summary>
    private async Task<bool> TryConsumeChallengeAsync(
        PlatformAdminSignInChallengeEntity challenge,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            challenge.ConsumedAtUtc = now;
            return true;
        }

        var challengeId = challenge.ChallengeId;
        var affected = await dbContext.PlatformAdminSignInChallenges
            .Where(candidate => candidate.ChallengeId == challengeId && candidate.ConsumedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.ConsumedAtUtc, now), cancellationToken);
        return affected == 1;
    }

    private async Task<bool> TrySpendRecoveryCodeAsync(
        PlatformAdminUserEntity user,
        string remainingHashesJson,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            user.RecoveryCodeHashesJson = remainingHashesJson;
            return true;
        }

        var userId = user.PlatformAdminUserId;
        var seenHashesJson = user.RecoveryCodeHashesJson;
        var affected = await dbContext.PlatformAdminUsers
            .Where(candidate => candidate.PlatformAdminUserId == userId && candidate.RecoveryCodeHashesJson == seenHashesJson)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.RecoveryCodeHashesJson, remainingHashesJson), cancellationToken);
        if (affected != 1)
        {
            await dbContext.Entry(user).ReloadAsync(cancellationToken);
            return false;
        }

        // Записано уже условным UPDATE: следующий SaveChanges не должен писать то же поле заново.
        var entry = dbContext.Entry(user).Property(candidate => candidate.RecoveryCodeHashesJson);
        entry.CurrentValue = remainingHashesJson;
        entry.OriginalValue = remainingHashesJson;
        entry.IsModified = false;
        return true;
    }

    /// <summary>
    /// Принять шаг кода один раз. Код того же или более раннего шага — повтор. Шаг сохраняется
    /// сразу, до выдачи сессии: второй одновременный вход тем же кодом проиграет на токене
    /// параллельности, а не получит вторую сессию.
    /// </summary>
    private async Task<bool> TryClaimTotpStepAsync(
        PlatformAdminUserEntity user,
        long step,
        CancellationToken cancellationToken)
    {
        if (user.LastTotpStep is { } last && step <= last)
        {
            return false;
        }

        user.LastTotpStep = step;
        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            // Соседний вход уже принял этот код. Перечитать запись, чтобы учёт неудачной попытки
            // дальше писался поверх свежего состояния, а не упёрся в тот же токен.
            await dbContext.Entry(user).ReloadAsync(cancellationToken);
            return false;
        }
    }

    public async Task<TwoFactorError> ResetAsync(Guid targetPlatformAdminUserId, CancellationToken cancellationToken)
    {
        var user = await dbContext.PlatformAdminUsers.SingleOrDefaultAsync(
            candidate => candidate.PlatformAdminUserId == targetPlatformAdminUserId,
            cancellationToken);

        if (user is null)
        {
            return TwoFactorError.None;
        }

        user.TotpSecretEncrypted = null;
        user.TotpEnabledAtUtc = null;
        user.RecoveryCodeHashesJson = "[]";
        user.FailedTwoFactorAttempts = 0;
        user.TwoFactorLockedUntilUtc = null;

        await dbContext.SaveChangesAsync(cancellationToken);
        return TwoFactorError.None;
    }

    // Looks up a not-yet-consumed, not-yet-expired challenge by its hashed token and the still-active
    // user behind it. Candidates are filtered by the cheap predicates first, then compared by hash
    // client-side — same pattern as invitation code lookup, avoids relying on provider-specific
    // byte[] equality translation.
    private async Task<(PlatformAdminSignInChallengeEntity? Challenge, PlatformAdminUserEntity? User)> FindActiveChallengeAsync(
        string challengeToken,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(challengeToken))
        {
            return (null, null);
        }

        var now = timeProvider.GetUtcNow();
        var tokenHash = HashText(challengeToken);
        var candidates = await dbContext.PlatformAdminSignInChallenges
            .Where(candidate => candidate.ConsumedAtUtc == null && candidate.ExpiresAtUtc > now)
            .ToListAsync(cancellationToken);
        var challenge = candidates.SingleOrDefault(candidate => candidate.TokenHash.SequenceEqual(tokenHash));

        if (challenge is null)
        {
            return (null, null);
        }

        var user = await dbContext.PlatformAdminUsers.SingleOrDefaultAsync(
            candidate => candidate.PlatformAdminUserId == challenge.PlatformAdminUserId && candidate.IsActive,
            cancellationToken);

        return user is null ? (null, null) : (challenge, user);
    }

    private static string BuildOtpAuthUri(string userName, string base32Secret)
    {
        var label = Uri.EscapeDataString($"AFK4:{userName}");
        return $"otpauth://totp/{label}?secret={base32Secret}&issuer=AFK4&digits=6&period=30";
    }

    private static List<string> GenerateRecoveryCodes()
    {
        var codes = new List<string>(RecoveryCodeCount);
        for (var i = 0; i < RecoveryCodeCount; i++)
        {
            codes.Add(Convert.ToHexString(RandomNumberGenerator.GetBytes(RecoveryCodeByteLength)));
        }

        return codes;
    }

    private static string SerializeRecoveryCodeHashes(IEnumerable<string> plainCodes) =>
        JsonSerializer.Serialize(plainCodes.Select(HashRecoveryCodeHex));

    private static List<string> ParseRecoveryCodeHashes(string recoveryCodeHashesJson)
    {
        if (string.IsNullOrWhiteSpace(recoveryCodeHashesJson))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<List<string>>(recoveryCodeHashesJson) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static string HashRecoveryCodeHex(string code) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code.Trim().ToUpperInvariant())));

    private static string GenerateChallengeToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));

    private static byte[] HashText(string text) => SHA256.HashData(Encoding.UTF8.GetBytes(text));
}
