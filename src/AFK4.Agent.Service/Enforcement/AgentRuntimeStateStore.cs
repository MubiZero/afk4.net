using System.Text.Json;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.Enforcement;

public sealed class AgentRuntimeStateStore : IAgentRuntimeStateStore
{
    public const string StateFileName = "runtime-state.json";

    private readonly object syncRoot = new();
    private readonly string stateFilePath;
    private readonly ILogger? logger;

    public AgentRuntimeStateStore(
        IOptions<AgentOptions> options,
        TimeProvider timeProvider,
        ILogger<AgentRuntimeStateStore> logger)
        : this(options.Value.StateDirectory, timeProvider, logger)
    {
    }

    public AgentRuntimeStateStore(string stateDirectory, TimeProvider timeProvider, ILogger? logger = null)
    {
        this.logger = logger;
        StateDirectory = stateDirectory;
        stateFilePath = Path.Combine(stateDirectory, StateFileName);
        Current = LoadOrDefault(timeProvider.GetUtcNow());
    }

    public string StateDirectory { get; }

    public AgentRuntimeState Current { get; private set; }

    public void Save(AgentRuntimeState state)
    {
        lock (syncRoot)
        {
            // Сначала память: запирание не должно срываться из-за полного или недоступного диска.
            Current = state;
            try
            {
                Directory.CreateDirectory(StateDirectory);
                WriteAtomically(state);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                logger?.LogError(exception, "Could not save the runtime state {State}; it lives in memory only.", state.State);
                // Старый файл врёт: после перезапуска по нему «играют». Без файла ПК стартует запертым.
                TryDelete(stateFilePath);
            }
        }
    }

    public void MarkLocked(DateTimeOffset observedAtUtc)
    {
        Save(AgentRuntimeState.Locked(observedAtUtc));
    }

    public void MarkActive(SessionLeaseDto lease, DateTimeOffset observedAtUtc)
    {
        // Продление аренды той же сессии — не новая сессия: начало остаётся прежним.
        var previous = Current;
        var startedAtUtc = previous.HasSession && previous.ActiveSessionId == lease.SessionId
            ? previous.SessionStartedAtUtc ?? observedAtUtc
            : observedAtUtc;
        Save(AgentRuntimeState.Active(lease, observedAtUtc, startedAtUtc));
    }

    private AgentRuntimeState LoadOrDefault(DateTimeOffset now)
    {
        if (!File.Exists(stateFilePath))
        {
            return AgentRuntimeState.Locked(now);
        }

        try
        {
            using var stream = File.OpenRead(stateFilePath);
            return JsonSerializer.Deserialize(stream, AgentJson.Default.AgentRuntimeState) ??
                AgentRuntimeState.Locked(now);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException)
        {
            TryDelete(stateFilePath);
            return AgentRuntimeState.Locked(now);
        }
    }

    private void WriteAtomically(AgentRuntimeState state) =>
        AtomicFile.Write(stateFilePath, stream => JsonSerializer.Serialize(stream, state, AgentJson.Default.AgentRuntimeState));

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
