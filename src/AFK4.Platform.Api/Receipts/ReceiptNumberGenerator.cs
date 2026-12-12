using System.Globalization;
using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace AFK4.Platform.Api.Receipts;

public sealed class ReceiptNumberGenerator(PlatformDbContext dbContext) : IReceiptNumberGenerator
{
    public async Task<string> GenerateAsync(
        Guid organizationId,
        Guid branchId,
        string receiptType,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var normalizedReceiptType = receiptType.Trim().ToLowerInvariant();
        var receiptPrefix = normalizedReceiptType == "refund" ? "REF" : "POS";
        var dailyPrefix = $"{receiptPrefix}-{now.UtcDateTime:yyyyMMdd}-";

        // Номер — «максимум плюс один», и два закрытия, считающие одновременно, получали один и тот же
        // номер: второе падало на уникальном индексе ошибкой сервера. Замок на сутки и тип чека держится
        // до конца транзакции вызывающего: следующий читает максимум уже после коммита предыдущего.
        // Вне транзакции замок отпустился бы сразу, и защиты не было бы — как до него. В Serializable замок не нужен и вреден: там соперников разводит сама изоляция.
        // В Serializable замок не нужен и вреден: там соперников разводит сама изоляция (проигравший
        // получает 40001 и повторяет), а замок заставил бы второго ждать коммита первого раньше, чем он
        // дойдёт до записи.
        if (dbContext.Database.IsNpgsql() &&
            dbContext.Database.CurrentTransaction?.GetDbTransaction().IsolationLevel is { } isolation &&
            isolation != System.Data.IsolationLevel.Serializable)
        {
            var lockKey = $"receipt-number:{organizationId:N}:{branchId:N}:{dailyPrefix}";
            await dbContext.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))",
                cancellationToken);
        }

        var existingNumbers = await dbContext.Receipts
            .AsNoTracking()
            .Where(receipt =>
                receipt.OrganizationId == organizationId &&
                receipt.BranchId == branchId &&
                receipt.ReceiptNumber.StartsWith(dailyPrefix))
            .Select(receipt => receipt.ReceiptNumber)
            .ToListAsync(cancellationToken);

        var maxSequence = 0;
        foreach (var receiptNumber in existingNumbers)
        {
            if (receiptNumber.Length <= dailyPrefix.Length)
            {
                continue;
            }

            var suffix = receiptNumber[dailyPrefix.Length..];
            if (int.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out var sequence) &&
                sequence > maxSequence)
            {
                maxSequence = sequence;
            }
        }

        return $"{dailyPrefix}{maxSequence + 1:0000}";
    }
}
