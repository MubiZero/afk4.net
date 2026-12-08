using AFK4.Platform.Api.Platform.Analytics;

namespace AFK4.Platform.Api.Tests.Platform.Analytics;

public sealed class BranchLocalTimeTests
{
    [Fact]
    public void LocalDate_AndMinuteOfDay_FollowBranchZone()
    {
        var zone = BranchLocalTime.ResolveZone("Asia/Dubai"); // UTC+4
        var instant = DateTimeOffset.Parse("2026-12-07T21:30:00Z");

        Assert.Equal(new DateOnly(2026, 12, 8), BranchLocalTime.LocalDate(instant, zone));
        Assert.Equal(90, BranchLocalTime.MinuteOfDay(instant, zone));
    }

    [Fact]
    public void StartOfDayUtc_IsLocalMidnight()
    {
        var zone = BranchLocalTime.ResolveZone("Asia/Dushanbe"); // UTC+5

        Assert.Equal(DateTimeOffset.Parse("2026-12-06T19:00:00Z"), BranchLocalTime.StartOfDayUtc(new DateOnly(2026, 12, 7), zone));
    }

    [Fact]
    public void ResolveZone_UnknownOrEmptyId_FallsBackToUtc()
    {
        Assert.Equal(TimeZoneInfo.Utc, BranchLocalTime.ResolveZone("Nowhere/Land"));
        Assert.Equal(TimeZoneInfo.Utc, BranchLocalTime.ResolveZone(null));
    }
}
