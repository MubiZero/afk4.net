using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Platform.Identity;
using AFK4.Platform.Api.Security;
using AFK4.Platform.Api.Tests.Billing;
using AFK4.Platform.Api.Tests.Platform;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Одноразовые секреты на настоящем Postgres: refresh-токен, recovery-код и challenge второго
/// фактора, SMS-код, инвайт. Два запроса с одним секретом идут одновременно (контекст на запрос,
/// затвор держит оба перед записью); выиграть должен ровно один. InMemory такую гонку не видит.
/// </summary>
public sealed class OneTimeSecretRacePostgresTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.UtcNow;
    private static readonly FixedTimeProvider Clock = new(Now);

    [PlatformAdminPostgresFact]
    public async Task StaffRefreshToken_TwoParallelRefreshes_OnlyOneGetsANewPair()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        var organizationId = Guid.NewGuid();
        var staff = NewStaff(organizationId);
        string refreshToken;
        await using (var seed = database.NewDb())
        {
            seed.StaffUsers.Add(staff);
            await seed.SaveChangesAsync();
            refreshToken = (await new OpaqueStaffTokenService(seed, Clock).IssueAsync(staff, CancellationToken.None)).RefreshToken;
        }

        var results = await database.RaceAsync(db => new OpaqueStaffTokenService(db, Clock).RefreshAsync(
            new AFK4.Shared.Contracts.Identity.StaffRefreshTokenRequest(organizationId, refreshToken), CancellationToken.None));

        Assert.Single(results, result => result is not null);
        await using var verify = database.NewDb();
        Assert.Equal(2, await verify.StaffRefreshTokens.CountAsync());
        Assert.Single(await verify.StaffRefreshTokens.Where(token => token.RevokedAtUtc == null).ToListAsync());
    }

    [PlatformAdminPostgresFact]
    public async Task PlayerRefreshToken_TwoParallelRefreshes_OnlyOneGetsANewPair()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        var person = new PlatformPersonEntity
        {
            PlatformPersonId = Guid.NewGuid(),
            PhoneNumber = "992937380070",
            DisplayName = "Игрок",
            IsActive = true,
        };
        string refreshToken;
        await using (var seed = database.NewDb())
        {
            seed.PlatformPersons.Add(person);
            await seed.SaveChangesAsync();
            refreshToken = (await new OpaquePlatformPersonTokenService(seed, Clock).IssueAsync(person, null, CancellationToken.None)).RefreshToken;
        }

        var results = await database.RaceAsync(db => new OpaquePlatformPersonTokenService(db, Clock)
            .RefreshAsync(refreshToken, CancellationToken.None));

        Assert.Single(results, result => result is not null);
        await using var verify = database.NewDb();
        Assert.Single(await verify.PlatformPersonRefreshTokens.Where(token => token.RevokedAtUtc == null).ToListAsync());
    }

    [PlatformAdminPostgresFact]
    public async Task PlatformAdminRefreshToken_TwoParallelRefreshes_OnlyOneGetsANewPair()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        var admin = NewAdmin();
        string refreshToken;
        await using (var seed = database.NewDb())
        {
            seed.PlatformAdminUsers.Add(admin);
            await seed.SaveChangesAsync();
            refreshToken = (await NewAdminTokens(seed).IssueAsync(admin, CancellationToken.None)).RefreshToken;
        }

        var results = await database.RaceAsync(db => NewAdminTokens(db).RefreshAsync(
            new AFK4.Shared.Contracts.Platform.Auth.PlatformAdminRefreshTokenRequest(refreshToken), CancellationToken.None));

        Assert.Single(results, result => result is not null);
        await using var verify = database.NewDb();
        Assert.Single(await verify.PlatformAdminRefreshTokens.Where(token => token.RevokedAtUtc == null).ToListAsync());
    }

    [PlatformAdminPostgresFact]
    public async Task TwoFactorChallenge_TwoParallelVerifiesWithTheSameRecoveryCode_OnlyOneSession()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string recoveryCode = "AB12CD34EF";
        var admin = NewAdmin(recoveryCodes: [recoveryCode]);
        string challengeToken;
        await using (var seed = database.NewDb())
        {
            seed.PlatformAdminUsers.Add(admin);
            await seed.SaveChangesAsync();
            challengeToken = (await NewTwoFactor(seed).StartChallengeAsync(admin, CancellationToken.None)).ChallengeToken;
        }

        var results = await database.RaceAsync(db => NewTwoFactor(db).VerifyAsync(challengeToken, recoveryCode, CancellationToken.None));

        Assert.Single(results, result => result.Session is not null);
        await using var verify = database.NewDb();
        Assert.Single(await verify.PlatformAdminRefreshTokens.ToListAsync());
    }

    [PlatformAdminPostgresFact]
    public async Task RecoveryCode_UsedInTwoDifferentChallengesAtOnce_OnlyOneSession()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string recoveryCode = "AB12CD34EF";
        var admin = NewAdmin(recoveryCodes: [recoveryCode]);
        string firstChallenge;
        string secondChallenge;
        await using (var seed = database.NewDb())
        {
            seed.PlatformAdminUsers.Add(admin);
            await seed.SaveChangesAsync();
            var twoFactor = NewTwoFactor(seed);
            firstChallenge = (await twoFactor.StartChallengeAsync(admin, CancellationToken.None)).ChallengeToken;
            secondChallenge = (await twoFactor.StartChallengeAsync(admin, CancellationToken.None)).ChallengeToken;
        }

        var tokens = new[] { firstChallenge, secondChallenge };
        var next = -1;
        var results = await database.RaceAsync(db =>
            NewTwoFactor(db).VerifyAsync(tokens[Interlocked.Increment(ref next)], recoveryCode, CancellationToken.None));

        Assert.Single(results, result => result.Session is not null);
        await using var verify = database.NewDb();
        Assert.Single(await verify.PlatformAdminRefreshTokens.ToListAsync());
        Assert.Equal("[]", (await verify.PlatformAdminUsers.SingleAsync()).RecoveryCodeHashesJson);
    }

    [PlatformAdminPostgresFact]
    public async Task StaffPhonePasswordReset_TwoParallelResetsWithTheSameCode_OnlyOneSucceeds()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string phone = "992937380070";
        var staff = NewStaff(Guid.NewGuid());
        staff.Phone = "+" + phone;
        staff.NormalizedPhone = phone;
        staff.PhoneVerifiedAtUtc = Now.AddDays(-1);
        await using (var seed = database.NewDb())
        {
            seed.StaffUsers.Add(staff);
            await seed.SaveChangesAsync();
            await NewPhoneReset(seed).RequestResetAsync(phone, CancellationToken.None);
        }

        var results = await database.RaceAsync(db => NewPhoneReset(db).ResetAsync(phone, "424242", "300200", CancellationToken.None));

        Assert.Single(results, result => result.Status == ResetPasswordByPhoneStatus.Success);
        await using var verify = database.NewDb();
        Assert.NotNull((await verify.StaffPhoneOtps.SingleAsync()).ConsumedAtUtc);
    }

    [PlatformAdminPostgresFact]
    public async Task StaffEmailPasswordReset_TwoParallelResetsWithTheSameCode_OnlyOneSucceeds()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        var staff = NewStaff(Guid.NewGuid());
        staff.Email = "owner@club.example";
        await using (var seed = database.NewDb())
        {
            seed.StaffUsers.Add(staff);
            await seed.SaveChangesAsync();
            await NewEmailReset(seed).RequestResetAsync("owner", CancellationToken.None);
        }

        var results = await database.RaceAsync(db => NewEmailReset(db).ResetAsync("owner", "424242", "300200", CancellationToken.None));

        Assert.Single(results, result => result.Status == ResetPasswordByEmailStatus.Success);
    }

    [PlatformAdminPostgresFact]
    public async Task PhoneKeyedOtp_TwoParallelConsumesOfTheSameCode_OnlyOneConfirmed()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string phone = "992937380070";
        await using (var seed = database.NewDb())
        {
            await NewPhoneKeyedStore(seed).IssueAsync(phone, PlatformPhoneOtpPurpose.Registration, CancellationToken.None);
        }

        var results = await database.RaceAsync(db => NewPhoneKeyedStore(db)
            .ConsumeAsync(phone, PlatformPhoneOtpPurpose.Registration, "424242", CancellationToken.None));

        Assert.Single(results, result => result.Status == PhoneOtpCheckStatus.Confirmed);
    }

    [PlatformAdminPostgresFact]
    public async Task StaffInvite_TwoParallelAcceptsWithTheSameCode_CreateOneStaffUser()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string phone = "+992937380070";
        var organizationId = Guid.NewGuid();
        var branchId = Guid.NewGuid();
        await using (var seed = database.NewDb())
        {
            await NewInvites(seed).CreateInviteAsync(
                organizationId, branchId, "cashier", "Кассир", phone, null,
                [OrganizationRoleNames.Operator], CancellationToken.None);
        }

        var results = await database.RaceAsync(db => NewInvites(db).AcceptInviteAsync(phone, "424242", "200100", CancellationToken.None));

        Assert.Single(results, result => result.Succeeded);
        await using var verify = database.NewDb();
        Assert.Single(await verify.StaffUsers.ToListAsync());
    }

    [PlatformAdminPostgresFact]
    public async Task PlatformAdminInvitation_TwoParallelAcceptsWithDifferentLogins_CreateOneAdmin()
    {
        await using var database = await OneTimeSecretRaceDatabase.CreateAsync();
        const string code = "InviteCodeInviteCodeInviteCode0000";
        await using (var seed = database.NewDb())
        {
            seed.PlatformAdminInvitations.Add(new PlatformAdminInvitationEntity
            {
                InvitationId = Guid.NewGuid(),
                CodeHash = SHA256.HashData(Encoding.UTF8.GetBytes(code)),
                Role = PlatformAdminRoleNames.PlatformSupport,
                Status = "pending",
                ExpiresAtUtc = Now.AddDays(1),
                CreatedByPlatformAdminUserId = Guid.NewGuid(),
                CreatedAtUtc = Now,
            });
            await seed.SaveChangesAsync();
        }

        var logins = new[] { "support1", "support2" };
        var next = -1;
        var results = await database.RaceAsync(db => NewDirectory(db).AcceptInvitationAsync(
            new AFK4.Shared.Contracts.Platform.Auth.AcceptPlatformAdminInvitationRequest(
                code, logins[Interlocked.Increment(ref next)], "Поддержка", "864209"),
            CancellationToken.None));

        Assert.Single(results, result => result.User is not null);
        await using var verify = database.NewDb();
        Assert.Single(await verify.PlatformAdminUsers.ToListAsync());
    }

    private static StaffUserEntity NewStaff(Guid organizationId)
    {
        var staff = new StaffUserEntity
        {
            StaffUserId = Guid.NewGuid(),
            OrganizationId = organizationId,
            UserName = "owner",
            NormalizedUserName = "OWNER",
            DisplayName = "Owner",
            IsActive = true,
            CreatedAtUtc = Now,
        };
        staff.PasswordHash = new PasswordHasher<StaffUserEntity>().HashPassword(staff, "200100");
        return staff;
    }

    private static PlatformAdminUserEntity NewAdmin(string[]? recoveryCodes = null) => new()
    {
        PlatformAdminUserId = Guid.NewGuid(),
        UserName = "root",
        NormalizedUserName = "ROOT",
        DisplayName = "Root",
        PasswordHash = "x",
        RolesJson = JsonSerializer.Serialize(new[] { PlatformAdminRoleNames.PlatformAdmin }),
        IsActive = true,
        CreatedAtUtc = Now,
        UpdatedAtUtc = Now,
        RecoveryCodeHashesJson = JsonSerializer.Serialize(
            (recoveryCodes ?? []).Select(code => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code))))),
    };

    private static OpaquePlatformAdminTokenService NewAdminTokens(PlatformDbContext db) =>
        new(db, Clock, new EfPlatformRolePermissionResolver(db));

    private static PlatformAdminTwoFactorService NewTwoFactor(PlatformDbContext db) => new(
        db,
        NewAdminTokens(db),
        new AesGcmSecretProtector(Options.Create(new SecretProtectionOptions
        {
            EncryptionKeyBase64 = Convert.ToBase64String(new byte[32]),
        })),
        Clock);

    private static PlatformAdminDirectoryService NewDirectory(PlatformDbContext db) =>
        new(db, Clock, new EfPlatformRolePermissionResolver(db));

    private static EfStaffPhonePasswordResetService NewPhoneReset(PlatformDbContext db) => new(
        db,
        new RecordingNotificationService(),
        new Sha256PhoneOtpHasher(),
        new FixedOtpGenerator("424242"),
        Clock,
        Options.Create(new PhoneOtpOptions()),
        Options.Create(new AFK4.Platform.Api.Notifications.NotificationOptions { DefaultLocale = "ru" }));

    private static EfStaffPasswordResetService NewEmailReset(PlatformDbContext db) => new(
        db,
        new RecordingNotificationService(),
        new FixedOtpGenerator("424242"),
        Clock,
        Options.Create(new PhoneOtpOptions()),
        Options.Create(new AFK4.Platform.Api.Notifications.NotificationOptions { DefaultLocale = "ru" }));

    private static PhoneKeyedOtpStore NewPhoneKeyedStore(PlatformDbContext db) => new(
        db,
        new Sha256PhoneOtpHasher(),
        new FixedOtpGenerator("424242"),
        Clock,
        Options.Create(new PhoneOtpOptions()));

    private static EfStaffInviteService NewInvites(PlatformDbContext db) => new(
        db,
        new RecordingNotificationService(),
        new FixedOtpGenerator("424242"),
        new Sha256PhoneOtpHasher(),
        Clock,
        Options.Create(new AFK4.Platform.Api.Notifications.NotificationOptions { DefaultLocale = "ru" }),
        new AFK4.Platform.Api.Platform.Entitlements.EfPlanLimitGuard(db));

    private sealed class FixedOtpGenerator(string code) : IPhoneOtpGenerator
    {
        public string Generate() => code;
    }
}
