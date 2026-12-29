using System.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Data;

/// <summary>
/// Один образец для денежных команд: прочитать, проверить и записать в одной транзакции
/// <see cref="IsolationLevel.Serializable"/>, а проигравшую гонку повторить с нуля.
///
/// Баланс, состояние и «можно ли» читаются внутри <paramref name="action"/>, а не до него: иначе два
/// параллельных запроса видят один и тот же остаток, оба проходят проверку и оба списывают. Postgres
/// отменяет одного из них (40001), и повтор читает уже новое состояние. Повтор безопасен только
/// потому, что <paramref name="action"/> целиком собирает свои записи заново: ничего, созданного до
/// транзакции, в неё не попадает.
/// </summary>
internal static class SerializableTransaction
{
    // Serializable отменяет и команды по разным ПК (общие страницы индексов, одна смена): восемь одновременных
    // расчётов не укладывались в три-четыре попытки и отвечали отказом. С растущей паузой десять — это одна-две
    // секунды ожидания в худшем случае.
    public const int MaxAttempts = 10;

    private const string ReceiptNumberIndex = "IX_receipts_OrganizationId_BranchId_ReceiptNumber";

    /// <param name="recoverStoredResultAsync">
    /// Результат, который уже записал победитель гонки (ответ по ключу идемпотентности). Его же
    /// спрашивают перед каждым повтором: проигравший не должен заново проверять остаток, который
    /// победитель уже списал, и отвечать «не хватает денег» на запрос, который по сути уже выполнен.
    /// </param>
    /// <param name="whenExhausted">Что ответить, когда повторы кончились: клиент повторит сам.</param>
    public static async Task<T> RunAsync<T>(
        PlatformDbContext dbContext,
        Func<Task<T>> action,
        Func<Task<T?>>? recoverStoredResultAsync,
        Func<T> whenExhausted,
        CancellationToken cancellationToken)
        where T : class
    {
        // In-memory провайдер транзакций не знает; тесты на нём проверяют логику, а не изоляцию.
        if (!dbContext.Database.IsRelational())
        {
            try
            {
                return await action();
            }
            catch (DbUpdateException) when (recoverStoredResultAsync is not null)
            {
                dbContext.ChangeTracker.Clear();
                var recovered = await recoverStoredResultAsync();
                if (recovered is not null)
                {
                    return recovered;
                }

                throw;
            }
        }

        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            if (attempt > 1)
            {
                await RelationalFailureClassifier.BackoffBeforeRetryAsync(attempt - 1, cancellationToken);
                if (recoverStoredResultAsync is not null)
                {
                    var stored = await recoverStoredResultAsync();
                    if (stored is not null)
                    {
                        return stored;
                    }
                }
            }

            await using var transaction = await dbContext.Database.BeginTransactionAsync(
                IsolationLevel.Serializable, cancellationToken);
            try
            {
                var result = await action();
                await transaction.CommitAsync(cancellationToken);
                return result;
            }
            catch (Exception exception) when (
                RelationalFailureClassifier.IsSerializationFailure(exception) ||
                RelationalFailureClassifier.IsUniqueViolation(exception, ReceiptNumberIndex))
            {
                // Номер чека считается как «максимум плюс один»: параллельная команда могла занять тот же.
                // Это та же гонка, что и конфликт сериализации, и повтор считает номер заново.
                await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
                dbContext.ChangeTracker.Clear();
            }
            catch (DbUpdateException) when (recoverStoredResultAsync is not null)
            {
                await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
                dbContext.ChangeTracker.Clear();
                var recovered = await recoverStoredResultAsync();
                if (recovered is not null)
                {
                    return recovered;
                }

                throw;
            }
            catch
            {
                await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
                dbContext.ChangeTracker.Clear();
                throw;
            }
        }

        return whenExhausted();
    }
}
