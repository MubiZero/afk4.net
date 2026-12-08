using AFK4.Platform.Api.Reservations;

namespace AFK4.Platform.Api.Tests.Reservations;

public sealed class ReservationDurationTests
{
    private static readonly DateTimeOffset Start = DateTimeOffset.Parse("2026-12-08T10:00:00Z");

    [Theory]
    [InlineData(60, 60)]
    [InlineData(89.6, 90)]
    public void RoundedMinutes_RoundsToWholeMinutes(double minutes, int expected) =>
        Assert.Equal(expected, ReservationDuration.RoundedMinutes(Start, Start.AddMinutes(minutes)));

    [Fact]
    public void Minutes_NeverBelowOne()
    {
        var reservation = new AFK4.Platform.Api.Data.ReservationEntity { StartsAtUtc = Start, EndsAtUtc = Start };

        Assert.Equal(1, ReservationDuration.Minutes(reservation));
    }
}
