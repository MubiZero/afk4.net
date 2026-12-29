using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Platform.Identity;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Shifts;
using AFK4.Platform.Api.Tests.Platform;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Счётчики попыток под залпом параллельных запросов — на настоящей базе: InMemory ни блокировки
/// строки, ни гонки не покажет. Каждый запрос идёт своим контекстом, как в проде.
/// </summary>
public sealed class AttemptCounterPostgresTests
{
    private const int Volley = 30;

    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-29T12:00:00Z");

    private static readonly TimeProvider Clock = new StoppedClock();

    [PlatformAdminPostgresFact]
    public Task PhoneCode_ComparesOnlyAsManyGuessesAsAllowed() => OnPostgresAsync(async options =>
    {
        const string phone = "992900000001";
        var otpOptions = Options.Create(new PhoneOtpOptions());
        await SeedAsync(options, db => db.PlatformPhoneOtps.Add(new PlatformPhoneOtpEntity
        {
            PlatformPhoneOtpId = Guid.NewGuid(),
            Phone = phone,
            Purpose = PlatformPhoneOtpPurpose.Registration,
            CodeHash = new Sha256PhoneOtpHasher().Hash("123456"),
            CreatedAtUtc = Now,
            ExpiresAtUtc = Now.AddMinutes(5),
        }));

        var results = await VolleyAsync(options, db =>
            new PhoneKeyedOtpStore(db, new Sha256PhoneOtpHasher(), null!, Clock, otpOptions)
                .ConsumeAsync(phone, PlatformPhoneOtpPurpose.Registration, "000000", CancellationToken.None));

        var max = otpOptions.Value.MaxAttempts;
        Assert.Equal(max, results.Count(result => result.Status == PhoneOtpCheckStatus.InvalidCode));
        Assert.Equal(Volley - max, results.Count(result => result.Status == PhoneOtpCheckStatus.TooManyAttempts));
        await using var after = new PlatformDbContext(options);
        Assert.Equal(max, (await after.PlatformPhoneOtps.SingleAsync()).AttemptCount);
    });

    /// <summary>Пауза и часовой потолок отправки — тоже счётчик: залпом уходит одна SMS, а не тридцать.</summary>
    [PlatformAdminPostgresFact]
    public Task SmsCodeRequests_SendOnlyOneCodePerCooldown() => OnPostgresAsync(async options =>
    {
        var results = await VolleyAsync(options, db =>
            new PhoneKeyedOtpStore(
                    db, new Sha256PhoneOtpHasher(), new RandomPhoneOtpGenerator(), Clock, Options.Create(new PhoneOtpOptions()))
                .IssueAsync("992900000006", PlatformPhoneOtpPurpose.Registration, CancellationToken.None));

        Assert.Single(results, result => result.Status == PhoneOtpIssueStatus.Issued);
        Assert.Equal(Volley - 1, results.Count(result => result.Status == PhoneOtpIssueStatus.CooldownActive));
        await using var after = new PlatformDbContext(options);
        Assert.Equal(1, await after.PlatformPhoneOtps.CountAsync());
    });

    [PlatformAdminPostgresFact]
    public Task StaffPassword_LocksAfterExactlyTheAllowedMisses() => OnPostgresAsync(async options =>
    {
        var organizationId = Guid.NewGuid();
        var staff = new StaffUserEntity
        {
            StaffUserId = Guid.NewGuid(),
            OrganizationId = organizationId,
            UserName = "kassa",
            NormalizedUserName = "KASSA",
            DisplayName = "Касса",
            IsActive = true,
            CreatedAtUtc = Now,
        };
        staff.PasswordHash = new PasswordHasher<StaffUserEntity>().HashPassword(staff, "246810");
        await SeedAsync(options, db => db.StaffUsers.Add(staff));

        await VolleyAsync(options, db => new PasswordHashingStaffCredentialService(db, null!, Clock)
            .SignInAsync(new StaffSignInRequest(organizationId, "kassa", "000000"), CancellationToken.None));

        await using var after = new PlatformDbContext(options);
        var saved = await after.StaffUsers.SingleAsync();
        Assert.Equal(CredentialLockoutLimits.MaxFailedAttempts, saved.FailedPasswordAttempts);
        Assert.Equal(Now.Add(CredentialLockoutLimits.LockoutDuration), saved.PasswordLockedUntilUtc);
    });

