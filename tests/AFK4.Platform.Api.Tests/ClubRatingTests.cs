using AFK4.Platform.Api.Reviews;

namespace AFK4.Platform.Api.Tests;

public sealed class ClubRatingTests
{
    [Theory]
    [InlineData(4.26, 4.3)]
    [InlineData(4.24, 4.2)]
    [InlineData(5.0, 5.0)]
    [InlineData(3.0 + 2.0 / 3.0, 3.7)]
    public void Round_KeepsOneDecimal(double average, double expected) =>
        Assert.Equal(expected, ClubRating.Round(average));
}
