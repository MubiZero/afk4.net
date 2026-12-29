using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Reports;
using AFK4.Platform.Api.Tests.Billing;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests.Notifications;

public sealed class EfDailySummaryRunnerTests
{
    // Runner is invoked early on 2026-06-02; the summarized day is the prior UTC day, 2026-06-01.
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-06-02T06:00:00Z");
    private static readonly DateTimeOffset Yesterday = DateTimeOffset.Parse("2026-06-01T12:00:00Z");
    private static readonly Guid OrgId = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private static readonly Guid BranchId = Guid.Parse("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee");

    private static PlatformDbContext NewContext() =>
        new(new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options);

    private static async Task SeedOrgWithOwnerAsync(PlatformDbContext db, string? ownerEmail = "owner@club.example")
    {
        var ownerId = Guid.NewGuid();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = OrgId, Slug = "club", Name = "Demo Club", Status = "active",
            PlanCode = "starter", SubscriptionStatus = "active", LimitsJson = "{}", CreatedAtUtc = Now, UpdatedAtUtc = Now
        });
        db.Branches.Add(new BranchEntity
        {
            BranchId = BranchId, OrganizationId = OrgId, Name = "Central Branch", CreatedAtUtc = Now
        });
        db.StaffUsers.Add(new StaffUserEntity
        {
            StaffUserId = ownerId, OrganizationId = OrgId, UserName = "owner", NormalizedUserName = "OWNER",
            DisplayName = "Club Owner", Email = ownerEmail, PasswordHash = "x", IsActive = true, CreatedAtUtc = Now
        });
        db.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
        {
            StaffRoleAssignmentId = Guid.NewGuid(), StaffUserId = ownerId,
            OrganizationId = OrgId, BranchId = BranchId, RoleName = OrganizationRoleNames.OrganizationOwner
        });
        await db.SaveChangesAsync();
    }

    private static PosSaleEntity PaidSale(long totalMinorUnits, DateTimeOffset paidAtUtc) => new()
    {
        PosSaleId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, ShiftId = Guid.NewGuid(),
        CreatedByStaffUserId = Guid.NewGuid(), State = PosSaleStateNames.Paid, CurrencyCode = "TJS",
        TotalMinorUnits = totalMinorUnits, CreatedAtUtc = paidAtUtc, PaidAtUtc = paidAtUtc
    };

    private static ShiftEntity ClosedShift(long differenceMinorUnits, DateTimeOffset closedAtUtc) => new()
    {
        ShiftId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, State = ShiftStateNames.Closed,
        CurrencyCode = "TJS", StartingCashMinorUnits = 100000, CountedCashMinorUnits = 100000 + differenceMinorUnits,
        ExpectedCashMinorUnits = 100000, DifferenceMinorUnits = differenceMinorUnits,
        OpenedAtUtc = closedAtUtc.AddHours(-8), ClosedAtUtc = closedAtUtc
    };

    private static LedgerEntryEntity RefundEntry(long amountMinorUnits, DateTimeOffset createdAtUtc) => new()
    {
        LedgerEntryId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, PlayerAccountId = Guid.NewGuid(),
        EntryType = LedgerEntryTypeNames.Refund, AccountType = LedgerAccountTypeNames.Wallet,
        AmountMinorUnits = amountMinorUnits, CurrencyCode = "TJS",
        CreatedByStaffUserId = Guid.NewGuid(), CreatedAtUtc = createdAtUtc
    };

    private static LedgerEntryEntity WriteOffEntry(long amountMinorUnits, DateTimeOffset createdAtUtc) => new()
    {
        LedgerEntryId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, PlayerAccountId = Guid.NewGuid(),
        EntryType = LedgerEntryTypeNames.ManualCorrection, AccountType = LedgerAccountTypeNames.Debt,
        AmountMinorUnits = amountMinorUnits, CurrencyCode = "TJS",
        CreatedByStaffUserId = Guid.NewGuid(), CreatedAtUtc = createdAtUtc
    };

    private static AuditRecordEntity CompAudit(DateTimeOffset createdAtUtc, long amount = 0) => new()
    {
        AuditRecordId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId,
        ActorStaffUserId = Guid.NewGuid(), Action = AuditActionNames.SessionComp, TargetType = "Session",
        Outcome = AuditOutcome.Succeeded, SourceApp = "test", AmountMinorUnits = amount, CreatedAtUtc = createdAtUtc
    };

    // Филиал по умолчанию в Asia/Dushanbe (UTC+5): "yesterday" is the prior local day.
    private static EfDailySummaryRunner NewRunner(PlatformDbContext db, RecordingNotificationService recorder) =>
        new(db, new EfOrganizationOwnerResolver(db), recorder, new OrganizationAdminReportService(db, new EfReportService(db)));

    [Fact]
    public async Task RunAsync_OrgWithActivityYesterday_EnqueuesDigestSummaryToOwner()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        db.PosSales.AddRange(PaidSale(5000, Yesterday), PaidSale(2500, Yesterday));
        db.Shifts.Add(ClosedShift(-2500, Yesterday)); // 25.00 short
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        var count = await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        Assert.Equal(1, count);
        var request = Assert.Single(recorder.Requests);
        Assert.Equal(NotificationTemplateKeys.OwnerDailySummary, request.TemplateKey);
        Assert.Equal(NotificationCategory.Digest, request.Category);
        Assert.Equal("owner@club.example", request.Recipient.EmailAddress);
        Assert.Equal($"daily-summary:{OrgId:N}:2026-06-01", request.IdempotencyKey);
        Assert.Equal("Demo Club", request.Tokens["organizationName"]);
        Assert.Equal("01.06.2026", request.Tokens["date"]);
        Assert.Equal(ReportMoney.Format(7500, "TJS", "ru"), request.Tokens["revenue"]);
        Assert.Equal("2", request.Tokens["salesCount"]);
        Assert.Equal("1", request.Tokens["shiftsClosed"]);
        Assert.Equal("1", request.Tokens["discrepancyCount"]);
        Assert.Equal(ReportMoney.Format(-2500, "TJS", "ru", signed: true), request.Tokens["discrepancyTotal"]);
    }

    [Fact]
    public async Task RunAsync_OnlyAggregatesPriorDayWindow()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        // Business day is Asia/Dushanbe (UTC+5): the window for 2026-06-01 local is
        // [2026-05-31T19:00Z, 2026-06-01T19:00Z). These probes prove the boundary is LOCAL, not UTC.
        db.PosSales.AddRange(
            PaidSale(5000, Yesterday),                                            // Jun 1 17:00 local — in window
            PaidSale(9999, DateTimeOffset.Parse("2026-06-01T20:00:00Z")),         // Jun 2 01:00 local — today, excluded (still UTC-day Jun 1)
            PaidSale(8888, DateTimeOffset.Parse("2026-05-31T18:00:00Z")));        // May 31 23:00 local — day before, excluded
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        var request = Assert.Single(recorder.Requests);
        Assert.Equal(ReportMoney.Format(5000, "TJS", "ru"), request.Tokens["revenue"]);
        Assert.Equal("1", request.Tokens["salesCount"]);
    }

    [Fact]
    public async Task RunAsync_BranchInOtherTimeZone_SummarizesItsLocalDay()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        db.Branches.Single().PreferredTimeZone = "Asia/Dubai"; // UTC+4
        // Now is Dec 8 09:00 in Dubai, so the summarized day is Dec 7 local: [Dec 6 20:00Z, Dec 7 20:00Z).
        // At Dushanbe's UTC+5 the same sale (Dec 7 23:30 Dubai) would fall into the next day.
        db.PosSales.Add(PaidSale(5000, DateTimeOffset.Parse("2026-12-07T19:30:00Z")));
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        await NewRunner(db, recorder).RunAsync(DateTimeOffset.Parse("2026-12-08T05:00:00Z"), CancellationToken.None);

        var request = Assert.Single(recorder.Requests);
        Assert.Equal("07.12.2026", request.Tokens["date"]);
        Assert.Equal(ReportMoney.Format(5000, "TJS", "ru"), request.Tokens["revenue"]);
    }

    [Fact]
    public async Task RunAsync_IncludesAntiFraudRollupTokens()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        db.PosSales.Add(PaidSale(5000, Yesterday));
        db.LedgerEntries.Add(RefundEntry(-4200, Yesterday));
        db.LedgerEntries.Add(WriteOffEntry(-5000, Yesterday));
        db.AuditRecords.Add(CompAudit(Yesterday, 3000));
        db.AuditRecords.Add(CompAudit(Yesterday, 1500));
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        var request = Assert.Single(recorder.Requests);
        Assert.Equal(ReportMoney.Format(4200, "TJS", "ru"), request.Tokens["refundTotal"]);
        Assert.Equal("2", request.Tokens["compCount"]);
        Assert.Equal(ReportMoney.Format(4500, "TJS", "ru"), request.Tokens["compValueTotal"]);
        Assert.Equal(ReportMoney.Format(5000, "TJS", "ru"), request.Tokens["writeOffTotal"]);
        Assert.Equal(ReportMoney.Format(0, "TJS", "ru"), request.Tokens["manualCorrectionTotal"]);
    }

    [Fact]
    public async Task RunAsync_OrgWithOnlyRefundsNoSalesOrShifts_StillSummarizes()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        db.LedgerEntries.Add(RefundEntry(-4200, Yesterday));
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        var count = await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        Assert.Equal(1, count);
        var request = Assert.Single(recorder.Requests);
        Assert.Equal(ReportMoney.Format(4200, "TJS", "ru"), request.Tokens["refundTotal"]);
    }

    [Fact]
    public async Task RunAsync_NoActivity_SendsNothing()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db);
        var recorder = new RecordingNotificationService();

        var count = await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        Assert.Equal(0, count);
        Assert.Empty(recorder.Requests);
    }

    [Fact]
    public async Task RunAsync_ActivityButNoOwnerEmail_SendsNothing()
    {
        await using var db = NewContext();
        await SeedOrgWithOwnerAsync(db, ownerEmail: null);
        db.PosSales.Add(PaidSale(5000, Yesterday));
        await db.SaveChangesAsync();
        var recorder = new RecordingNotificationService();

        var count = await NewRunner(db, recorder).RunAsync(Now, CancellationToken.None);

        Assert.Equal(0, count);
        Assert.Empty(recorder.Requests);
    }
}
