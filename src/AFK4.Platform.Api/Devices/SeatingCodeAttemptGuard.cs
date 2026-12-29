using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Devices;

/// <summary>
/// Предел неверных кодов посадки — на игрока и на весь клуб (спека оболочки, §5.4).
///
/// Раньше перебор упирался только в общий предел запросов игрока — 60 в минуту. Живых кодов у
/// клуба столько, сколько свободных ПК, из миллиона вариантов: перебор безнадёжен, пока его
/// считают. Предел на клуб держит того, кто перебирает с нескольких аккаунтов.
/// </summary>
public sealed class SeatingCodeAttemptGuard(PlatformDbContext dbContext, TimeProvider timeProvider)
{
    public const int MaxPlayerFailures = 10;

    public const int MaxOrganizationFailures = 100;

    public static readonly TimeSpan Window = TimeSpan.FromMinutes(15);

    /// <summary>
    /// Засчитывает ввод кода ДО его поиска. null — ищите; иначе до этого времени ввод закрыт этому
    /// игроку в этом клубе. Верный код свою попытку возвращает через <see cref="ReturnAsync"/>.
    /// </summary>
    public async Task<DateTimeOffset?> TryBeginAsync(
        Guid playerScopeId, Guid organizationId, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var blockedUntil = await CountAsync(
            SeatingCodeAttemptScopes.Player, playerScopeId, MaxPlayerFailures, now, cancellationToken);
        if (blockedUntil is not null)
        {
            return blockedUntil;
        }

        blockedUntil = await CountAsync(
            SeatingCodeAttemptScopes.Organization, organizationId, MaxOrganizationFailures, now, cancellationToken);
        if (blockedUntil is not null)
        {
            await ReturnAsync(SeatingCodeAttemptScopes.Player, playerScopeId, cancellationToken);
        }

        return blockedUntil;
    }

    /// <summary>Код оказался верным: засчитанная попытка не была промахом.</summary>
    public async Task ReturnAsync(Guid playerScopeId, Guid organizationId, CancellationToken cancellationToken)
    {
        await ReturnAsync(SeatingCodeAttemptScopes.Player, playerScopeId, cancellationToken);
        await ReturnAsync(SeatingCodeAttemptScopes.Organization, organizationId, cancellationToken);
    }

    private async Task ReturnAsync(string scope, Guid scopeId, CancellationToken cancellationToken)
    {
        var counter = await FindAsync(scope, scopeId, cancellationToken);
        if (counter is not null)
        {
            await AttemptCounter.ChangeAsync(dbContext, counter, row =>
            {
                row.FailedCount = Math.Max(0, row.FailedCount - 1);
                return true;
            }, cancellationToken);
        }
    }

    /// <returns>Конец окна, если предел выбран; null, если попытка засчитана.</returns>
    private async Task<DateTimeOffset?> CountAsync(
        string scope, Guid scopeId, int limit, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var counter = await FindAsync(scope, scopeId, cancellationToken);
        if (counter is null)
        {
            counter = new SeatingCodeAttemptCounterEntity
            {
                Scope = scope,
                ScopeId = scopeId,
                WindowStartedAtUtc = now
            };
            dbContext.SeatingCodeAttemptCounters.Add(counter);
            try
            {
                await dbContext.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                // Строку разом завёл соседний запрос — считаем в ней.
                dbContext.Entry(counter).State = EntityState.Detached;
                counter = await FindAsync(scope, scopeId, cancellationToken);
                if (counter is null)
                {
                    throw;
                }
            }
        }

        var counted = await AttemptCounter.ChangeAsync(dbContext, counter, row =>
        {
            if (row.FailedCount == 0 || now - row.WindowStartedAtUtc >= Window)
            {
                row.FailedCount = 0;
                row.WindowStartedAtUtc = now;
            }

            if (row.FailedCount >= limit)
            {
                return false;
            }

            row.FailedCount++;
            return true;
        }, cancellationToken);
        return counted ? null : counter.WindowStartedAtUtc.Add(Window);
    }

    private Task<SeatingCodeAttemptCounterEntity?> FindAsync(string scope, Guid scopeId, CancellationToken cancellationToken) =>
        dbContext.SeatingCodeAttemptCounters
            .SingleOrDefaultAsync(candidate => candidate.Scope == scope && candidate.ScopeId == scopeId, cancellationToken);
}
