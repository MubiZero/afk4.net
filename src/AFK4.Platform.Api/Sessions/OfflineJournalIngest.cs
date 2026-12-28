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
        foreach (var record in records)
        {
            results.Add(await IngestOneAsync(organizationId, branchId, staffUserId, record, granted, cancellationToken));
        }

        await ReportToOwnerAsync(organizationId, branchId, records, results, cancellationToken);
        return new OfflineJournalUploadResponse(results);
    }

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

    private async Task<OfflineJournalRecordResultDto> IngestOneAsync(
        Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, IReadOnlySet<string> granted,
        CancellationToken cancellationToken)
    {
        // Без номера или вида запись не положить и в таблицу отказов: отказываем сразу, остальная пачка идёт дальше.
        if (string.IsNullOrWhiteSpace(record.Id) || record.Id.Length > 64 || string.IsNullOrWhiteSpace(record.Kind))
        {
            return new OfflineJournalRecordResultDto(record.Id ?? string.Empty, OfflineJournalStatusNames.Rejected, OfflineJournalRejectionNames.Invalid);
        }

        var seen = await db.OfflineJournalRecords.AsNoTracking()
            .Where(row => row.BranchId == branchId && row.RecordId == record.Id)
            .Select(row => new { row.Status })
            .SingleOrDefaultAsync(cancellationToken);
        if (seen is not null)
        {
            return new OfflineJournalRecordResultDto(record.Id, OfflineJournalStatusNames.Duplicate, null);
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
                if (await IsDuplicateAsync(branchId, record.Id, cancellationToken))
                {
                    return new OfflineJournalRecordResultDto(record.Id, OfflineJournalStatusNames.Duplicate, null);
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
                    if (await IsDuplicateAsync(branchId, record.Id, cancellationToken))
                    {
                        return new OfflineJournalRecordResultDto(record.Id, OfflineJournalStatusNames.Duplicate, null);
                    }

                    throw;
                }

                break;
            }
        }

        if (rejection is null)
        {
            await WriteAuditAsync(organizationId, branchId, staffUserId, record, cancellationToken);
        }

        return new OfflineJournalRecordResultDto(
            record.Id,
            rejection is null ? OfflineJournalStatusNames.Applied : OfflineJournalStatusNames.Rejected,
            rejection);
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

    private Task<bool> IsDuplicateAsync(Guid branchId, string recordId, CancellationToken cancellationToken)
    {
        db.ChangeTracker.Clear();
        return db.OfflineJournalRecords.AnyAsync(row => row.BranchId == branchId && row.RecordId == recordId, cancellationToken);
    }

    private Task WriteAuditAsync(Guid organizationId, Guid branchId, Guid staffUserId, OfflineJournalRecordDto record, CancellationToken cancellationToken) =>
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
            AuditOutcome.Succeeded,
            "PlatformApi",
            JsonSerializer.Serialize(new { offline = true, recordId = record.Id, record.OccurredAtUtc, record.Minutes, record.ChargeMinorUnits, record.CashMinorUnits }, JsonSerializerOptions.Web)),
            cancellationToken);
}
