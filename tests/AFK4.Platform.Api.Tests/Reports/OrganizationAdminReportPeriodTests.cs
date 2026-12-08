using AFK4.Platform.Api.Reports;

namespace AFK4.Platform.Api.Tests.Reports;

public sealed class OrganizationAdminReportPeriodTests
{
    [Fact]
    public void Resolve_UsesBranchTimezoneAndHalfOpenEndDate()
    {
        var period = OrganizationAdminReportPeriod.Resolve(
            new DateOnly(2026, 7, 29),
            new DateOnly(2026, 7, 29),
            "Asia/Dushanbe");

        Assert.Equal(DateTimeOffset.Parse("2026-07-28T19:00:00Z"), period.FromUtc);
        Assert.Equal(DateTimeOffset.Parse("2026-07-29T19:00:00Z"), period.ToUtc);
        Assert.Equal("Asia/Dushanbe", period.TimeZone);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Not/AZone")]
    public void Resolve_WithUnknownBranchTimezone_FallsBackToUtcLikeTheRestOfTheProject(string timeZoneId)
    {
        // Раньше отчёт падал 500 на незнакомом поясе, а остальные части молча брали UTC.
        var period = OrganizationAdminReportPeriod.Resolve(new DateOnly(2026, 7, 29), new DateOnly(2026, 7, 29), timeZoneId);

        Assert.Equal(DateTimeOffset.Parse("2026-07-29T00:00:00Z"), period.FromUtc);
        Assert.Equal(DateTimeOffset.Parse("2026-07-30T00:00:00Z"), period.ToUtc);
    }

    [Fact]
    public void PreviousOf_IsTheSameNumberOfDaysRightBefore()
    {
        Assert.Equal(
            (new DateOnly(2026, 6, 28), new DateOnly(2026, 6, 30)),
            OrganizationAdminReportPeriod.PreviousOf(new DateOnly(2026, 7, 1), new DateOnly(2026, 7, 3)));
    }

    [Fact]
    public void Resolve_RejectsAnInvertedRange()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => OrganizationAdminReportPeriod.Resolve(
            new DateOnly(2026, 7, 30),
            new DateOnly(2026, 7, 29),
            "Asia/Dushanbe"));
    }

    [Fact]
    public void Resolve_RejectsRangesLongerThanOneYear()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => OrganizationAdminReportPeriod.Resolve(
            new DateOnly(2025, 1, 1),
            new DateOnly(2026, 1, 2),
            "Asia/Dushanbe"));
    }
}