    [PlatformAdminPostgresFact]
    public Task PlatformAdminPasswordAndSecondFactor_LockAfterExactlyTheAllowedMisses() => OnPostgresAsync(async options =>
    {
        var admin = new PlatformAdminUserEntity
        {
            PlatformAdminUserId = Guid.NewGuid(),
            UserName = "root",
            NormalizedUserName = "ROOT",
            DisplayName = "Root",
            IsActive = true,
            CreatedAtUtc = Now,
        };
        admin.PasswordHash = new PasswordHasher<PlatformAdminUserEntity>().HashPassword(admin, "246810");
        await SeedAsync(options, db => db.PlatformAdminUsers.Add(admin));

        await VolleyAsync(options, db => new PasswordHashingPlatformAdminCredentialService(db, null!, Clock)
            .SignInAsync(new PlatformAdminSignInRequest("root", "000000"), CancellationToken.None));

        string challenge;
        await using (var db = new PlatformDbContext(options))
        {
            var saved = await db.PlatformAdminUsers.SingleAsync();
            challenge = (await new PlatformAdminTwoFactorService(db, null!, null!, Clock)
                .StartChallengeAsync(saved, CancellationToken.None)).ChallengeToken;
        }

        var verified = await VolleyAsync(options, db => new PlatformAdminTwoFactorService(db, null!, null!, Clock)
            .VerifyAsync(challenge, "000000", CancellationToken.None));

        Assert.Equal(CredentialLockoutLimits.MaxFailedAttempts, verified.Count(result => result.Error == TwoFactorError.InvalidCode));
        await using var after = new PlatformDbContext(options);
        var final = await after.PlatformAdminUsers.SingleAsync();
        Assert.Equal(CredentialLockoutLimits.MaxFailedAttempts, final.FailedPasswordAttempts);
        Assert.Equal(CredentialLockoutLimits.MaxFailedAttempts, final.FailedTwoFactorAttempts);
        Assert.NotNull(final.PasswordLockedUntilUtc);
        Assert.NotNull(final.TwoFactorLockedUntilUtc);
    });

    [PlatformAdminPostgresFact]
    public Task PlayerPin_LocksAfterExactlyTheAllowedMisses() => OnPostgresAsync(async options =>
    {
        var person = new PlatformPersonEntity
        {
            PlatformPersonId = Guid.NewGuid(),
            PhoneNumber = "+992900000002",
            IsActive = true,
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now,
        };
        person.PinHash = new PasswordHasher<PlatformPersonEntity>().HashPassword(person, "2468");
        await SeedAsync(options, db => db.PlatformPersons.Add(person));

        await VolleyAsync(options, db => new EfPlatformPinService(db, null!, null!, null!, null!, Clock, null!)
            .AuthenticateAsync(Guid.NewGuid(), "+992900000002", "0000", null, CancellationToken.None));

        await using var after = new PlatformDbContext(options);
        var saved = await after.PlatformPersons.SingleAsync();
        Assert.Equal(CredentialLockoutLimits.MaxFailedAttempts, saved.PinFailedCount);
        Assert.NotNull(saved.PinLockedUntilUtc);
    });

