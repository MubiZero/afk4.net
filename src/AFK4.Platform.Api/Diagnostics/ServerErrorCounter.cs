using System.Collections.Concurrent;

namespace AFK4.Platform.Api.Diagnostics;

/// <summary>
/// Сколько раз сервер ответил ошибкой за последнее время. Живёт в памяти: после перезапуска счёт начинается
/// заново, а всплеск, который не прекратился, тут же наберётся снова.
/// </summary>
public sealed class ServerErrorCounter(TimeProvider timeProvider)
{
    /// <summary>Больше помнить незачем: порог оповещения на порядки меньше, а память не должна расти от сбоя.</summary>
    private const int Capacity = 1000;

    private readonly ConcurrentQueue<DateTimeOffset> errors = new();

    public void Add()
    {
        errors.Enqueue(timeProvider.GetUtcNow());
        while (errors.Count > Capacity && errors.TryDequeue(out _))
        {
        }
    }

    public int CountSince(DateTimeOffset since)
    {
        while (errors.TryPeek(out var oldest) && oldest < since && errors.TryDequeue(out _))
        {
        }

        return errors.Count;
    }
}
