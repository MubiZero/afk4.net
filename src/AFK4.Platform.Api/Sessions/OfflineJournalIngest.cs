using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Notifications.Telegram;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// Приём журнала кассы, который Панель вела без интернета (docs/roadmap/offline-front-desk.md).
///
/// Не повтор онлайн-команд: те ставят «сейчас» вместо времени операции, кладут деньги в открытую сейчас
/// смену, пересчитывают цену и шлют ПК команды — а ПК всё это уже прожил по офлайн-аренде. Здесь
/// пишутся те же строки, что пишет посадка онлайн, но со временем, сменой и суммой из журнала, и без
/// команд ПК. Идущая сессия получит серверную аренду с обычным сердцебиением: номер у неё тот же.
/// </summary>
public sealed class OfflineJournalIngest(
    PlatformDbContext db,
    ISessionBillingService billing,
    OfflineCashRecords cash,
    IAuditRecordWriter audit,
    TimeProvider clock,
    ILogger<OfflineJournalIngest> logger,
    TelegramReports? telegramReports = null)
{
    public const int MaxRecordsPerUpload = 500;

    /// <summary>
    /// Сколько раз запись пробуют применить, если при сохранении она столкнулась с параллельной записью
    /// сервера (уникальный индекс места или номера чека). Повтор заново читает базу и видит победителя.
    /// </summary>
    private const int MaxApplyAttempts = 3;

    /// <summary>Дольше офлайн-аренда не бывает — дольше не бывает и одной офлайн-посадки или продления.</summary>
    private const int MaxMinutes = 240;


    /// <summary>Права, которые нужны записям кассы сверх посадки гостя: эндпоинт проверяет их заранее.</summary>
    public static readonly string[] CashPermissions =
    [
        OrganizationPermissionNames.CreatePosSale,
        OrganizationPermissionNames.PayPosSale,
        OrganizationPermissionNames.OpenShift,
        OrganizationPermissionNames.CloseShift,
        OrganizationPermissionNames.CloseOwnShift
    ];

    /// <param name="granted">Какие из <see cref="CashPermissions"/> есть у того, кто досылает журнал.</param>
    public async Task<OfflineJournalUploadResponse> IngestAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, IReadOnlyList<OfflineJournalRecordDto> records,
        IReadOnlySet<string> granted, CancellationToken cancellationToken)
    {
        var results = new List<OfflineJournalRecordResultDto>(records.Count);
        // Владельцу сообщаем только о новом исходе: повтор того же отказа — не новый отказ.
        var news = new List<OfflineJournalRecordResultDto>(records.Count);
        foreach (var record in records)
        {
            var (result, repeat) = await IngestOneAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken);
            results.Add(result);
            if (!repeat) news.Add(result);
        }

        await ReportToOwnerAsync(organizationId, branchId, records, news, cancellationToken);
        return new OfflineJournalUploadResponse(results);
    }

    /// <summary>Записи с деньгами, которые сервер не принял: что взято, когда и за что.</summary>
    public async Task<IReadOnlyList<OfflineRejectedRecordDto>> ListRejectedAsync(
        Guid organizationId, Guid branchId, CancellationToken cancellationToken)
    {
        var rows = await db.OfflineJournalRecords.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId
                && row.Status == OfflineJournalStatusNames.Rejected
                && (row.Kind == OfflineJournalKindNames.SessionStarted
                    || row.Kind == OfflineJournalKindNames.SessionExtended
                    || row.Kind == OfflineJournalKindNames.Sale))
            .OrderByDescending(row => row.OccurredAtUtc)
            .Take(MaxRecordsPerUpload)
            .ToListAsync(cancellationToken);
        var records = rows.Select(row => (Row: row, Record: Read(row))).ToList();
        var seats = await db.Seats.AsNoTracking()
            .Where(seat => seat.BranchId == branchId)
            .ToDictionaryAsync(seat => seat.SeatId, seat => seat.Name, cancellationToken);
        var productIds = records.SelectMany(item => item.Record.Lines ?? []).Select(line => line.ProductId).Distinct().ToList();
        var products = await db.PosProducts.AsNoTracking()
            .Where(product => product.BranchId == branchId && productIds.Contains(product.ProductId))
            .ToDictionaryAsync(product => product.ProductId, product => product.Name, cancellationToken);
        // Продление места не несёт: берём его у посадки той же сессии — отклонённой или уже принятой.
        var sessionIds = rows.Where(row => row.Kind == OfflineJournalKindNames.SessionExtended).Select(row => row.SessionId).Distinct().ToList();
        var seatsBySession = await db.Sessions.AsNoTracking()
            .Where(session => sessionIds.Contains(session.SessionId))
            .ToDictionaryAsync(session => session.SessionId, session => session.SeatId, cancellationToken);
        foreach (var item in records.Where(item => item.Record.Kind == OfflineJournalKindNames.SessionStarted && item.Record.SeatId is not null))
        {
            seatsBySession[item.Row.SessionId] = item.Record.SeatId!.Value;
        }

        string? Describe(OfflineJournalRecordDto record) => record.Kind == OfflineJournalKindNames.Sale
            ? string.Join(", ", (record.Lines ?? []).Select(line => $"{products.GetValueOrDefault(line.ProductId, "?")} × {line.Quantity}"))
            : (record.SeatId ?? (seatsBySession.TryGetValue(record.SessionId, out var seatId) ? seatId : null)) is { } id
                ? seats.GetValueOrDefault(id)
                : null;

        return records
            .Select(item => new OfflineRejectedRecordDto(
                item.Row.RecordId, item.Row.Kind, item.Row.OccurredAtUtc, item.Record.ChargeMinorUnits,
                string.IsNullOrWhiteSpace(item.Record.CurrencyCode) ? CurrencyCodes.Default : CurrencyCodes.Normalize(item.Record.CurrencyCode),
                item.Row.RejectionCode ?? OfflineJournalRejectionNames.Invalid, Describe(item.Record)))
            .ToList();
    }

    /// <summary>
    /// Провести отклонённую запись в открытую сейчас смену: деньги в ящике есть, а той смены уже нет. Записи
    /// сессии идут вместе и по порядку (посадка, продление, конец) и либо все, либо ни одной.
    /// </summary>
    /// <returns>null — такой записи в филиале нет.</returns>
    public async Task<OfflineJournalRecordResultDto?> CarryIntoOpenShiftAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, string recordId, IReadOnlySet<string> granted,
        CancellationToken cancellationToken)
    {
        if (!await db.OfflineJournalRecords.AnyAsync(
                row => row.OrganizationId == organizationId && row.BranchId == branchId && row.RecordId == recordId, cancellationToken))
        {
            return null;
        }

        var applied = new List<OfflineJournalRecordDto>();
        OfflineJournalRecordResultDto result;
        try
        {
            // Серийная транзакция: два нажатия «Провести» не берут деньги дважды.
            result = await SerializableTransaction.RunAsync(db, async () =>
            {
                applied.Clear();
                var target = await db.OfflineJournalRecords.SingleAsync(
                    row => row.BranchId == branchId && row.RecordId == recordId, cancellationToken);
                if (target.Status != OfflineJournalStatusNames.Rejected)
                {
                    return new OfflineJournalRecordResultDto(recordId, OfflineJournalStatusNames.Duplicate, null);
                }

                var shiftId = await db.Shifts
                    .Where(shift => shift.OrganizationId == organizationId && shift.BranchId == branchId && shift.State == ShiftStateNames.Open)
                    .Select(shift => (Guid?)shift.ShiftId)
                    .FirstOrDefaultAsync(cancellationToken);
                if (shiftId is null)
                {
                    return new OfflineJournalRecordResultDto(recordId, OfflineJournalStatusNames.Rejected, OfflineJournalRejectionNames.ShiftClosed);
                }

                var chain = target.SessionId == Guid.Empty
                    ? [target]
                    : await db.OfflineJournalRecords
                        .Where(row => row.BranchId == branchId && row.SessionId == target.SessionId && row.Status == OfflineJournalStatusNames.Rejected)
                        .OrderBy(row => row.OccurredAtUtc)
                        .ToListAsync(cancellationToken);
                foreach (var row in chain)
                {
                    var record = Read(row) with { ShiftId = shiftId.Value };
                    var rejection = await ApplyAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken);
                    if (rejection is not null)
                    {
                        throw new CarryRefusedException(rejection);
                    }

                    row.Status = OfflineJournalStatusNames.Applied;
                    row.RejectionCode = null;
                    await db.SaveChangesAsync(cancellationToken);
                    applied.Add(record);
                }

                return new OfflineJournalRecordResultDto(recordId, OfflineJournalStatusNames.Applied, null);
            }, null, () => new OfflineJournalRecordResultDto(recordId, OfflineJournalStatusNames.Rejected, OfflineJournalRejectionNames.Conflict), cancellationToken);
        }
        catch (CarryRefusedException refused)
        {
            return new OfflineJournalRecordResultDto(recordId, OfflineJournalStatusNames.Rejected, refused.Code);
        }

        if (result.Status == OfflineJournalStatusNames.Applied)
        {
            foreach (var record in applied)
            {
                await WriteAuditAsync(organizationId, branchId, staffUserId, record, rejection: null, cancellationToken);
            }
        }

        return result;
    }

    /// <summary>
    /// Убрать отклонённую запись из списка: её провели вручную или она не легла бы никогда. Строка остаётся в
    /// журнале под новым статусом, поэтому ни досылка той же записи, ни «Провести» её больше не проведут.
    /// </summary>
    /// <returns>null — такой записи в филиале нет; false — она уже проведена или убрана.</returns>
    public Task<DismissedRecord?> DismissAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, string recordId, string reason, CancellationToken cancellationToken) =>
        SerializableTransaction.RunAsync<DismissedRecord>(db, async () =>
        {
            var row = await db.OfflineJournalRecords.SingleOrDefaultAsync(
                candidate => candidate.OrganizationId == organizationId && candidate.BranchId == branchId && candidate.RecordId == recordId,
                cancellationToken);
            if (row is null)
            {
                return null!;
            }

            if (row.Status != OfflineJournalStatusNames.Rejected)
            {
                return new DismissedRecord(false);
            }

            var record = Read(row);
            row.Status = OfflineJournalStatusNames.Dismissed;
            // Без кода отказа: повтор досылки получит «уже принято», а не попробует применить заново.
            row.RejectionCode = null;
            await audit.WriteAsync(new AuditRecordWriteRequest(
                organizationId, branchId, staffUserId, AuditActionNames.DismissOfflineRecord, "OfflineJournalRecord", recordId,
                AuditOutcome.Succeeded, "PlatformApi",
                JsonSerializer.Serialize(new { offline = true, recordId, record.Kind, record.OccurredAtUtc, record.ChargeMinorUnits, reason }, JsonSerializerOptions.Web))
            {
                AmountMinorUnits = record.ChargeMinorUnits
            }, cancellationToken);
            await db.SaveChangesAsync(cancellationToken);
            return new DismissedRecord(true);
        }, null, () => new DismissedRecord(false), cancellationToken)!;

    public sealed record DismissedRecord(bool Dismissed);

    private sealed class CarryRefusedException(string code) : Exception
    {
        public string Code { get; } = code;
    }

    private static OfflineJournalRecordDto Read(OfflineJournalRecordEntity row) =>
        JsonSerializer.Deserialize<OfflineJournalRecordDto>(row.PayloadJson, JsonSerializerOptions.Web)!;

    /// <summary>Сбой отчёта не должен отнять у Панели ответ: записи уже приняты, а без ответа она отправила бы журнал заново.</summary>
    private async Task ReportToOwnerAsync(
        Guid organizationId, Guid branchId, IReadOnlyList<OfflineJournalRecordDto> records,
        IReadOnlyList<OfflineJournalRecordResultDto> results, CancellationToken cancellationToken)
    {
        if (telegramReports is null || OfflineJournalSummary.From(records, results) is not { } summary)
        {
            return;
        }

        try
        {
            await telegramReports.OfflineJournalSyncedAsync(organizationId, branchId, summary, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Offline journal report for branch {BranchId} was not queued.", branchId);
        }
    }

    /// <returns>Ответ Панели и признак повтора: этот исход уже был, сообщать о нём заново не надо.</returns>
    private async Task<(OfflineJournalRecordResultDto Result, bool Repeat)> IngestOneAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, IReadOnlySet<string> granted,
        CancellationToken cancellationToken)
    {
        // Без номера или вида запись не положить и в таблицу отказов: отказываем сразу, остальная пачка идёт дальше.
        if (string.IsNullOrWhiteSpace(record.Id) || record.Id.Length > 64 || string.IsNullOrWhiteSpace(record.Kind))
        {
            return (Outcome(record.Id ?? string.Empty, OfflineJournalRejectionNames.Invalid), false);
        }

        var seen = await SeenAsync(branchId, record.Id, cancellationToken);
        if (seen is not null)
        {
            // «Нет права» — не окончательный отказ: запись ждала в Панели того, у кого оно есть.
            if (seen.Value.Code != OfflineJournalRejectionNames.NotAllowed)
            {
                return (seen.Value.Repeat(record.Id), true);
            }

            var retried = await RetryRefusedAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken);
            return (retried, retried.Status != OfflineJournalStatusNames.Applied);
        }

        string? rejection;
        for (var attempt = 1; ; attempt++)
        {
            rejection = await ApplyAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken);
            AddJournalRow(organizationId, branchId, staffUserId, record, rejection);
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                break;
            }
            catch (DbUpdateException)
            {
                // Две отправки одного журнала встретились: запись приняла первая.
                db.ChangeTracker.Clear();
                if (await SeenAsync(branchId, record.Id, cancellationToken) is { } winner)
                {
                    return (winner.Repeat(record.Id), true);
                }

                // Иначе запись столкнулась с параллельной записью сервера (уникальный индекс места или номера
                // чека). Одна такая запись не должна вечно держать досылку всего хвоста журнала: пробуем
                // заново, на свежем чтении базы, а если не выходит, фиксируем отказом, но не падаем.
                if (attempt < MaxApplyAttempts)
                {
                    continue;
                }

                logger.LogWarning(
                    "Offline journal record {RecordId} of branch {BranchId} kept colliding with concurrent writes after {Attempts} attempts.",
                    record.Id, branchId, attempt);
                rejection = OfflineJournalRejectionNames.Conflict;
                AddJournalRow(organizationId, branchId, staffUserId, record, rejection);
                try
                {
                    await db.SaveChangesAsync(cancellationToken);
                }
                catch (DbUpdateException)
                {
                    db.ChangeTracker.Clear();
                    if (await SeenAsync(branchId, record.Id, cancellationToken) is { } first)
                    {
                        return (first.Repeat(record.Id), true);
                    }

                    throw;
                }

                break;
            }
        }

        await WriteAuditAsync(organizationId, branchId, staffUserId, record, rejection, cancellationToken);
        return (Outcome(record.Id, rejection), false);
    }

    private static OfflineJournalRecordResultDto Outcome(string recordId, string? rejection) =>
        new(recordId, rejection is null ? OfflineJournalStatusNames.Applied : OfflineJournalStatusNames.Rejected, rejection);

    private readonly record struct SeenRecord(string Status, string? Code)
    {
        /// <summary>Повтор отказа — тот же отказ, а не «дубль»: дубль Панель считает приёмом.</summary>
        public OfflineJournalRecordResultDto Repeat(string recordId) => Status == OfflineJournalStatusNames.Rejected
            ? new(recordId, OfflineJournalStatusNames.Rejected, Code)
            : new(recordId, OfflineJournalStatusNames.Duplicate, null);
    }

    private async Task<SeenRecord?> SeenAsync(Guid branchId, string recordId, CancellationToken cancellationToken)
    {
        var row = await db.OfflineJournalRecords.AsNoTracking()
            .Where(row => row.BranchId == branchId && row.RecordId == recordId)
            .Select(row => new { row.Status, row.RejectionCode })
            .SingleOrDefaultAsync(cancellationToken);
        return row is null ? null : new SeenRecord(row.Status, row.RejectionCode);
    }

    private async Task<OfflineJournalRecordResultDto> RetryRefusedAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, IReadOnlySet<string> granted,
        CancellationToken cancellationToken)
    {
        var retried = false;
        var result = await SerializableTransaction.RunAsync(db, async () =>
        {
            retried = false;
            var row = await db.OfflineJournalRecords.SingleAsync(
                candidate => candidate.BranchId == branchId && candidate.RecordId == record.Id, cancellationToken);
            if (row.RejectionCode != OfflineJournalRejectionNames.NotAllowed)
            {
                return new SeenRecord(row.Status, row.RejectionCode).Repeat(record.Id);
            }

            var rejection = await ApplyAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken);
            row.Status = Outcome(record.Id, rejection).Status;
            row.RejectionCode = rejection;
            row.UploadedByStaffUserId = staffUserId;
            await db.SaveChangesAsync(cancellationToken);
            retried = true;
            return Outcome(record.Id, rejection);
        }, null, () => Outcome(record.Id, OfflineJournalRejectionNames.NotAllowed), cancellationToken);

        // Тот же «нет права» уже записан в прошлый раз; любой другой исход — новый.
        if (retried && result.Code != OfflineJournalRejectionNames.NotAllowed)
        {
            await WriteAuditAsync(organizationId, branchId, staffUserId, record, result.Code, cancellationToken);
        }

        return result;
    }

    private void AddJournalRow(Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, string? rejection) =>
        db.OfflineJournalRecords.Add(new OfflineJournalRecordEntity
        {
            OfflineJournalRecordId = Guid.NewGuid(),
            OrganizationId = organizationId,
            BranchId = branchId,
            RecordId = record.Id,
            Kind = record.Kind,
            SessionId = record.SessionId,
            OccurredAtUtc = record.OccurredAtUtc,
            PayloadJson = JsonSerializer.Serialize(record, JsonSerializerOptions.Web),
            Status = rejection is null ? OfflineJournalStatusNames.Applied : OfflineJournalStatusNames.Rejected,
            RejectionCode = rejection,
            UploadedByStaffUserId = staffUserId,
            ReceivedAtUtc = clock.GetUtcNow()
        });

    /// <returns>null — применено; иначе код отказа. Изменения остаются в контексте до общего сохранения.</returns>
    private async Task<string?> ApplyAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, IReadOnlySet<string> granted,
        CancellationToken cancellationToken)
    {
        var isSessionRecord = record.Kind is OfflineJournalKindNames.SessionStarted or OfflineJournalKindNames.SessionExtended or OfflineJournalKindNames.SessionEnded;
        if (isSessionRecord && record.SessionId == Guid.Empty)
        {
            return OfflineJournalRejectionNames.Invalid;
        }

        return record.Kind switch
        {
            OfflineJournalKindNames.Sale => await cash.SaleAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken),
            OfflineJournalKindNames.ShiftClosed => await cash.CloseShiftAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken),
            OfflineJournalKindNames.ShiftOpened => await cash.OpenShiftAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken),
            OfflineJournalKindNames.SessionStarted => await StartAsync(organizationId, branchId, staffUserId, record, cancellationToken),
            OfflineJournalKindNames.SessionExtended => await ExtendAsync(organizationId, branchId, staffUserId, record, cancellationToken),
            OfflineJournalKindNames.SessionEnded => await EndAsync(organizationId, branchId, staffUserId, record, cancellationToken),
            _ => OfflineJournalRejectionNames.Invalid
        };
    }

    private async Task<string?> StartAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, CancellationToken cancellationToken)
    {
        if (record.Minutes is < 1 or > MaxMinutes
            || record.ChargeMinorUnits < 0
            || string.IsNullOrWhiteSpace(record.CurrencyCode)
            || string.IsNullOrWhiteSpace(record.TariffRuleVersionId)
            || record.SeatId is not { } seatId
            || record.DeviceId is not { } deviceId)
        {
            return OfflineJournalRejectionNames.Invalid;
        }

        if (!await db.Seats.AnyAsync(seat => seat.SeatId == seatId && seat.BranchId == branchId && seat.OrganizationId == organizationId, cancellationToken)
            || !await db.Devices.AnyAsync(device => device.DeviceId == deviceId && device.BranchId == branchId && device.OrganizationId == organizationId, cancellationToken)
            || await db.Sessions.AnyAsync(session => session.SessionId == record.SessionId, cancellationToken))
        {
            return OfflineJournalRejectionNames.UnknownTarget;
        }

        var shiftRefusal = await ShiftRefusalAsync(organizationId, branchId, record.ShiftId, record.CurrencyCode, cancellationToken);
        if (shiftRefusal is not null)
        {
            return shiftRefusal;
        }

        var now = clock.GetUtcNow();
        var session = new SessionEntity
        {
            SessionId = record.SessionId,
            OrganizationId = organizationId,
            BranchId = branchId,
            SeatId = seatId,
            DeviceId = deviceId,
            CreatedByStaffUserId = staffUserId,
            PlayerKind = "guest",
            TariffRuleVersionId = record.TariffRuleVersionId,
            BillingMode = BillingModeNames.PrepaidCash,
            Origin = SessionOriginNames.Offline,
            RequestedAtUtc = record.OccurredAtUtc,
            StartedAtUtc = record.OccurredAtUtc,
            EndsAtUtc = record.OccurredAtUtc.AddMinutes(record.Minutes),
            UpdatedAtUtc = now,
            Version = 1
        };
        await SettleByTimeAsync(session, cancellationToken);
        db.Sessions.Add(session);
        billing.AppendOfflineGuestCashCharge(session, staffUserId, record.ChargeMinorUnits, record.CurrencyCode, record.ShiftId, record.OccurredAtUtc);
        AddEvent(session, "session-started", staffUserId, record.OccurredAtUtc, record);
        return null;
    }

    private async Task<string?> ExtendAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, CancellationToken cancellationToken)
    {
        if (record.Minutes is < 1 or > MaxMinutes || record.ChargeMinorUnits < 0 || string.IsNullOrWhiteSpace(record.CurrencyCode))
        {
            return OfflineJournalRejectionNames.Invalid;
        }

        var session = await OfflineSessionAsync(organizationId, branchId, record.SessionId, cancellationToken);
        if (session is null)
        {
            return OfflineJournalRejectionNames.UnknownTarget;
        }

        var shiftRefusal = await ShiftRefusalAsync(organizationId, branchId, record.ShiftId, record.CurrencyCode, cancellationToken);
        if (shiftRefusal is not null)
        {
            return shiftRefusal;
        }

        // Кончилась ли сессия по времени (а не по кнопке «закончить»): тогда продление из журнала
        // её продолжает — продлили до того, как время вышло, просто сервер узнал об этом позже.
        var endedByTime = session.State == SessionStateNames.Ended && session.EndedAtUtc >= session.EndsAtUtc;
        session.EndsAtUtc = (session.EndsAtUtc ?? record.OccurredAtUtc).AddMinutes(record.Minutes);
        SessionDeadline.MovedLater(session, clock.GetUtcNow());
        if (endedByTime || session.State != SessionStateNames.Ended)
        {
            await SettleByTimeAsync(session, cancellationToken);
        }

        session.UpdatedAtUtc = clock.GetUtcNow();
        session.Version++;
        billing.AppendOfflineGuestCashCharge(session, staffUserId, record.ChargeMinorUnits, record.CurrencyCode, record.ShiftId, record.OccurredAtUtc);
        AddEvent(session, "session-extended", staffUserId, record.OccurredAtUtc, record);
        return null;
    }

    private async Task<string?> EndAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, CancellationToken cancellationToken)
    {
        var session = await OfflineSessionAsync(organizationId, branchId, record.SessionId, cancellationToken);
        if (session is null)
        {
            return OfflineJournalRejectionNames.UnknownTarget;
        }

        // Закончили раньше, чем вышло время: конец — по кнопке, а не по часам.
        if (session.State != SessionStateNames.Ended || session.EndedAtUtc > record.OccurredAtUtc)
        {
            session.State = SessionStateNames.Ended;
            session.EndedAtUtc = record.OccurredAtUtc;
            session.UpdatedAtUtc = clock.GetUtcNow();
            session.Version++;
            AddEvent(session, "session-ended", staffUserId, record.OccurredAtUtc, record);
        }

        return null;
    }

    /// <summary>
    /// Идёт ли офлайн-сессия сейчас, по времени: оплаченное ещё не вышло и за ПК не сел следующий гость
    /// (связь вернулась раньше, чем журнал). Иначе она окончена тогда, когда вышло время, — деньги за неё
    /// всё равно ложатся в кассу: их взяли.
    /// </summary>
    private async Task SettleByTimeAsync(SessionEntity session, CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow();
        var seatTaken = await db.Sessions.AnyAsync(
            other => other.SessionId != session.SessionId
                && (other.SeatId == session.SeatId || other.DeviceId == session.DeviceId)
                && SessionStateNames.Occupying.Contains(other.State),
            cancellationToken);
        var endsAt = session.EndsAtUtc!.Value;
        if (!seatTaken && endsAt > now)
        {
            session.State = SessionStateNames.Active;
            session.EndedAtUtc = null;
            return;
        }

        session.State = SessionStateNames.Ended;
        session.EndedAtUtc = endsAt < now ? endsAt : now;
    }

    private Task<SessionEntity?> OfflineSessionAsync(Guid organizationId, Guid branchId, Guid sessionId, CancellationToken cancellationToken) =>
        db.Sessions.SingleOrDefaultAsync(
            session => session.SessionId == sessionId
                && session.OrganizationId == organizationId
                && session.BranchId == branchId
                && session.Origin == SessionOriginNames.Offline,
            cancellationToken);

    private async Task<string?> ShiftRefusalAsync(
        Guid organizationId, Guid branchId, Guid shiftId, string? currencyCode, CancellationToken cancellationToken)
    {
        var shift = await db.Shifts.AsNoTracking()
            .Where(row => row.ShiftId == shiftId && row.BranchId == branchId && row.OrganizationId == organizationId)
            .Select(row => new { row.State, row.CurrencyCode })
            .SingleOrDefaultAsync(cancellationToken);
        if (shift is null)
        {
            return OfflineJournalRejectionNames.UnknownTarget;
        }

        if (shift.State != ShiftStateNames.Open)
        {
            return OfflineJournalRejectionNames.ShiftClosed;
        }

        // Деньги в валюте, которой нет в кассе смены, лягут в неё как есть: продажа это уже проверяет, сессия тоже.
        return string.Equals(shift.CurrencyCode, CurrencyCodes.Normalize(currencyCode!), StringComparison.OrdinalIgnoreCase)
            ? null
            : OfflineJournalRejectionNames.Invalid;
    }

    private void AddEvent(SessionEntity session, string type, Guid staffUserId, DateTimeOffset at, OfflineJournalRecordDto record) =>
        db.SessionEvents.Add(new SessionEventEntity
        {
            SessionEventId = Guid.NewGuid(),
            SessionId = session.SessionId,
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            EventType = type,
            ActorStaffUserId = staffUserId,
            DeviceId = session.DeviceId,
            CreatedAtUtc = at,
            DetailsJson = JsonSerializer.Serialize(new { offline = true, recordId = record.Id, record.Minutes, record.ChargeMinorUnits }, JsonSerializerOptions.Web)
        });

    /// <summary>Отказ тоже пишется: деньги взяты, и в аудите должно быть видно, что они не легли в кассу.</summary>
    private Task WriteAuditAsync(Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, string? rejection, CancellationToken cancellationToken) =>
        audit.WriteAsync(new AuditRecordWriteRequest(
            organizationId,
            branchId,
            staffUserId,
            record.Kind switch
            {
                OfflineJournalKindNames.SessionStarted => AuditActionNames.StartSession,
                OfflineJournalKindNames.SessionExtended => AuditActionNames.ExtendSession,
                OfflineJournalKindNames.Sale => AuditActionNames.PayPosSale,
                OfflineJournalKindNames.ShiftClosed => AuditActionNames.CloseShift,
                OfflineJournalKindNames.ShiftOpened => AuditActionNames.OpenShift,
                _ => AuditActionNames.EndSession
            },
            record.Kind switch
            {
                OfflineJournalKindNames.Sale => "PosSale",
                OfflineJournalKindNames.ShiftClosed or OfflineJournalKindNames.ShiftOpened => "Shift",
                _ => "Session"
            },
            record.Kind is OfflineJournalKindNames.ShiftClosed or OfflineJournalKindNames.ShiftOpened
                ? record.ShiftId.ToString("D")
                : record.SessionId.ToString("D"),
            rejection is null ? AuditOutcome.Succeeded : AuditOutcome.Failed,
            "PlatformApi",
            JsonSerializer.Serialize(new { offline = true, recordId = record.Id, record.OccurredAtUtc, record.Minutes, record.ChargeMinorUnits, record.CashMinorUnits, rejection }, JsonSerializerOptions.Web)),
            cancellationToken);
}
