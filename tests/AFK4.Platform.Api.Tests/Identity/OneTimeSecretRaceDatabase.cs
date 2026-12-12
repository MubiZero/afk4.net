using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Tests.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Своя схема на настоящем Postgres и два независимых контекста для гонки двух запросов с одним
/// одноразовым секретом. Затвор держит оба запроса перед первой записью, чтобы оба успели прочесть
/// секрет живым: без него гонка зависела бы от удачи. Затвор терпеливый: честный код, где проигравший
/// до записи не доходит, ждёт недолго и идёт дальше.
/// </summary>
internal sealed class OneTimeSecretRaceDatabase : IAsyncDisposable
{
    private readonly NpgsqlConnection root;
    private readonly string schema;
    private readonly OverlapGate gate = new();

    private OneTimeSecretRaceDatabase(NpgsqlConnection root, string schema, DbContextOptions<PlatformDbContext> options)
    {
        this.root = root;
        this.schema = schema;
        Options = options;
    }

    public DbContextOptions<PlatformDbContext> Options { get; }

    public static async Task<OneTimeSecretRaceDatabase> CreateAsync()
    {
        var connectionString = Environment.GetEnvironmentVariable(PlatformAdminPostgresFactAttribute.EnvironmentVariable)!;
        var schema = $"one_time_race_{Guid.NewGuid():N}";
        var root = new NpgsqlConnection(connectionString);
        await root.OpenAsync();
        await using (var create = root.CreateCommand())
        {
            create.CommandText = $"CREATE SCHEMA \"{schema}\"";
            await create.ExecuteNonQueryAsync();
        }

        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseNpgsql(new NpgsqlConnectionStringBuilder(connectionString) { SearchPath = schema, MaxPoolSize = 20 }.ConnectionString)
            .Options;
        await using (var migrationDb = new PlatformDbContext(options))
        {
            await migrationDb.Database.MigrateAsync();
        }

        return new OneTimeSecretRaceDatabase(root, schema, options);
    }

    public PlatformDbContext NewDb() => new(
        new DbContextOptionsBuilder<PlatformDbContext>(Options).AddInterceptors(gate).Options);

    /// <summary>Два запроса одновременно, каждый на своём контексте; результаты по порядку запуска.</summary>
    public async Task<T[]> RaceAsync<T>(Func<PlatformDbContext, Task<T>> action)
    {
        gate.Arm();
        await using var first = NewDb();
        await using var second = NewDb();
        return await Task.WhenAll(action(first), action(second)).WaitAsync(TimeSpan.FromSeconds(60));
    }

    public async ValueTask DisposeAsync()
    {
        await using var drop = root.CreateCommand();
        drop.CommandText = $"DROP SCHEMA IF EXISTS \"{schema}\" CASCADE";
        await drop.ExecuteNonQueryAsync();
        await root.DisposeAsync();
    }

    private sealed class OverlapGate : SaveChangesInterceptor
    {
        private TaskCompletionSource? bothReached;
        private int reached;
        private int armed;

        public void Arm()
        {
            bothReached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            Volatile.Write(ref reached, 0);
            Volatile.Write(ref armed, 1);
        }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (Volatile.Read(ref armed) == 0)
            {
                return result;
            }

            if (Interlocked.Increment(ref reached) == 2)
            {
                Volatile.Write(ref armed, 0);
                bothReached!.TrySetResult();
            }

            try
            {
                await bothReached!.Task.WaitAsync(TimeSpan.FromSeconds(2), cancellationToken);
            }
            catch (TimeoutException)
            {
                // Второй запрос до записи не дошёл: его уже отшили раньше, и ждать нечего.
            }

            return result;
        }
    }
}
