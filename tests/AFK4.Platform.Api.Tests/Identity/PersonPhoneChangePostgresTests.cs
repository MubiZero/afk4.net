using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Tests.Billing;
using AFK4.Platform.Api.Tests.Sessions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Гонка смен номера. Проверяется только на настоящем PostgreSQL: InMemory не знает ни транзакций,
/// ни уникального индекса, и «гонки» там не бывает вовсе.
/// </summary>
public sealed class PersonPhoneChangePostgresTests
{
    private const string Pin = "135790";
    private const string Code = "424242";
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-08T10:00:00Z");

    private sealed class FixedCode : IPhoneOtpGenerator
    {
        public string Generate() => Code;
    }

    private sealed class NoStaff : IStaffContextAccessor
    {
        public StaffContext? Current { get; set; }
    }

    // Двое подтверждают один и тот же номер одним и тем же кодом в одну секунду: номер достаётся
    // ровно одному, у второго не меняется ни личность, ни карточки.
    [PostgresSessionFact]
    public async Task TwoPeopleRacingForOneNumber_OnlyOneGetsIt()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        var first = await AddPersonWithCardAsync(database, "+992900000911");
        var second = await AddPersonWithCardAsync(database, "+992900000912");
        await IssueCodeAsync(database, "992900000919");

        var results = await Task.WhenAll(
            ConfirmAsync(database, first, "+992900000919"),
            ConfirmAsync(database, second, "+992900000919"));

        Assert.Single(results, result => result.Status == PhoneChangeStatus.Changed);
        await using var verify = database.CreateDbContext();
        var owners = await verify.PlatformPersons.Where(p => p.PhoneNumber == "+992900000919").ToListAsync();
        var winner = Assert.Single(owners);
        foreach (var personId in new[] { first, second })
        {
            var person = await verify.PlatformPersons.SingleAsync(p => p.PlatformPersonId == personId);
            var card = await verify.PlayerAccounts.SingleAsync(a => a.PlatformPersonId == personId);
            Assert.Equal(person.PhoneNumber, card.PhoneNumber);
        }

        Assert.Contains(winner.PlatformPersonId, new[] { first, second });
    }

    // Одна личность подтверждает два разных номера одновременно: какой бы ни победил, личность и её
    // карточки остаются на одном номере.
    [PostgresSessionFact]
    public async Task TwoChangesOfOneAccount_LeaveThePersonAndItsCardsOnOneNumber()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        var person = await AddPersonWithCardAsync(database, "+992900000921");
        await IssueCodeAsync(database, "992900000928");
        await IssueCodeAsync(database, "992900000929");

        var results = await Task.WhenAll(
            ConfirmAsync(database, person, "+992900000928"),
            ConfirmAsync(database, person, "+992900000929"));

        Assert.Contains(results, result => result.Status == PhoneChangeStatus.Changed);
        await using var verify = database.CreateDbContext();
        var stored = await verify.PlatformPersons.SingleAsync(p => p.PlatformPersonId == person);
        var card = await verify.PlayerAccounts.SingleAsync(a => a.PlatformPersonId == person);
        Assert.Contains(stored.PhoneNumber, new[] { "+992900000928", "+992900000929" });
        Assert.Equal(stored.PhoneNumber, card.PhoneNumber);
    }

    private static async Task<PhoneChangeResult> ConfirmAsync(
        SessionStartPostgresFixture database, Guid personId, string phone)
    {
        await using var db = database.CreateDbContext();
        return await Service(db).ConfirmAsync(personId, phone, Code, Pin, CancellationToken.None);
    }

    private static async Task IssueCodeAsync(SessionStartPostgresFixture database, string normalizedPhone)
    {
        await using var db = database.CreateDbContext();
        var issued = await Store(db).IssueAsync(normalizedPhone, PlatformPhoneOtpPurpose.PhoneChange, CancellationToken.None);
        Assert.Equal(PhoneOtpIssueStatus.Issued, issued.Status);
    }

    private static PhoneKeyedOtpStore Store(PlatformDbContext db) => new(
        db, new Sha256PhoneOtpHasher(), new FixedCode(), TimeProvider.System, Options.Create(new PhoneOtpOptions()));

    private static PersonPhoneChangeService Service(PlatformDbContext db)
    {
        var notifications = new RecordingNotificationService();
        return new(
            db,
            Store(db),
            new PersonCodeSms(Store(db), notifications, Options.Create(new NotificationOptions())),
            notifications,
            new AuditRecordStager(db, TimeProvider.System, new NoStaff()),
            TimeProvider.System,
            Options.Create(new NotificationOptions()),
            Options.Create(new PhoneChangeOptions()));
    }

    private static async Task<Guid> AddPersonWithCardAsync(SessionStartPostgresFixture database, string phone)
    {
        await using var db = database.CreateDbContext();
        var organizationId = Guid.NewGuid();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = organizationId,
            Slug = $"club-{organizationId:N}",
            Name = "Клуб",
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now,
        });
        var person = new PlatformPersonEntity
        {
            PlatformPersonId = Guid.NewGuid(),
            PhoneNumber = phone,
            DisplayName = "Игрок",
            PhoneVerifiedAtUtc = Now,
            IsActive = true,
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now,
        };
        person.PinHash = new PasswordHasher<PlatformPersonEntity>().HashPassword(person, Pin);
        db.PlatformPersons.Add(person);
        db.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = Guid.NewGuid(),
            OrganizationId = organizationId,
            PlatformPersonId = person.PlatformPersonId,
            DisplayName = "Карточка",
            PhoneNumber = phone,
            IsActive = true,
            CreatedAtUtc = Now,
        });
        await db.SaveChangesAsync();
        return person.PlatformPersonId;
    }
}
