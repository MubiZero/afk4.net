using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using System.Text.Json.Nodes;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Reservations;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Sessions;

public sealed class EfSessionCommandService(
    PlatformDbContext dbContext,
    IDeviceCommandDispatchService deviceCommandDispatchService,
    ISessionLeaseSigner leaseSigner,
    TimeProvider timeProvider,
    ISessionBillingService sessionBillingService,
    ISessionLifecycleNotifier lifecycleNotifier,
    ISessionStartWorkflow sessionStartWorkflow,
    AFK4.Platform.Api.Platform.Entitlements.EfPlanLimitGuard? planLimitGuard = null,
    IOptions<SessionLeaseOptions>? leaseOptions = null,
    IAuditRecordStager? auditRecordStager = null) : ISessionCommandService
{
    public async Task<SessionCommandServiceResult> StartGuestSessionAsync(
        Guid branchId,
        Guid actorStaffUserId,
        StartGuestSessionRequest request,
        string origin,
        CancellationToken cancellationToken,
        bool actorCanApproveComp = false)
    {
        var idempotency = await GetExistingIdempotencyAsync(
            request.OrganizationId,
            branchId,
            "start",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        // Два одновременных старта на одно место сталкиваются двумя разными способами, и оба надо
        // довести до типизированного 409, а не до 500. Первый — уникальный частичный индекс на
        // активное место: проигравший получает DbUpdateException. Второй — Serializable-транзакция
        // отменяет проигравшего раньше вставки (40001, read/write dependency); это транзиентно,
        // поэтому попытку повторяем — как это давно делает старт по брони
        // (EfReservationSessionCoordinator). «Место занято» отвечаем, только если оно и правда занято:
        // Serializable отменяет и старты на разных ПК, и кассир читал бы отказ про свободное место.
        for (var attempt = 1; attempt <= SerializableTransaction.MaxAttempts; attempt++)
        {
            SessionStartStage? stage = null;
            SessionCommandServiceResult result;
            try
            {
                result = await ExecuteInTransactionAsync(async () =>
                {
                    stage = await sessionStartWorkflow.StageAsync(
                        branchId,
                        actorStaffUserId,
                        request,
                        actorCanApproveComp,
                        origin,
                        cancellationToken);
                    await dbContext.SaveChangesAsync(cancellationToken);
                    return stage.Result;
                    // Отказ мог прийти после снятия удержания своей брони: деньги остаются придержаны.
                }, IsolationLevel.Serializable, cancellationToken, rollbackOnFailure: true);
            }
            catch (Exception exception)
                when (RelationalFailureClassifier.IsSerializationFailure(exception) && attempt < SerializableTransaction.MaxAttempts)
            {
                dbContext.ChangeTracker.Clear();
                await RelationalFailureClassifier.BackoffBeforeRetryAsync(attempt, cancellationToken);
                if (await GetExistingIdempotencyAsync(
                        request.OrganizationId, branchId, "start", request.IdempotencyKey, request, cancellationToken) is { } recorded)
                {
                    return recorded;
                }

                continue;
            }
            catch (Exception exception) when (RelationalFailureClassifier.IsSerializationFailure(exception))
            {
                dbContext.ChangeTracker.Clear();
                return await ReplayOrRefuseAsync(branchId, request, cancellationToken);
            }
            catch (DbUpdateException)
            {
                // The unique partial index on an active seat fired: another start won the race between
                // our occupancy pre-check and our insert. The database, not timing, decides the winner.
                // Победителем мог оказаться тот же запрос с тем же ключом (повтор, пришедший одновременно с
                // первым): тогда его ответ уже записан, и честный ответ — он, а не «место занято».
                dbContext.ChangeTracker.Clear();
                return await ReplayOrRefuseAsync(branchId, request, cancellationToken);
            }

            if (stage is not null && result.Succeeded)
            {
                await sessionStartWorkflow.NotifyCommittedAsync(stage, cancellationToken);
            }

            // Первый запрос с этим ключом мог записаться между проверкой ключа и нашей транзакцией: тогда место
            // занял он сам, и повтору полагается его ответ. Исключения тут нет, поэтому ветки выше не сработали.
            if (result.Code == SessionErrorCodeNames.SeatOccupied)
            {
                dbContext.ChangeTracker.Clear();
                return await GetExistingIdempotencyAsync(
                    request.OrganizationId, branchId, "start", request.IdempotencyKey, request, cancellationToken) ?? result;
            }

            return result;
        }

        throw new InvalidOperationException("Guest session start retry loop terminated unexpectedly.");
    }

    private async Task<SessionCommandServiceResult> ReplayOrRefuseAsync(
        Guid branchId,
        StartGuestSessionRequest request,
        CancellationToken cancellationToken)
    {
        if (await GetExistingIdempotencyAsync(
                request.OrganizationId, branchId, "start", request.IdempotencyKey, request, cancellationToken) is { } recorded)
        {
            return recorded;
        }

        return await dbContext.Sessions.AsNoTracking().AnyAsync(
            session => session.SeatId == request.SeatId && SessionStateNames.Occupying.Contains(session.State), cancellationToken)
            ? SessionCommandServiceResult.RequestConflict(
                "Seat already has an active session.", SessionErrorCodeNames.SeatOccupied)
            : SessionCommandServiceResult.RequestConflict(
                "The session was changed concurrently; try again.", CommonErrorCodeNames.ConcurrentChange);
    }

    // A mutating command may carry the version the caller last saw. If it no longer matches the
    // authoritative row, the caller's view is stale and loses the race with a 409 instead of
    // silently double-acting. No expected version (legacy/idempotent caller) skips the check and
    // relies on the DB concurrency token to catch a genuine concurrent write.
    private static SessionCommandServiceResult? CheckExpectedVersion(SessionEntity session, int? expectedVersion)
    {
        return expectedVersion is int expected && expected != session.Version
            ? SessionCommandServiceResult.StaleVersion(session.Version)
            : null;
    }

    // Broadcasts a lifecycle change from the committed response so clients can patch the floor map
    // and apply a dashboard delta. The post-commit Version lets clients order/dedupe events.
    private Task NotifyLifecycleAsync(SessionDto session, string kind, CancellationToken cancellationToken)
    {
        return lifecycleNotifier.NotifyAsync(
            new SessionLifecycleChangedDto(
                OrganizationId: session.OrganizationId,
                BranchId: session.BranchId,
                SeatId: session.SeatId,
                SessionId: session.SessionId,
                Kind: kind,
                State: session.State,
                Version: session.Version,
                StartedAtUtc: session.StartedAtUtc,
                EndsAtUtc: session.EndsAtUtc,
                ObservedAtUtc: timeProvider.GetUtcNow()),
            cancellationToken);
    }

    public Task<SessionCommandServiceResult> ExtendSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ExtendSessionRequest request,
        CancellationToken cancellationToken) =>
        ReplayIfRacedAsync(
            sessionId, "extend", request.IdempotencyKey, request,
            () => ExtendSessionOnceAsync(sessionId, actorStaffUserId, request, cancellationToken),
            cancellationToken);

    private async Task<SessionCommandServiceResult> ExtendSessionOnceAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ExtendSessionRequest request,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.SessionId == sessionId,
            cancellationToken);

        if (session is null)
        {
            return SessionCommandServiceResult.Missing("Session was not found.");
        }

        var idempotency = await GetExistingIdempotencyAsync(
            session.OrganizationId,
            session.BranchId,
            "extend",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (request.AdditionalMinutes <= 0)
        {
            return SessionCommandServiceResult.Invalid("Additional minutes must be positive.");
        }

        if (!SessionStateNames.Live.Contains(session.State))
        {
            return SessionCommandServiceResult.Invalid(
                "Only active or paused sessions can be extended.",
                SessionErrorCodeNames.NotExtendable);
        }

        if (CheckExpectedVersion(session, request.ExpectedVersion) is { } extendStale)
        {
            return extendStale;
        }

        // Открытый счёт конца не имеет: «продлить» поставило бы ему конец «сейчас + 30 минут» и
        // переписало бы тариф, а всё уже набежавшее пропало бы без следа.
        if (session.EndsAtUtc is null)
        {
            return SessionCommandServiceResult.Invalid(
                "An open tab cannot be extended.",
                SessionErrorCodeNames.NotExtendable);
        }

        // Продление не меняет, чья сессия: игрока к гостевой сессии им не привязать, а чужого — не
        // подменить. Раньше гостевая сессия с игроком в запросе молча становилась его сессией.
        if (request.PlayerAccountId is not null && request.PlayerAccountId != session.PlayerAccountId)
        {
            return SessionCommandServiceResult.Invalid("Extend request player account must match the session player account.");
        }

        var playerAccountId = session.PlayerAccountId;

        // Money-path guard: an extend that omits the billing mode inherits what the session was
        // started with — never silently fall back to a free guest top-up for a paid session. An
        // explicit mode in the request still wins (e.g. an operator comping the extension).
        var effectiveBillingMode = string.IsNullOrWhiteSpace(request.BillingMode)
            ? session.BillingMode
            : request.BillingMode;

        // Тариф и пакет — то же самое наследование: стойка шлёт «продлить на 15 минут», а не
        // перечень условий сессии. Сессия хранит тариф (или пакет) в TariffRuleVersionId, как его
        // читает и самопродление игрока; явное имя в запросе по-прежнему главнее.
        var (sessionTariffVersionId, sessionPackageId) = ReadSessionBillingReferences(session, effectiveBillingMode);
        var tariffVersionId = request.TariffVersionId ?? sessionTariffVersionId;
        var playerPackageId = request.PlayerPackageId ?? sessionPackageId;

        Guid? deviceIdToNotify = null;
        DeviceCommandDto? commandToNotify = null;
        var result = await ExecuteVersionedMutationAsync(sessionId, async () =>
        {
            // Под блокировкой администратора игрок сам не продлевает: платил бы за закрытый экран
            // (решение владельца 2026-12-29). Стойке это не запрет.
            if (actorStaffUserId == Guid.Empty &&
                await SessionLockHold.IsHeldByStaffAsync(dbContext, session.DeviceId, session.SessionId, cancellationToken))
            {
                return SessionCommandServiceResult.RequestConflict(
                    "The PC is locked by staff.", SessionErrorCodeNames.LockedByStaff);
            }

            // Игрок продлевает сам — только до чужой брони на это место; стойке это не запрет.
            if (actorStaffUserId == Guid.Empty &&
                await SeatClaims.NextForeignAsync(
                    dbContext, session.OrganizationId, session.BranchId, session.SeatId, session.PlayerAccountId,
                    timeProvider.GetUtcNow(), cancellationToken) is { } claim &&
                session.EndsAtUtc!.Value.AddMinutes(request.AdditionalMinutes) > claim.StartsAtUtc)
            {
                return SessionCommandServiceResult.RequestConflict(
                    "The seat is reserved for another guest.", SessionErrorCodeNames.SeatReserved);
            }

            var billingValidation = await sessionBillingService.ValidateExtendAsync(
                session.OrganizationId,
                session.BranchId,
                playerAccountId,
                effectiveBillingMode,
                tariffVersionId,
                playerPackageId,
                request.AdditionalMinutes,
                session.EndsAtUtc,
                cancellationToken);

            if (!billingValidation.Succeeded)
            {
                return SessionCommandServiceResult.Invalid(
                    billingValidation.Error ?? "Session billing validation failed.",
                    billingValidation.Code);
            }

            // Гость доплачивает наличными ровно ту сумму, которую ему назвали (см. StartGuestSessionRequest).
            if (effectiveBillingMode == BillingModeNames.PrepaidCash &&
                request.ExpectedChargeMinorUnits is long expectedCharge &&
                expectedCharge != billingValidation.AmountMinorUnits)
            {
                return SessionCommandServiceResult.RequestConflict(
                    "The price changed since it was quoted; quote it again.", SessionErrorCodeNames.PriceChanged);
            }

            var now = timeProvider.GetUtcNow();
            session.TariffRuleVersionId = string.IsNullOrWhiteSpace(billingValidation.TariffRuleVersionId)
                ? request.TariffRuleVersionId
                : billingValidation.TariffRuleVersionId;
            session.EndsAtUtc = session.EndsAtUtc!.Value.AddMinutes(request.AdditionalMinutes);
            var wasAutoLocked = session.AutoLockedAtUtc is not null;
            SessionDeadline.MovedLater(session, now);
            session.UpdatedAtUtc = now;
            session.Version += 1;

            var lease = await IssueNextLeaseAsync(session, now, cancellationToken);
            AddEvent(session, "session-extended", actorStaffUserId, session.DeviceId, now);

            if (playerAccountId is not null || effectiveBillingMode == BillingModeNames.PrepaidCash)
            {
                await sessionBillingService.AppendExtendLedgerEntriesAsync(
                    session.SessionId,
                    actorStaffUserId,
                    billingValidation,
                    playerAccountId,
                    playerPackageId,
                    effectiveBillingMode,
                    now,
                    cancellationToken);
            }

            await dbContext.SaveChangesAsync(cancellationToken);

            // Запертый автозащитой (время вышло, лимит) ПК сердцебиение само не откроет: lock держится
            // до unlock. Продление — это и есть «играй дальше», поэтому открывает ПК, а не только
            // обновляет аренду.
            // На паузе и под блокировкой администратора минуты добавляются, а ПК остаётся закрытым:
            // новую аренду ему выдаст «Продолжить» или «Разблокировать».
            IReadOnlyList<DeviceCommandDto> commands = [];
            if (session.State != SessionStateNames.Paused
                && !await SessionLockHold.IsHeldByStaffAsync(dbContext, session.DeviceId, session.SessionId, cancellationToken))
            {
                commandToNotify = await deviceCommandDispatchService.EnqueueAsync(
                    session.DeviceId,
                    new CreateDeviceCommandRequest(
                        Type: wasAutoLocked
                            ? DeviceCommandTypeNames.Unlock
                            : DeviceCommandTypeNames.RefreshSessionLease,
                        Payload: LeasePayload(session.SessionId, lease, "session-extend")),
                    cancellationToken);
                deviceIdToNotify = session.DeviceId;
                commands = [commandToNotify];
            }

            var response = CreateResponse(request.IdempotencyKey, session, lease, commands, now);

            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "extend",
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return SessionCommandServiceResult.Ok(response);
        }, IsolationLevel.Serializable, cancellationToken);

        if (result.Succeeded && deviceIdToNotify is not null && commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(deviceIdToNotify.Value, commandToNotify, cancellationToken);
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Extended, cancellationToken);
        }

        return result;
    }

    private const string PackageReferencePrefix = "package:";

    internal static (Guid? TariffVersionId, Guid? PlayerPackageId) ReadSessionBillingReferences(
        SessionEntity session,
        string billingMode)
    {
        if (session.TariffRuleVersionId.StartsWith(PackageReferencePrefix, StringComparison.Ordinal))
        {
            return (null, Guid.TryParse(session.TariffRuleVersionId[PackageReferencePrefix.Length..], out var packageId)
                ? packageId
                : null);
        }

        // Гость, заплативший наличными, тоже ходит по тарифу сессии: Панель его при продлении не шлёт.
        return billingMode is BillingModeNames.PrepaidWallet or BillingModeNames.PostpaidDebt or BillingModeNames.PrepaidCash &&
               Guid.TryParse(session.TariffRuleVersionId, out var tariffVersionId)
            ? (tariffVersionId, null)
            : (null, null);
    }

    public Task<SessionCommandServiceResult> TransferSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        TransferSessionRequest request,
        CancellationToken cancellationToken) =>
        ReplayIfRacedAsync(
            sessionId, "transfer", request.IdempotencyKey, request,
            () => TransferSessionOnceAsync(sessionId, actorStaffUserId, request, cancellationToken),
            cancellationToken);

    private async Task<SessionCommandServiceResult> TransferSessionOnceAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        TransferSessionRequest request,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.SessionId == sessionId,
            cancellationToken);

        if (session is null)
        {
            return SessionCommandServiceResult.Missing("Session was not found.");
        }

        var idempotency = await GetExistingIdempotencyAsync(
            session.OrganizationId,
            session.BranchId,
            "transfer",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (session.State != SessionStateNames.Active)
        {
            return SessionCommandServiceResult.Invalid(
                "Only active sessions can be transferred.",
                SessionErrorCodeNames.NotTransferable);
        }

        if (CheckExpectedVersion(session, request.ExpectedVersion) is { } transferStale)
        {
            return transferStale;
        }

        var assignment = await LoadActiveAssignmentAsync(
            session.OrganizationId,
            session.BranchId,
            request.TargetSeatId,
            cancellationToken);

        if (assignment is null)
        {
            return SessionCommandServiceResult.Invalid("Target seat has no active approved device assignment.");
        }

        if (await dbContext.Devices.AnyAsync(
            device => device.DeviceId == assignment.DeviceId && device.MaintenanceSinceUtc != null,
            cancellationToken))
        {
            return SessionCommandServiceResult.RequestConflict(
                "The PC at the target seat is under maintenance.",
                SessionErrorCodeNames.DeviceInMaintenance);
        }

        if (await dbContext.Devices.AnyAsync(
            device => device.DeviceId == assignment.DeviceId && device.KioskAbsentSinceUtc != null,
            cancellationToken))
        {
            return SessionCommandServiceResult.RequestConflict(
                "The kiosk is removed from the PC at the target seat: it is not a gaming place.",
                DeviceCommandErrorCodeNames.KioskRemoved);
        }

        // Перенос — та же новая сессия для ПК, на который её несут: на ПК вне тарифа её не перенести.
        if (planLimitGuard is not null
            && await planLimitGuard.CheckDeviceOnPlanAsync(session.OrganizationId, assignment.DeviceId, cancellationToken) is { } outsidePlan)
        {
            return SessionCommandServiceResult.OutsidePlan(outsidePlan);
        }

        if (await HasBlockingSessionAsync(
            session.OrganizationId,
            session.BranchId,
            request.TargetSeatId,
            assignment.DeviceId,
            excludedSessionId: session.SessionId,
            cancellationToken))
        {
            return SessionCommandServiceResult.Invalid("Target seat or device already has an active session.", SessionErrorCodeNames.SeatUnavailable);
        }

        var commandsToNotify = new List<(Guid DeviceId, DeviceCommandDto Command)>();
        var result = await ExecuteVersionedMutationAsync(sessionId, async () =>
        {
            var now = timeProvider.GetUtcNow();
            var oldDeviceId = session.DeviceId;
            session.SeatId = assignment.SeatId;
            session.DeviceId = assignment.DeviceId;
            session.UpdatedAtUtc = now;
            session.Version += 1;

            var lease = await IssueNextLeaseAsync(session, now, cancellationToken);
            AddEvent(session, "session-transferred", actorStaffUserId, assignment.DeviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);

            var lockCommand = await deviceCommandDispatchService.EnqueueAsync(
                oldDeviceId,
                new CreateDeviceCommandRequest(
                    Type: DeviceCommandTypeNames.Lock,
                    Payload: new Dictionary<string, string>
                    {
                        ["sessionId"] = session.SessionId.ToString("D"),
                        ["reason"] = "session-transfer"
                    }),
                cancellationToken);
            commandsToNotify.Add((oldDeviceId, lockCommand));
            var unlockCommand = await deviceCommandDispatchService.EnqueueAsync(
                assignment.DeviceId,
                new CreateDeviceCommandRequest(
                    Type: DeviceCommandTypeNames.Unlock,
                    Payload: LeasePayload(session.SessionId, lease, "session-transfer")),
                cancellationToken);
            commandsToNotify.Add((assignment.DeviceId, unlockCommand));
            var response = CreateResponse(request.IdempotencyKey, session, lease, [lockCommand, unlockCommand], now);

            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "transfer",
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return SessionCommandServiceResult.Ok(response);
        }, isolationLevel: null, cancellationToken);

        if (result.Succeeded)
        {
            foreach (var (deviceId, command) in commandsToNotify)
            {
                await deviceCommandDispatchService.NotifyAsync(deviceId, command, cancellationToken);
            }
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Transferred, cancellationToken);
        }

        return result;
    }

    public Task<SessionCommandServiceResult> PauseSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        PauseSessionRequest request,
        CancellationToken cancellationToken) =>
        ReplayIfRacedAsync(
            sessionId, "pause", request.IdempotencyKey, request,
            () => PauseSessionOnceAsync(sessionId, actorStaffUserId, request, cancellationToken),
            cancellationToken);

    private async Task<SessionCommandServiceResult> PauseSessionOnceAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        PauseSessionRequest request,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.SessionId == sessionId,
            cancellationToken);

        if (session is null)
        {
            return SessionCommandServiceResult.Missing("Session was not found.");
        }

        var idempotency = await GetExistingIdempotencyAsync(
            session.OrganizationId,
            session.BranchId,
            "pause",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (session.State != SessionStateNames.Active)
        {
            return SessionCommandServiceResult.Invalid("Only an active session can be paused.", SessionErrorCodeNames.NotPausable);
        }

        if (CheckExpectedVersion(session, request.ExpectedVersion) is { } pauseStale)
        {
            return pauseStale;
        }

        Guid? deviceIdToNotify = null;
        DeviceCommandDto? commandToNotify = null;
        var result = await ExecuteVersionedMutationAsync(sessionId, async () =>
        {
            var now = timeProvider.GetUtcNow();
            session.State = SessionStateNames.Paused;
            session.PausedAtUtc = now;
            session.UpdatedAtUtc = now;
            session.Version += 1;
            AddEvent(session, "session-paused", actorStaffUserId, session.DeviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);

            // ПК запирается: пауза, на которой можно продолжать играть, — подарок за счёт клуба.
            var command = await deviceCommandDispatchService.EnqueueAsync(
                session.DeviceId,
                new CreateDeviceCommandRequest(
                    Type: DeviceCommandTypeNames.Lock,
                    Payload: new Dictionary<string, string>
                    {
                        ["sessionId"] = session.SessionId.ToString("D"),
                        ["reason"] = "session-pause",
                        [DeviceCommandPayloadNames.KeepSession] = "true"
                    }),
                cancellationToken);
            deviceIdToNotify = session.DeviceId;
            commandToNotify = command;

            var response = CreateResponse(request.IdempotencyKey, session, null, [command], now);
            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "pause",
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return SessionCommandServiceResult.Ok(response);
        }, IsolationLevel.Serializable, cancellationToken);

        if (result.Succeeded && deviceIdToNotify is not null && commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(deviceIdToNotify.Value, commandToNotify, cancellationToken);
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Paused, cancellationToken);
        }

        return result;
    }

    public Task<SessionCommandServiceResult> ResumeSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ResumeSessionRequest request,
        CancellationToken cancellationToken) =>
        ReplayIfRacedAsync(
            sessionId, "resume", request.IdempotencyKey, request,
            () => ResumeSessionOnceAsync(sessionId, actorStaffUserId, request, cancellationToken),
            cancellationToken);

    private async Task<SessionCommandServiceResult> ResumeSessionOnceAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ResumeSessionRequest request,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.SessionId == sessionId,
            cancellationToken);

        if (session is null)
        {
            return SessionCommandServiceResult.Missing("Session was not found.");
        }

        var idempotency = await GetExistingIdempotencyAsync(
            session.OrganizationId,
            session.BranchId,
            "resume",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (session.State != SessionStateNames.Paused)
        {
            return SessionCommandServiceResult.Invalid("Only a paused session can be resumed.", SessionErrorCodeNames.NotResumable);
        }

        if (CheckExpectedVersion(session, request.ExpectedVersion) is { } resumeStale)
        {
            return resumeStale;
        }

        Guid? deviceIdToNotify = null;
        DeviceCommandDto? commandToNotify = null;
        var result = await ExecuteVersionedMutationAsync(sessionId, async () =>
        {
            var now = timeProvider.GetUtcNow();
            var pausedFor = session.PausedAtUtc is { } pausedAt && now > pausedAt
                ? now - pausedAt
                : TimeSpan.Zero;

            session.TotalPausedSeconds += (int)Math.Round(pausedFor.TotalSeconds);
            session.PausedAtUtc = null;
            session.PauseReason = null;
            session.State = SessionStateNames.Active;

            // Оплаченное время возвращается: у фиксированной сессии конец уезжает ровно на простой.
            // У открытого счёта возвращать нечего — там платят за прошедшее, а пауза из него уже
            // вычтена.
            if (session.EndsAtUtc is { } endsAtUtc)
            {
                session.EndsAtUtc = endsAtUtc + pausedFor;
            }

            SessionDeadline.MovedLater(session, now);
            session.UpdatedAtUtc = now;
            session.Version += 1;

            var lease = await IssueNextLeaseAsync(session, now, cancellationToken);
            AddEvent(session, "session-resumed", actorStaffUserId, session.DeviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);

            var command = await deviceCommandDispatchService.EnqueueAsync(
                session.DeviceId,
                new CreateDeviceCommandRequest(
                    Type: DeviceCommandTypeNames.Unlock,
                    Payload: LeasePayload(session.SessionId, lease, "session-resume")),
                cancellationToken);
            deviceIdToNotify = session.DeviceId;
            commandToNotify = command;

            var response = CreateResponse(request.IdempotencyKey, session, lease, [command], now);
            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "resume",
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return SessionCommandServiceResult.Ok(response);
        }, IsolationLevel.Serializable, cancellationToken);

        if (result.Succeeded && deviceIdToNotify is not null && commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(deviceIdToNotify.Value, commandToNotify, cancellationToken);
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Resumed, cancellationToken);
        }

        return result;
    }

    public async Task<PowerRestore?> RestoreAfterPowerLossAsync(Guid powerLossId, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            // Каждая попытка читает базу заново: прежде прочитанное мог изменить соперник.
            dbContext.ChangeTracker.Clear();
            try
            {
                return await RestoreOnceAsync(powerLossId, cancellationToken);
            }
            catch (Exception exception) when (attempt < SerializableTransaction.MaxAttempts
                && (exception is DbUpdateConcurrencyException
                    || RelationalFailureClassifier.IsSerializationFailure(exception)
                    || RelationalFailureClassifier.IsUniqueViolation(exception)))
            {
                await RelationalFailureClassifier.BackoffBeforeRetryAsync(attempt, cancellationToken);
            }
        }
    }

    /// <summary>
    /// Пометка «обработано» и сдвиг конца сессии — одной транзакцией: не прошёл сдвиг — не осталось и пометки.
    /// Уровень по умолчанию, а не Serializable: ПК клуба включаются разом, и серийные транзакции отменяли друг
    /// друга. Двойной возврат не пускают маркер <c>Compensated</c> и версия сессии.
    /// </summary>
    private async Task<PowerRestore?> RestoreOnceAsync(Guid powerLossId, CancellationToken cancellationToken)
    {
        await using var transaction = dbContext.Database.IsRelational()
            ? await dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;
        if (transaction is not null)
        {
            // Все сердцебиения берутся за одни и те же записи: второй ждёт здесь и видит запись уже помеченной,
            // а не сталкивается с первым на сохранении.
            var lockKey = $"power-loss:{powerLossId:N}";
            await dbContext.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))", cancellationToken);
        }

        var loss = await dbContext.DevicePowerLosses.SingleOrDefaultAsync(
            candidate => candidate.DevicePowerLossId == powerLossId && !candidate.Compensated, cancellationToken);
        if (loss is null)
        {
            return null;
        }

        var (deviceId, fromUtc, lost) = (loss.DeviceId, loss.FromUtc, loss.ToUtc - loss.FromUtc);
        loss.Compensated = true;
        // Только фиксированное время, которое к отключению ещё не вышло: за открытый счёт гость платит за
        // прошедшее, а сессия, чьё время кончилось до отключения, ничего не потеряла.
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.DeviceId == deviceId
                && candidate.State == SessionStateNames.Active
                && candidate.StartedAtUtc < fromUtc
                && candidate.EndsAtUtc > fromUtc,
            cancellationToken);
        if (session is null || lost <= TimeSpan.Zero)
        {
            await dbContext.SaveChangesAsync(cancellationToken);
            if (transaction is not null) await transaction.CommitAsync(cancellationToken);
            return null;
        }

        var paused = lost > PowerRestore.LongOutage;
        var returnedMinutes = (int)Math.Ceiling(lost.TotalMinutes);
        var now = timeProvider.GetUtcNow();
        DeviceCommandDto? commandToNotify = null;
        loss.SessionId = session.SessionId;
        loss.ReturnedMinutes = returnedMinutes;
        session.EndsAtUtc = session.EndsAtUtc!.Value + lost;
        SessionDeadline.MovedLater(session, now);
        session.UpdatedAtUtc = now;
        session.Version += 1;

        if (paused)
        {
            // ПК только что включился и заперт; на паузе он таким и останется, пока администратор не продолжит.
            session.State = SessionStateNames.Paused;
            session.PausedAtUtc = now;
            session.PauseReason = SessionPauseReasonNames.Power;
            AddEvent(session, "session-power-paused", SystemActorIds.AutoProtection, deviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        else
        {
            var lease = await IssueNextLeaseAsync(session, now, cancellationToken);
            AddEvent(session, "session-power-restored", SystemActorIds.AutoProtection, deviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);
            // Unlock, а не обновление аренды: пока ПК был обесточен, автозащита могла уже запереть его по времени.
            // Свет не снимает блокировку администратора.
            if (!await SessionLockHold.IsHeldByStaffAsync(dbContext, deviceId, session.SessionId, cancellationToken))
            {
                commandToNotify = await deviceCommandDispatchService.EnqueueAsync(
                    deviceId,
                    new CreateDeviceCommandRequest(DeviceCommandTypeNames.Unlock, LeasePayload(session.SessionId, lease, "power-restored")),
                    cancellationToken);
            }

            await dbContext.SaveChangesAsync(cancellationToken);
        }

        if (transaction is not null) await transaction.CommitAsync(cancellationToken);
        if (commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(deviceId, commandToNotify, cancellationToken);
        }

        return new PowerRestore(session.SessionId, returnedMinutes, paused);
    }

    public Task<SessionCommandServiceResult> EndSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        EndSessionRequest request,
        CancellationToken cancellationToken,
        bool requireUnpaidReason = false,
        AuditOnCommit<SessionCommandServiceResult>? unpaidAudit = null) =>
        ReplayIfRacedAsync(
            sessionId, "end", request.IdempotencyKey, request,
            () => EndSessionOnceAsync(sessionId, actorStaffUserId, request, requireUnpaidReason, unpaidAudit, cancellationToken),
            cancellationToken);

    private async Task<SessionCommandServiceResult> EndSessionOnceAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        EndSessionRequest request,
        bool requireUnpaidReason,
        AuditOnCommit<SessionCommandServiceResult>? unpaidAudit,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions.SingleOrDefaultAsync(
            candidate => candidate.SessionId == sessionId,
            cancellationToken);

        if (session is null)
        {
            return SessionCommandServiceResult.Missing("Session was not found.");
        }

        var idempotency = await GetExistingIdempotencyAsync(
            session.OrganizationId,
            session.BranchId,
            "end",
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (session.State == SessionStateNames.Ending)
        {
            var now = timeProvider.GetUtcNow();
            var commands = await GetPendingEndCommandsAsync(session, cancellationToken);
            var response = CreateResponse(request.IdempotencyKey, session, CurrentLease: null, commands, now);
            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "end",
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return SessionCommandServiceResult.Ok(response);
        }

        if (!SessionStateNames.Live.Contains(session.State))
        {
            return SessionCommandServiceResult.Invalid("Only active or paused sessions can be ended.", SessionErrorCodeNames.NotEndable);
        }

        if (CheckExpectedVersion(session, request.ExpectedVersion) is { } endStale)
        {
            return endStale;
        }

        // Сам игрок или автоматика: принять деньги некому. Неоплаченная сессия не закрывается, а ждёт кассу.
        if (actorStaffUserId == SystemActorIds.PlayerSelfService || actorStaffUserId == SystemActorIds.AutoProtection)
        {
            if (session.PauseReason == SessionPauseReasonNames.Checkout
                || await SessionUnpaid.ComputeAsync(dbContext, sessionBillingService, session.SessionId, timeProvider.GetUtcNow(), cancellationToken) > 0)
            {
                return await HoldForCheckoutAsync(session, actorStaffUserId, request, cancellationToken);
            }
        }

        Guid? deviceIdToNotify = null;
        DeviceCommandDto? commandToNotify = null;
        var result = await ExecuteVersionedMutationAsync(sessionId, async () =>
        {
            var now = timeProvider.GetUtcNow();

            // Завершение без расчёта отпускает гостя с долгом: сотрудник обязан назвать причину, а
            // сумма уходит в журнал и отчёт смены.
            var unpaid = requireUnpaidReason ? await SessionUnpaid.ComputeAsync(dbContext, sessionBillingService, session.SessionId, now, cancellationToken) : 0;
            if (unpaid > 0 && string.IsNullOrWhiteSpace(request.UnpaidReason))
            {
                return SessionCommandServiceResult.Invalid(
                    "A reason is required to end an unpaid session.",
                    SessionErrorCodeNames.UnpaidReasonRequired);
            }

            // Ранний выход возвращает неиграное — кто бы ни нажал «Закончить»: игрок, стойка или
            // автозащита на слишком долгой паузе. Раньше возвращал только выход самого игрока, и
            // та же ситуация стоила по-разному в зависимости от того, чья рука нажала кнопку.
            //
            // Записи возврата ложатся в ту же транзакцию, что и смена состояния, и только в этой
            // ветке — той, что сессию и закрывает. Повтор и завершение уже заканчивающейся сессии
            // сюда не доходят, а два одновременных завершения разводит версия сессии: проигравший
            // откатывается вместе со своими записями. Раньше записи добавлял вызывающий до вызова, и
            // ветка «уже заканчивается» сохраняла их второй раз — деньги возвращались дважды.
            PlayerEarlyEndQuote? earlyEnd = null;
            if (session.PlayerAccountId is { } playerAccountId)
            {
                earlyEnd = await PlayerEarlyEnd.QuoteAsync(dbContext, session, playerAccountId, now, cancellationToken);
                await PlayerEarlyEnd.AppendEntriesAsync(
                    dbContext, session, playerAccountId, earlyEnd, actorStaffUserId, now, cancellationToken);
            }

            session.State = SessionStateNames.Ending;
            session.UpdatedAtUtc = now;
            session.Version += 1;
            AddEvent(session, "session-ending", actorStaffUserId, session.DeviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);
            // После сохранения возврата: чек — на то, что игрок в итоге заплатил. Сохраняется ниже, вместе
            // с ключом идемпотентности, поэтому повтор «Закончить» второго чека не выбьет.
            await SessionVisitReceipt.AddIfPaidAsync(dbContext, session, now, cancellationToken);

            var command = await deviceCommandDispatchService.EnqueueAsync(
                session.DeviceId,
                new CreateDeviceCommandRequest(
                    Type: DeviceCommandTypeNames.Lock,
                    Payload: new Dictionary<string, string>
                    {
                        ["sessionId"] = session.SessionId.ToString("D"),
                        ["reason"] = string.IsNullOrWhiteSpace(request.Reason) ? "session-end" : request.Reason.Trim()
                    }),
                cancellationToken);
            deviceIdToNotify = session.DeviceId;
            commandToNotify = command;
            var response = CreateResponse(request.IdempotencyKey, session, CurrentLease: null, [command], now);

            AddIdempotencyRecord(
                session.OrganizationId,
                session.BranchId,
                "end",
                request.IdempotencyKey,
                request,
                response,
                now,
                PlayerEarlyEnd.ResponseFor(earlyEnd));
            var ended = SessionCommandServiceResult.Ended(response, earlyEnd) with { UnpaidMinorUnits = unpaid > 0 ? unpaid : null };
            // Списанная сумма пишется той же транзакцией: упади журнал после неё, деньги пропали бы без следа.
            if (unpaid > 0 && unpaidAudit is not null)
            {
                auditRecordStager.StageOnCommit(unpaidAudit, ended);
                ended = ended with { AuditedOnCommit = true };
            }

            await dbContext.SaveChangesAsync(cancellationToken);

            return ended;
        }, isolationLevel: null, cancellationToken);

        if (result.Succeeded && deviceIdToNotify is not null && commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(deviceIdToNotify.Value, commandToNotify, cancellationToken);
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Ended, cancellationToken);
        }

        return result;
    }

    /// <summary>
    /// Пауза «ждёт расчёта»: время и сумма стоят, ПК заперт, место держится до кассира. Долг гостю без
    /// аккаунта записать не на кого, поэтому одно правило для всех.
    /// </summary>
    private async Task<SessionCommandServiceResult> HoldForCheckoutAsync(
        SessionEntity session,
        Guid actorStaffUserId,
        EndSessionRequest request,
        CancellationToken cancellationToken)
    {
        if (session.PauseReason == SessionPauseReasonNames.Checkout)
        {
            var now = timeProvider.GetUtcNow();
            return SessionCommandServiceResult.Ok(CreateResponse(request.IdempotencyKey, session, CurrentLease: null, [], now));
        }

        DeviceCommandDto? commandToNotify = null;
        var result = await ExecuteVersionedMutationAsync(session.SessionId, async () =>
        {
            var now = timeProvider.GetUtcNow();
            var wasPlaying = session.State == SessionStateNames.Active;
            session.State = SessionStateNames.Paused;
            session.PausedAtUtc ??= now;
            session.PauseReason = SessionPauseReasonNames.Checkout;
            session.UpdatedAtUtc = now;
            session.Version += 1;
            AddEvent(session, "session-awaiting-checkout", actorStaffUserId, session.DeviceId, now);
            await dbContext.SaveChangesAsync(cancellationToken);

            // ПК на паузе уже заперт. Игравший уходит сам: замок без KeepSession убирает за ним программы.
            IReadOnlyList<DeviceCommandDto> commands = [];
            if (wasPlaying)
            {
                commandToNotify = await deviceCommandDispatchService.EnqueueAsync(
                    session.DeviceId,
                    new CreateDeviceCommandRequest(
                        Type: DeviceCommandTypeNames.Lock,
                        Payload: new Dictionary<string, string>
                        {
                            ["sessionId"] = session.SessionId.ToString("D"),
                            ["reason"] = "session-awaiting-checkout"
                        }),
                    cancellationToken);
                commands = [commandToNotify];
            }

            var response = CreateResponse(request.IdempotencyKey, session, CurrentLease: null, commands, now);
            AddIdempotencyRecord(
                session.OrganizationId, session.BranchId, "end", request.IdempotencyKey, request, response, now);
            await dbContext.SaveChangesAsync(cancellationToken);
            return SessionCommandServiceResult.Ok(response);
        }, IsolationLevel.Serializable, cancellationToken);

        if (result.Succeeded && commandToNotify is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(session.DeviceId, commandToNotify, cancellationToken);
        }

        if (result.Succeeded && result.Response is not null)
        {
            await NotifyLifecycleAsync(result.Response.Session, SessionLifecycleKinds.Paused, cancellationToken);
        }

        return result;
    }

    /// <summary>
    /// Двойное нажатие и повтор после обрыва приходят, пока первый запрос ещё пишется: оба не видят ответа по
    /// ключу, и проигравший получает отмену транзакции, занятый ключ или уже изменённую сессию. Его честный
    /// ответ — записанный победителем, а не «ошибка сервера» и не «сессию уже изменили».
    /// </summary>
    private async Task<SessionCommandServiceResult> ReplayIfRacedAsync<TRequest>(
        Guid sessionId,
        string operation,
        string idempotencyKey,
        TRequest request,
        Func<Task<SessionCommandServiceResult>> attempt,
        CancellationToken cancellationToken)
    {
        for (var attemptNumber = 1; ; attemptNumber++)
        {
            SessionCommandServiceResult result;
            try
            {
                result = await attempt();
            }
            catch (Exception exception) when (
                exception is DbUpdateException || RelationalFailureClassifier.IsSerializationFailure(exception))
            {
                dbContext.ChangeTracker.Clear();
                if (await RecordedAsync() is { } recorded)
                {
                    return recorded;
                }

                // Ответа по ключу нет — проиграли не своему повтору, а соседней команде: выполняем заново,
                // с только что прочитанной сессией. Отменённая транзакция ничего не списала.
                if (!RelationalFailureClassifier.IsSerializationFailure(exception)
                    && !RelationalFailureClassifier.IsUniqueViolation(exception))
                {
                    throw;
                }

                if (attemptNumber >= SerializableTransaction.MaxAttempts)
                {
                    return SessionCommandServiceResult.RequestConflict(
                        "The session was changed concurrently; try again.", CommonErrorCodeNames.ConcurrentChange);
                }

                await RelationalFailureClassifier.BackoffBeforeRetryAsync(attemptNumber, cancellationToken);
                continue;
            }

            return result.Succeeded ? result : await RecordedAsync() ?? result;
        }

        async Task<SessionCommandServiceResult?> RecordedAsync()
        {
            var session = await dbContext.Sessions.AsNoTracking()
                .Where(candidate => candidate.SessionId == sessionId)
                .Select(candidate => new { candidate.OrganizationId, candidate.BranchId })
                .SingleOrDefaultAsync(cancellationToken);
            return session is null || string.IsNullOrWhiteSpace(idempotencyKey)
                ? null
                : await GetExistingIdempotencyAsync(
                    session.OrganizationId, session.BranchId, operation, idempotencyKey, request, cancellationToken);
        }
    }

    /// <summary>Что гость ещё не заплатил: время по тарифу и неоплаченные заказы бара на сессии.</summary>
    private async Task<IReadOnlyList<DeviceCommandDto>> GetPendingEndCommandsAsync(
        SessionEntity session,
        CancellationToken cancellationToken)
    {
        var commands = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command => command.DeviceId == session.DeviceId && command.Type == DeviceCommandTypeNames.Lock)
            .OrderByDescending(command => command.CreatedAtUtc)
            .Take(10)
            .ToListAsync(cancellationToken);

        return commands
            .Where(command => string.Equals(command.Status, DeviceCommandStatusNames.Pending, StringComparison.OrdinalIgnoreCase))
            .Select(ToDeviceCommandDto)
            .Where(command => command.Payload.TryGetValue("sessionId", out var sessionId) &&
                string.Equals(sessionId, session.SessionId.ToString("D"), StringComparison.OrdinalIgnoreCase))
            .ToList();
    }

    private async Task<SessionCommandServiceResult?> GetExistingIdempotencyAsync<TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey))
        {
            return SessionCommandServiceResult.Invalid("Idempotency key is required.");
        }

        var requestHash = IdempotencyRules.HashRequest(request);
        var idempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey);
        var existing = await dbContext.SessionCommandIdempotency
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.Operation == operation &&
                    candidate.IdempotencyKeyHash == idempotencyKeyHash,
                cancellationToken);

        if (existing is null)
        {
            return null;
        }

        if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
        {
            return SessionCommandServiceResult.RequestConflict(
                "Idempotency key was already used for a different request.",
                CommonErrorCodeNames.IdempotencyConflict);
        }

        var response = JsonSerializer.Deserialize<SessionCommandResponse>(existing.ResponseJson, JsonSerializerOptions.Web);

        return response is null
            ? SessionCommandServiceResult.Invalid("Stored idempotent response could not be read.")
            : SessionCommandServiceResult.Ok(response) with
            {
                RecordedEarlyEnd = JsonNode.Parse(existing.ResponseJson)?[RecordedEarlyEndProperty]
                    ?.Deserialize<PlayerSelfEndSessionResponse>(JsonSerializerOptions.Web)
            };
    }

    private const string RecordedEarlyEndProperty = "earlyEnd";

    private async Task<DeviceSeatAssignmentEntity?> LoadActiveAssignmentAsync(
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        CancellationToken cancellationToken)
    {
        return await DeviceSeatAssignmentQueries.ApprovedOnSeat(dbContext, organizationId, branchId, seatId)
            .FirstOrDefaultAsync(cancellationToken);
    }

    private async Task<bool> HasBlockingSessionAsync(
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        Guid deviceId,
        Guid? excludedSessionId,
        CancellationToken cancellationToken)
    {
        return await dbContext.Sessions.AnyAsync(
            session =>
                session.OrganizationId == organizationId &&
                session.BranchId == branchId &&
                session.SessionId != excludedSessionId &&
                SessionStateNames.Occupying.Contains(session.State) &&
                (session.SeatId == seatId || session.DeviceId == deviceId),
            cancellationToken);
    }

    private async Task<SessionLeaseDto> IssueNextLeaseAsync(
        SessionEntity session,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var previousSequence = await dbContext.SessionLeases
            .Where(lease => lease.SessionId == session.SessionId)
            .Select(lease => (int?)lease.Sequence)
            .MaxAsync(cancellationToken) ?? 0;
        var graceMinutes = await GraceLeasePolicy.ResolveForBranchAsync(
            dbContext, session.BranchId, leaseOptions?.Value, cancellationToken);
        var lease = leaseSigner.Sign(
            session.SessionId,
            session.OrganizationId,
            session.BranchId,
            session.SeatId,
            session.DeviceId,
            session.State,
            previousSequence + 1,
            now,
            GraceLeasePolicy.ExpiresAt(session.State, session.EndsAtUtc, now, graceMinutes));
        var leaseEntity = CreateLeaseEntity(lease);
        session.CurrentLeaseId = leaseEntity.SessionLeaseId;
        dbContext.SessionLeases.Add(leaseEntity);

        return lease;
    }

    private static SessionLeaseEntity CreateLeaseEntity(SessionLeaseDto lease)
    {
        return new SessionLeaseEntity
        {
            SessionLeaseId = Guid.NewGuid(),
            SessionId = lease.SessionId,
            OrganizationId = lease.OrganizationId,
            BranchId = lease.BranchId,
            SeatId = lease.SeatId,
            DeviceId = lease.DeviceId,
            State = lease.State,
            Sequence = lease.Sequence,
            IssuedAtUtc = lease.IssuedAtUtc,
            ExpiresAtUtc = lease.ExpiresAtUtc,
            SignatureAlgorithm = lease.SignatureAlgorithm,
            Signature = lease.Signature,
            PayloadJson = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web)
        };
    }

    private void AddEvent(
        SessionEntity session,
        string eventType,
        Guid? actorStaffUserId,
        Guid? deviceId,
        DateTimeOffset now)
    {
        dbContext.SessionEvents.Add(new SessionEventEntity
        {
            SessionEventId = Guid.NewGuid(),
            SessionId = session.SessionId,
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            EventType = eventType,
            ActorStaffUserId = actorStaffUserId,
            DeviceId = deviceId,
            CreatedAtUtc = now,
            DetailsJson = "{}"
        });
    }

    private void AddIdempotencyRecord<TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        SessionCommandResponse response,
        DateTimeOffset now,
        PlayerSelfEndSessionResponse? earlyEnd = null)
    {
        var stored = JsonSerializer.SerializeToNode(response, JsonSerializerOptions.Web)!.AsObject();
        if (earlyEnd is not null)
        {
            stored[RecordedEarlyEndProperty] = JsonSerializer.SerializeToNode(earlyEnd, JsonSerializerOptions.Web);
        }

        dbContext.SessionCommandIdempotency.Add(new SessionCommandIdempotencyEntity
        {
            SessionCommandIdempotencyId = Guid.NewGuid(),
            OrganizationId = organizationId,
            BranchId = branchId,
            IdempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey),
            Operation = operation,
            RequestHash = IdempotencyRules.HashRequest(request),
            ResponseJson = stored.ToJsonString(JsonSerializerOptions.Web),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.Add(IdempotencyRules.Retention)
        });
    }

    private SessionCommandResponse CreateResponse(
        string idempotencyKey,
        SessionEntity session,
        SessionLeaseDto? CurrentLease,
        IReadOnlyList<DeviceCommandDto> commands,
        DateTimeOffset now)
    {
        return new SessionCommandResponse(
            IdempotencyKey: idempotencyKey,
            Session: new SessionDto(
                SessionId: session.SessionId,
                OrganizationId: session.OrganizationId,
                BranchId: session.BranchId,
                SeatId: session.SeatId,
                DeviceId: session.DeviceId,
                State: session.State,
                TariffRuleVersionId: session.TariffRuleVersionId,
                StartedAtUtc: session.StartedAtUtc,
                EndsAtUtc: session.EndsAtUtc,
                EndedAtUtc: session.EndedAtUtc,
                RemainingSeconds: session.EndsAtUtc is null
                    ? null
                    : Math.Max(0, (int)(session.EndsAtUtc.Value - now).TotalSeconds),
                CurrentLease: CurrentLease,
                Version: session.Version),
            DeviceCommands: commands,
            CompValueMinorUnits: session.CompValueMinorUnits);
    }

    private static DeviceCommandDto ToDeviceCommandDto(DeviceCommandEntity command)
    {
        return new DeviceCommandDto(
            CommandId: command.CommandId,
            Type: command.Type,
            CreatedAtUtc: command.CreatedAtUtc,
            Payload: ParseCommandPayload(command.PayloadJson));
    }

    private static IReadOnlyDictionary<string, string> ParseCommandPayload(string payloadJson)
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, string>>(payloadJson, JsonSerializerOptions.Web)
                ?? new Dictionary<string, string>();
        }
        catch (JsonException)
        {
            return new Dictionary<string, string>();
        }
    }

    private static Dictionary<string, string> LeasePayload(Guid sessionId, SessionLeaseDto lease, string reason)
    {
        return new Dictionary<string, string>
        {
            ["sessionId"] = sessionId.ToString("D"),
            ["sessionLease"] = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web),
            ["reason"] = reason
        };
    }

    // Runs a session mutation and converts a lost optimistic-concurrency race (the DB concurrency
    // token mismatched on commit) into a typed 409 carrying the now-current version, so a caller
    // that omitted ExpectedVersion still cannot silently double-act under a genuine simultaneous write.
    private async Task<SessionCommandServiceResult> ExecuteVersionedMutationAsync(
        Guid sessionId,
        Func<Task<SessionCommandServiceResult>> action,
        IsolationLevel? isolationLevel,
        CancellationToken cancellationToken)
    {
        try
        {
            return await ExecuteInTransactionAsync(action, isolationLevel, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            dbContext.ChangeTracker.Clear();
            var currentVersion = await dbContext.Sessions
                .AsNoTracking()
                .Where(session => session.SessionId == sessionId)
                .Select(session => (int?)session.Version)
                .SingleOrDefaultAsync(cancellationToken) ?? 0;
            return SessionCommandServiceResult.StaleVersion(currentVersion);
        }
    }

    private async Task<SessionCommandServiceResult> ExecuteInTransactionAsync(
        Func<Task<SessionCommandServiceResult>> action,
        IsolationLevel? isolationLevel,
        CancellationToken cancellationToken,
        bool rollbackOnFailure = false)
    {
        if (!dbContext.Database.IsRelational())
        {
            return await action();
        }

        await using var transaction = isolationLevel is null
            ? await dbContext.Database.BeginTransactionAsync(cancellationToken)
            : await dbContext.Database.BeginTransactionAsync(isolationLevel.Value, cancellationToken);
        var result = await action();
        if (rollbackOnFailure && !result.Succeeded)
        {
            await transaction.RollbackAsync(cancellationToken);
            dbContext.ChangeTracker.Clear();
        }
        else
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return result;
    }

    private Task<SessionCommandServiceResult> ExecuteInTransactionAsync(
        Func<Task<SessionCommandServiceResult>> action,
        CancellationToken cancellationToken)
    {
        return ExecuteInTransactionAsync(action, isolationLevel: null, cancellationToken);
    }
}
