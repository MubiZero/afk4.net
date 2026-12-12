using System.Collections.Concurrent;

namespace AFK4.Platform.Api.Install;

public sealed class InMemoryInstallRequestThrottle(TimeProvider timeProvider)
{
    private static readonly TimeSpan Window = TimeSpan.FromSeconds(60);
    private readonly ConcurrentDictionary<string, RequestWindow> windows = new(StringComparer.Ordinal);
    private long lastSweepTicks;

    /// <summary>Сколько адресов сейчас на учёте; нужен тесту, что истёкшие окна не копятся.</summary>
    internal int TrackedWindowCount => windows.Count;

    public async Task<InstallRequestThrottleDecision> ApplyAsync(string sourceIp, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sourceIp))
        {
            return InstallRequestThrottleDecision.Allowed(TimeSpan.Zero);
        }

        var now = timeProvider.GetUtcNow();
        SweepExpiredWindows(now);
        var window = windows.AddOrUpdate(
            sourceIp,
            _ => new RequestWindow(now, Count: 1),
            (_, existing) =>
            {
                if (now - existing.StartedAtUtc >= Window)
                {
                    return new RequestWindow(now, Count: 1);
                }

                return existing with { Count = existing.Count + 1 };
            });

        var delay = window.Count switch
        {
            >= 200 => TimeSpan.FromSeconds(60),
            >= 100 => TimeSpan.FromSeconds(5),
            >= 50 => TimeSpan.FromSeconds(1),
            _ => TimeSpan.Zero
        };

        if (window.Count >= 200)
        {
            return InstallRequestThrottleDecision.Rejected(delay);
        }

        if (delay > TimeSpan.Zero)
        {
            await Task.Delay(delay, cancellationToken);
        }

        return InstallRequestThrottleDecision.Allowed(delay);
    }

    /// <summary>
    /// Окна истёкших адресов раньше не удалялись никогда: каждый новый адрес оставлял запись
    /// навсегда. Раз в окно проходим по словарю и убираем те, что уже не считаются.
    /// </summary>
    private void SweepExpiredWindows(DateTimeOffset now)
    {
        var last = Interlocked.Read(ref lastSweepTicks);
        if (now.UtcTicks - last < Window.Ticks
            || Interlocked.CompareExchange(ref lastSweepTicks, now.UtcTicks, last) != last)
        {
            return;
        }

        foreach (var (sourceIp, window) in windows)
        {
            if (now - window.StartedAtUtc >= Window)
            {
                // Только если запись не успели обновить: пара ключ-значение, а не один ключ.
                windows.TryRemove(new KeyValuePair<string, RequestWindow>(sourceIp, window));
            }
        }
    }

    private sealed record RequestWindow(DateTimeOffset StartedAtUtc, int Count);
}
