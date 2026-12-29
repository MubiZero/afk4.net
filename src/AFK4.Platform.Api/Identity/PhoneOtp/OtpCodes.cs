using System.Linq.Expressions;
using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity.PhoneOtp;

/// <summary>То, что нужно, чтобы сверить введённый код: хеш, срок и счётчик промахов.</summary>
public interface IOtpAttempts
{
    string CodeHash { get; set; }

    DateTimeOffset ExpiresAtUtc { get; set; }

    int AttemptCount { get; set; }
}

/// <summary>Одноразовый код в любой из таблиц: у каждой свой владелец, а правила одни.</summary>
public interface IOtpRecord : IOtpAttempts
{
    DateTimeOffset CreatedAtUtc { get; set; }

    DateTimeOffset? ConsumedAtUtc { get; set; }
}

/// <param name="RetryAfterSeconds">Сколько ждать до нового кода; только при <see cref="PhoneOtpIssueStatus.CooldownActive"/>.</param>
public sealed record OtpIssue<TOtp>(PhoneOtpIssueStatus Status, string? Code, TOtp? Record, int RetryAfterSeconds)
    where TOtp : class;

/// <param name="Record">Найденный непогашенный код; null, если его нет. Гасит код тот, кто вызвал проверку.</param>
public sealed record OtpVerification<TOtp>(PhoneOtpCheckResult Result, TOtp? Record)
    where TOtp : class;

