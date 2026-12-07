using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Idempotency;

public sealed class EfPlatformIdempotencyStore(
    PlatformDbContext dbContext,
    TimeProvider timeProvider)
{
    public async Task<TryReadIdempotencyResult> TryReadAsync(
        string scope,
        string idempotencyKey,
        string requestHash,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var record = await dbContext.PlatformIdempotencyRecords
            .AsNoTracking()
            .Where(candidate => candidate.Scope == scope && candidate.IdempotencyKey == idempotencyKey)
            .SingleOrDefaultAsync(cancellationToken);

        if (record is null || record.ExpiresAtUtc <= now)
        {
            return new TryReadIdempotencyResult(null, RequestHashMismatch: false);
        }

        var stored = new StoredIdempotencyResult(record.ResponseStatusCode, record.ResponseBody, record.RequestHash);
        // Без учёта регистра: до общих правил платформа писала отпечаток hex заглавными, и повтор
        // такой записи в пределах срока хранения должен её узнавать.
        return new TryReadIdempotencyResult(stored, RequestHashMismatch: !string.Equals(record.RequestHash, requestHash, StringComparison.OrdinalIgnoreCase));
    }

    public async Task WriteAsync(
        string scope,
        string idempotencyKey,
        string requestHash,
        Guid platformAdminUserId,
        int statusCode,
        string responseBody,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        dbContext.PlatformIdempotencyRecords.Add(new PlatformIdempotencyRecordEntity
        {
            PlatformIdempotencyRecordId = Guid.NewGuid(),
            Scope = scope,
            IdempotencyKey = idempotencyKey,
            PlatformAdminUserId = platformAdminUserId,
            RequestHash = requestHash,
            ResponseStatusCode = statusCode,
            ResponseBody = responseBody,
            CreatedAtUtc = now,
            ExpiresAtUtc = now.Add(IdempotencyRules.Retention)
        });

        await dbContext.SaveChangesAsync(cancellationToken);
    }
}