    /// <summary>
    /// Смена номера идёт одной Serializable-транзакцией: соперники по запертой строке получают
    /// «повторите», а не ошибку сервера, и каждая сверка PIN всё равно засчитана.
    /// </summary>
    [PlatformAdminPostgresFact]
    public Task PhoneChange_CountsEveryComparedPin_AndLosersGetConflict() => OnPostgresAsync(async options =>
    {
        var person = new PlatformPersonEntity
        {
            PlatformPersonId = Guid.NewGuid(),
            PhoneNumber = "+992900000004",
            IsActive = true,
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now,
        };
        person.PinHash = new PasswordHasher<PlatformPersonEntity>().HashPassword(person, "2468");
        await SeedAsync(options, db => db.PlatformPersons.Add(person));

        var results = await VolleyAsync(options, db => new PersonPhoneChangeService(
                db, null!, null!, null!, new AuditRecordStager(db, Clock, new StaffContextAccessor()), Clock,
                Options.Create(new NotificationOptions()), Options.Create(new PhoneChangeOptions()))
            .ConfirmAsync(person.PlatformPersonId, "+992900000005", "000000", "0000", CancellationToken.None));

        var refused = results.Count(result => result.Status == PhoneChangeStatus.PinRefused);
        Assert.All(results, result => Assert.True(
            result.Status is PhoneChangeStatus.PinRefused or PhoneChangeStatus.Conflict, result.Status.ToString()));
        await using var after = new PlatformDbContext(options);
        var failed = (await after.PlatformPersons.SingleAsync()).PinFailedCount;
        Assert.InRange(failed, 1, CredentialLockoutLimits.MaxFailedAttempts);
        // Сверх засчитанных PinRefused получают только те, кому отказал замок, без сверки.
        Assert.True(refused >= failed, $"refused {refused}, counted {failed}");
    });

    [PlatformAdminPostgresFact]
    public Task DeviceSignIn_ComparesOnlyAsManyPinsAsAllowed() => OnPostgresAsync(async options =>
    {
        var deviceId = Guid.NewGuid();
        await SeedAsync(options, db => db.Devices.Add(new DeviceEntity
        {
            DeviceId = deviceId,
            OrganizationId = Guid.NewGuid(),
            BranchId = Guid.NewGuid(),
            MachineName = "PC-001",
            DisplayName = "PC-001",
            DevicePublicKey = "key",
            Role = "client",
            EnrollmentState = DeviceEnrollmentStateNames.Approved,
            AgentVersion = "1",
            ShellVersion = "1",
        }));

        var results = await VolleyAsync(options, async db =>
        {
            var device = await db.Devices.SingleAsync(candidate => candidate.DeviceId == deviceId);
            var pins = new EfPlatformPinService(db, null!, null!, null!, null!, Clock, null!);
            return await new DevicePlayerSignInService(db, pins, null!, null!, Clock)
                .SignInAsync(device, "+992900000003", "0000", CancellationToken.None);
        });

        const int max = DevicePlayerSignInService.MaxFailedAttempts;
        Assert.Equal(max, results.Count(result => result.Error == DevicePlayerSignInErrorCodeNames.SignInRefused));
        Assert.Equal(Volley - max, results.Count(result => result.Error == DevicePlayerSignInErrorCodeNames.TooManyAttempts));
        await using var after = new PlatformDbContext(options);
        Assert.Equal(max, (await after.Devices.SingleAsync()).PlayerSignInFailedCount);
    });

    [PlatformAdminPostgresFact]
    public Task SeatingCode_SearchesOnlyAsManyCodesAsAllowed() => OnPostgresAsync(async options =>
    {
        var playerId = Guid.NewGuid();
        var organizationId = Guid.NewGuid();

        // Строк счётчика ещё нет: залп заодно проверяет, что первые промахи не теряются.
        var blocked = await VolleyAsync(options, db => new SeatingCodeAttemptGuard(db, Clock)
            .TryBeginAsync(playerId, organizationId, CancellationToken.None));

        const int max = SeatingCodeAttemptGuard.MaxPlayerFailures;
        Assert.Equal(max, blocked.Count(until => until is null));
        Assert.All(blocked.Where(until => until is not null), until => Assert.Equal(Now.Add(SeatingCodeAttemptGuard.Window), until));
        await using var after = new PlatformDbContext(options);
        var counters = await after.SeatingCodeAttemptCounters.ToListAsync();
        Assert.Equal(2, counters.Count);
        Assert.All(counters, counter => Assert.Equal(max, counter.FailedCount));
    });

