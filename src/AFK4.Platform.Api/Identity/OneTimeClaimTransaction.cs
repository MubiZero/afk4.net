using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Обёртка для «погасить одноразовый секрет и сделать то, ради чего он предъявлен»: если дело
/// не вышло, погашение откатывается вместе с ним и человек может повторить тем же кодом. Сам
/// выигрыш в гонке решает условный UPDATE гашения, а не уровень изоляции.
/// </summary>
internal static class OneTimeClaimTransaction
{
    public static async Task<T> RunAsync<T>(
        PlatformDbContext db,
        Func<Task<T>> action,
        CancellationToken cancellationToken)
    {
        if (!db.Database.IsRelational())
        {
            // InMemory транзакций не знает; настоящую гонку проверяет Postgres-тест.
            return await action();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var result = await action();
        await transaction.CommitAsync(cancellationToken);
        return result;
    }
}
