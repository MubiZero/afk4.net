using System.Text.Json;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.Enforcement;

/// <summary>
/// Последний принятый номер офлайн-аренды по каждой сессии. После «конца» аренда стирается из хранилища,
/// и без этой памяти старый перехваченный в сети пакет (номер 1, срок ещё не вышел) снова открыл бы ПК
/// бесплатно. Запись живёт, пока может быть жив любой пакет сессии: не меньше самого долгого офлайн-срока
/// от момента, когда номер приняли. Лежит на диске: перезапуск службы её не стирает.
/// </summary>
public sealed class OfflineLeaseWatermarks
{
    public const string StateFileName = "offline-lease-watermarks.json";

    /// <summary>Сессий за четыре часа на одном ПК единицы; потолок только от разрастания файла.</summary>
    private const int MaxEntries = 64;

    private readonly object syncRoot = new();
    private readonly string? stateFilePath;
    private readonly TimeProvider timeProvider;
    private List<Entry> entries = [];

    /// <summary>Без каталога память только в оперативной памяти: так её создают тесты.</summary>
    public OfflineLeaseWatermarks(TimeProvider? timeProvider = null)
    {
        this.timeProvider = timeProvider ?? TimeProvider.System;
    }

    public OfflineLeaseWatermarks(IOptions<AgentOptions> options, TimeProvider timeProvider)
        : this(options.Value.StateDirectory, timeProvider)
    {
    }

    public OfflineLeaseWatermarks(string stateDirectory, TimeProvider timeProvider)
    {
        this.timeProvider = timeProvider;
        stateFilePath = Path.Combine(stateDirectory, StateFileName);
        try
        {
            if (File.Exists(stateFilePath))
            {
                entries = JsonSerializer.Deserialize(File.ReadAllText(stateFilePath), AgentJson.Default.ListEntry) ?? [];
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException)
        {
            // Нечитаемый файл: помнить нечего. Повтор тогда остановит лишь номер текущей аренды.
            entries = [];
        }
    }

    /// <summary>Принимали ли для этой сессии аренду с таким или большим номером, и жива ли ещё эта память.</summary>
    public bool IsSuperseded(Guid sessionId, int sequence)
    {
        lock (syncRoot)
        {
            var now = timeProvider.GetUtcNow();
            return entries.Any(entry => entry.SessionId == sessionId && entry.UntilUtc > now && sequence <= entry.Sequence);
        }
    }

    /// <summary>Сессия уже закончена принятым «концом»: повтор конца ничего не меняет.</summary>
    public bool IsEnded(Guid sessionId)
    {
        lock (syncRoot)
        {
            var now = timeProvider.GetUtcNow();
            return entries.Any(entry => entry.SessionId == sessionId && entry.UntilUtc > now && entry.Ended);
        }
    }

    public void Remember(SessionLeaseDto lease)
    {
        lock (syncRoot)
        {
            var now = timeProvider.GetUtcNow();
            var until = now + OfflineLeaseSigning.MaxDuration;
            if (lease.ExpiresAtUtc > until)
            {
                until = lease.ExpiresAtUtc;
            }

            var ended = string.Equals(lease.State, OfflineLeaseSigning.EndedState, StringComparison.Ordinal);
            var previous = entries.FirstOrDefault(entry => entry.SessionId == lease.SessionId);
            var next = new Entry(
                lease.SessionId,
                Math.Max(lease.Sequence, previous?.Sequence ?? 0),
                previous is not null && previous.UntilUtc > until ? previous.UntilUtc : until,
                ended || previous?.Ended == true);

            entries = entries
                .Where(entry => entry.SessionId != lease.SessionId && entry.UntilUtc > now)
                .Append(next)
                .OrderByDescending(entry => entry.UntilUtc)
                .Take(MaxEntries)
                .ToList();
            if (stateFilePath is not null)
            {
                AtomicFile.WriteAllText(stateFilePath, JsonSerializer.Serialize(entries, AgentJson.Default.ListEntry));
            }
        }
    }

    public sealed record Entry(Guid SessionId, int Sequence, DateTimeOffset UntilUtc, bool Ended);
}