    /// <summary>
    /// Подпись расхождения идёт тем же счётчиком, что вход: отказ закрыть смену не откатывает промах, и
    /// залпом ПИН старшего не подобрать.
    /// </summary>
    [PlatformAdminPostgresFact]
    public Task ShiftSignerPin_IsCountedEvenThoughTheCloseIsRefused() => OnPostgresAsync(async options =>
    {
        var organizationId = Guid.NewGuid();
        var branchId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var cashier = Guid.NewGuid();
        var manager = new StaffUserEntity
        {
            StaffUserId = Guid.NewGuid(), OrganizationId = organizationId, UserName = "boss", NormalizedUserName = "BOSS",
            DisplayName = "Старший", IsActive = true, CreatedAtUtc = Now,
        };
        manager.PasswordHash = new PasswordHasher<StaffUserEntity>().HashPassword(manager, "246810");
        await SeedAsync(options, db =>
        {
            db.StaffUsers.Add(manager);
            db.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
            {
                StaffRoleAssignmentId = Guid.NewGuid(), StaffUserId = manager.StaffUserId, OrganizationId = organizationId,
                BranchId = branchId, RoleName = OrganizationRoleNames.BranchManager,
            });
            db.Shifts.Add(new ShiftEntity
            {
                ShiftId = shiftId, OrganizationId = organizationId, BranchId = branchId, OpenedByStaffUserId = cashier,
                State = ShiftStateNames.Open, CurrencyCode = "TJS", StartingCashMinorUnits = 50_000,
                OpeningNote = "", ClosingNote = "", OpenedAtUtc = Now,
            });
        });

        var attempt = 0;
        var results = await VolleyAsync(options, db => new EfShiftService(db, Clock).CloseShiftAsync(
            shiftId, cashier,
            new CloseShiftRequest(organizationId, new MoneyDto("TJS", 0), "", $"close-{Interlocked.Increment(ref attempt)}",
                manager.StaffUserId, "недостача", "000000"),
            CancellationToken.None));

        const int max = CredentialLockoutLimits.MaxFailedAttempts;
        Assert.Equal(max, results.Count(result => result.Code == ShiftErrorCodeNames.SignOffPinInvalid));
        Assert.Equal(Volley - max, results.Count(result => result.Code == StaffAuthErrorCodeNames.TooManyPasswordAttempts));
        await using var after = new PlatformDbContext(options);
        Assert.Equal(max, (await after.StaffUsers.SingleAsync()).FailedPasswordAttempts);
        Assert.Equal(ShiftStateNames.Open, (await after.Shifts.SingleAsync()).State);
    });

    private static async Task<T[]> VolleyAsync<T>(
        DbContextOptions<PlatformDbContext> options, Func<PlatformDbContext, Task<T>> request) =>
        await Task.WhenAll(Enumerable.Range(0, Volley).Select(_ => Task.Run(async () =>
        {
            await using var db = new PlatformDbContext(options);
            return await request(db);
        })));

    private static async Task SeedAsync(DbContextOptions<PlatformDbContext> options, Action<PlatformDbContext> seed)
    {
        await using var db = new PlatformDbContext(options);
        seed(db);
        await db.SaveChangesAsync();
    }

    private static async Task OnPostgresAsync(Func<DbContextOptions<PlatformDbContext>, Task> test)
    {
        var connectionString = Environment.GetEnvironmentVariable(PlatformAdminPostgresFactAttribute.EnvironmentVariable)!;
        var schema = $"attempts_{Guid.NewGuid():N}";
        await using var root = new NpgsqlConnection(connectionString);
        await root.OpenAsync();
        await using (var create = root.CreateCommand())
        {
            create.CommandText = $"CREATE SCHEMA \"{schema}\"";
            await create.ExecuteNonQueryAsync();
        }

        try
        {
            var options = new DbContextOptionsBuilder<PlatformDbContext>()
                .UseNpgsql(new NpgsqlConnectionStringBuilder(connectionString) { SearchPath = schema }.ConnectionString)
                .Options;
            await using (var migrationDb = new PlatformDbContext(options))
            {
                await migrationDb.Database.MigrateAsync();
            }

            await test(options);
        }
        finally
        {
            await using var drop = root.CreateCommand();
            drop.CommandText = $"DROP SCHEMA IF EXISTS \"{schema}\" CASCADE";
            await drop.ExecuteNonQueryAsync();
        }
    }

    private sealed class StoppedClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
