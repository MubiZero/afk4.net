using AFK4.Shared.Contracts.Common;

namespace AFK4.Shared.Contracts.Tests.Common;

public sealed class DailyWindowTests
{
    [Theory]
    [InlineData(600, 1080, 600, true)]   // начало входит
    [InlineData(600, 1080, 1080, false)] // конец не входит
    [InlineData(600, 1080, 300, false)]
    [InlineData(1320, 360, 1400, true)]  // 22:00-06:00, вечер
    [InlineData(1320, 360, 120, true)]   // 22:00-06:00, после полуночи
    [InlineData(1320, 360, 720, false)]
    [InlineData(480, 480, 0, true)]      // равные границы: целые сутки
    public void Contains_Minutes(int start, int end, int minute, bool expected) =>
        Assert.Equal(expected, DailyWindow.Contains(start, end, minute));

    [Fact]
    public void Contains_TimeOnly_CrossesMidnight()
    {
        var start = new TimeOnly(22, 0);
        var end = new TimeOnly(6, 0);

        Assert.True(DailyWindow.Contains(start, end, new TimeOnly(23, 30)));
        Assert.True(DailyWindow.Contains(start, end, new TimeOnly(5, 59)));
        Assert.False(DailyWindow.Contains(start, end, new TimeOnly(6, 0)));
    }

    [Theory]
    [InlineData(1430, 5, 15)]
    [InlineData(100, 100, 0)]
    [InlineData(100, 90, 1430)]
    public void MinutesSince_WrapsThroughMidnight(int scheduled, int current, int expected) =>
        Assert.Equal(expected, DailyWindow.MinutesSince(scheduled, current));
}