/// <summary>
/// Единственное место, где живут правила одноразовых кодов: пауза между отправками, часовой потолок,
/// срок жизни, потолок попыток и сверка по хешу. Телефонный вход, подтверждение номера, сброс пароля
/// по SMS и по почте различаются только таблицей и владельцем кода (<c>owner</c>), поэтому и пороги
/// у них из одних <see cref="PhoneOtpOptions"/>: второй набор разъехался бы с первым.
/// </summary>
public sealed class OtpCodes(
    PlatformDbContext db,
    Sha256PhoneOtpHasher hasher,
    IPhoneOtpGenerator generator,
    TimeProvider timeProvider,
    PhoneOtpOptions options)
{
    /// <param name="owner">Чьи коды считать: владелец и назначение; чужие коды в паузу и потолок не входят.</param>
    /// <param name="ownerKey">Тот же владелец строкой: по нему параллельные отправки встают в очередь.</param>
    /// <param name="lifetime">Срок жизни этого кода; у письма он длиннее, чем у SMS.</param>
    /// <param name="create">Новая запись с владельцем; хеш, сроки и счётчик проставит сам сервис.</param>
    public async Task<OtpIssue<TOtp>> IssueAsync<TOtp>(
        DbSet<TOtp> otps,
        Expression<Func<TOtp, bool>> owner,
        string ownerKey,
        TimeSpan lifetime,
        Func<TOtp> create,
        CancellationToken cancellationToken)
        where TOtp : class, IOtpRecord
    {
        // «Посмотреть прошлые отправки и добавить свою» под залпом видели все разом, и пауза с
        // часовым потолком пропускали по SMS на каждый запрос. Замок на владельца до конца транзакции.
        await using var transaction = db.Database.IsRelational() && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(cancellationToken)
            : null;
        if (db.Database.IsRelational())
        {
            var lockKey = $"otp:{typeof(TOtp).Name}:{ownerKey}";
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))", cancellationToken);
        }

        var now = timeProvider.GetUtcNow();

        var recent = await otps
            .Where(owner)
            .OrderByDescending(otp => otp.CreatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        if (recent is not null)
        {
            var sinceLast = now - recent.CreatedAtUtc;
            if (sinceLast < options.ResendCooldown)
            {
                var wait = (int)Math.Ceiling((options.ResendCooldown - sinceLast).TotalSeconds);
                return new OtpIssue<TOtp>(PhoneOtpIssueStatus.CooldownActive, null, null, wait);
            }
        }

        var sinceHourAgo = now - TimeSpan.FromHours(1);
        var sendsLastHour = await otps
            .Where(owner)
            .CountAsync(otp => otp.CreatedAtUtc > sinceHourAgo, cancellationToken);
        if (sendsLastHour >= options.MaxSendsPerHour)
        {
            return new OtpIssue<TOtp>(PhoneOtpIssueStatus.RateLimited, null, null, 0);
        }

        var code = generator.Generate();
        var record = create();
        record.CodeHash = hasher.Hash(code);
        record.CreatedAtUtc = now;
        record.ExpiresAtUtc = now + lifetime;
        record.AttemptCount = 0;
        otps.Add(record);
        await db.SaveChangesAsync(cancellationToken);
        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return new OtpIssue<TOtp>(PhoneOtpIssueStatus.Issued, code, record, 0);
    }

    /// <summary>Находит последний непогашенный код владельца и сверяет с ним введённый. Сам код не гасит.</summary>
    public async Task<OtpVerification<TOtp>> VerifyAsync<TOtp>(
        DbSet<TOtp> otps,
        Expression<Func<TOtp, bool>> owner,
        string code,
        CancellationToken cancellationToken)
        where TOtp : class, IOtpRecord
    {
        var otp = await otps
            .Where(owner)
            .Where(candidate => candidate.ConsumedAtUtc == null)
            .OrderByDescending(candidate => candidate.CreatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        if (otp is null)
        {
            return new OtpVerification<TOtp>(new PhoneOtpCheckResult(PhoneOtpCheckStatus.NoActiveCode, 0), null);
        }

        return new OtpVerification<TOtp>(await CheckAsync(otp, code, cancellationToken), otp);
    }

    /// <summary>
    /// Гасит найденный и сверенный код. Проверка и запись раздельно пускали бы два параллельных
    /// запроса с одним верным кодом оба: гасит один условный UPDATE по ConsumedAtUtc IS NULL, и
    /// только тот, кто получил одну изменённую строку, дальше действует. Второй получает отказ.
    /// </summary>
    public async Task<bool> TryConsumeAsync<TOtp>(TOtp record, CancellationToken cancellationToken)
        where TOtp : class, IOtpRecord
    {
        var now = timeProvider.GetUtcNow();
        if (!db.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            if (record.ConsumedAtUtc is not null)
            {
                return false;
            }

            record.ConsumedAtUtc = now;
            return true;
        }

        var entry = db.Entry(record);
        var keyName = entry.Metadata.FindPrimaryKey()!.Properties.Single().Name;
        var keyValue = (Guid)entry.Property(keyName).CurrentValue!;
        var affected = await db.Set<TOtp>()
            .Where(candidate => EF.Property<Guid>(candidate, keyName) == keyValue && candidate.ConsumedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.ConsumedAtUtc, now), cancellationToken);
        if (affected != 1)
        {
            return false;
        }

        // Записано уже условным UPDATE: следующий SaveChanges не должен писать то же поле заново.
        var consumed = entry.Property(nameof(IOtpRecord.ConsumedAtUtc));
        consumed.CurrentValue = now;
        consumed.OriginalValue = now;
        consumed.IsModified = false;
        return true;
    }

    /// <summary>
    /// Срок, потолок попыток, сверка. Попытка засчитывается в базе до сверки, иначе параллельные
    /// запросы сверили бы сколько угодно кодов; верный код свою попытку возвращает.
    /// </summary>
    public async Task<PhoneOtpCheckResult> CheckAsync(
        IOtpAttempts otp, string code, CancellationToken cancellationToken)
    {
        if (otp.ExpiresAtUtc <= timeProvider.GetUtcNow())
        {
            return new PhoneOtpCheckResult(PhoneOtpCheckStatus.Expired, 0);
        }

        var counted = await AttemptCounter.ChangeAsync(db, otp, row =>
        {
            if (row.AttemptCount >= options.MaxAttempts)
            {
                return false;
            }

            row.AttemptCount++;
            return true;
        }, cancellationToken);
        if (!counted)
        {
            return new PhoneOtpCheckResult(PhoneOtpCheckStatus.TooManyAttempts, 0);
        }

        if (hasher.Hash(PhoneOtpCode.KeepDigits(code)) != otp.CodeHash)
        {
            return new PhoneOtpCheckResult(
                PhoneOtpCheckStatus.InvalidCode, Math.Max(0, options.MaxAttempts - otp.AttemptCount));
        }

        await AttemptCounter.ChangeAsync(db, otp, row =>
        {
            row.AttemptCount--;
            return true;
        }, cancellationToken);
        return new PhoneOtpCheckResult(PhoneOtpCheckStatus.Confirmed, options.MaxAttempts);
    }
}
