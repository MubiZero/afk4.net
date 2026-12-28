using AFK4.Shared.Contracts.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Data;

/// <summary>
/// Любой счётчик попыток (код из SMS, пароль, ПИН, код посадки) меняется только здесь. «Прочитать,
/// прибавить, сохранить» пускало залп параллельных запросов мимо предела: все видели один и тот же
/// счёт. Здесь строка запирается, перечитывается и меняется по очереди, а попытка засчитывается ДО
/// сверки значения: без засчитанной попытки сверять нечего.
/// </summary>
internal static class AttemptCounter
{
    /// <param name="change">Правило над свежей строкой: false — отказ, строка не пишется.</param>
    public static async Task<bool> ChangeAsync<T>(
        PlatformDbContext db, T row, Func<T, bool> change, CancellationToken cancellationToken)
        where T : class
    {
        var entry = db.Entry(row);

        // InMemory ни блокировок, ни транзакций не знает; гонку проверяет Postgres-тест.
        var relational = db.Database.IsRelational();
        await using var transaction = relational && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(cancellationToken)
            : null;
        if (relational)
        {
            var key = entry.Metadata.FindPrimaryKey()!.Properties;
            var where = string.Join(" AND ", key.Select((property, index) => $"\"{property.GetColumnName()}\" = {{{index}}}"));
            var sql = $"SELECT 1 FROM \"{entry.Metadata.GetTableName()}\" WHERE {where} FOR UPDATE";
            await db.Database.ExecuteSqlRawAsync(
                sql, key.Select(property => entry.Property(property.Name).CurrentValue!), cancellationToken);
        }

        await entry.ReloadAsync(cancellationToken);
        var changed = entry.State != EntityState.Detached && change(row);
        if (changed)
        {
            await db.SaveChangesAsync(cancellationToken);
        }

        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return changed;
    }

    /// <summary>
    /// Правило входа по паролю и ПИНу: пока заперто, отказ; иначе попытка засчитана, а последняя из
    /// дозволенных сразу запирает. Верное значение счёт и замок снимает.
    /// </summary>
    public static (int Failed, DateTimeOffset? LockedUntilUtc)? Lockout(
        int failed, DateTimeOffset? lockedUntilUtc, DateTimeOffset now) =>
        lockedUntilUtc > now
            ? null
            : (failed + 1, failed + 1 >= CredentialLockoutLimits.MaxFailedAttempts
                ? now.Add(CredentialLockoutLimits.LockoutDuration)
                : lockedUntilUtc);
}
