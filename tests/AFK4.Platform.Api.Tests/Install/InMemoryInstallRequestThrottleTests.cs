using AFK4.Platform.Api.Install;

namespace AFK4.Platform.Api.Tests.Install;

public sealed class InMemoryInstallRequestThrottleTests
{
    [Fact]
    public async Task ExpiredWindows_AreDropped_SoMemoryDoesNotGrowWithEveryNewAddress()
    {
        var clock = new MovingClock(DateTimeOffset.Parse("2026-12-12T10:00:00Z"));
        var throttle = new InMemoryInstallRequestThrottle(clock);

        for (var host = 0; host < 100; host++)
        {
            await throttle.ApplyAsync($"10.0.0.{host}", CancellationToken.None);
        }

        Assert.Equal(100, throttle.TrackedWindowCount);

        clock.Now = clock.Now.AddSeconds(61);
        await throttle.ApplyAsync("10.9.9.9", CancellationToken.None);

        Assert.Equal(1, throttle.TrackedWindowCount);
    }

    [Fact]
    public async Task LiveWindow_StillCounts_AfterASweep()
    {
        var clock = new MovingClock(DateTimeOffset.Parse("2026-12-12T10:00:00Z"));
        var throttle = new InMemoryInstallRequestThrottle(clock);
        for (var request = 0; request < 49; request++)
        {
            await throttle.ApplyAsync("10.0.0.1", CancellationToken.None);
        }

        clock.Now = clock.Now.AddSeconds(30);
        await throttle.ApplyAsync("10.0.0.2", CancellationToken.None);
        var fiftieth = await throttle.ApplyAsync("10.0.0.1", CancellationToken.None);

        Assert.False(fiftieth.IsRejected);
        Assert.Equal(TimeSpan.FromSeconds(1), fiftieth.RetryAfter);
    }

    private sealed class MovingClock(DateTimeOffset start) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = start;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
