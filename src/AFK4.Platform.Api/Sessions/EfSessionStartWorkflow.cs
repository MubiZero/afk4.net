using System.Text.Json;
using AFK4.Platform.Api.AntiFraud;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Reservations;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Sessions;

public sealed class EfSessionStartWorkflow(
    PlatformDbContext dbContext,
    IDeviceCommandDispatchService deviceCommandDispatchService,
    ISessionLeaseSigner leaseSigner,
    TimeProvider timeProvider,
    ISessionBillingService sessionBillingService,
    ISessionLifecycleNotifier lifecycleNotifier,
    EfPlanLimitGuard planLimitGuard,
    IOptions<SessionLeaseOptions>? leaseOptions = null,
    IAuditRecordStager? auditRecordStager = null,
    IReservationChangeNotifier? reservationNotifier = null) : ISessionStartWorkflow
{
    private const int CompReasonMinLength = 8;

    public async Task<SessionStartStage> StageAsync(
        Guid branchId,
        Guid actorStaffUserId,
        StartGuestSessionRequest request,
        bool actorCanApproveComp,
        string origin,
        CancellationToken cancellationToken)
    {
        var durationMode = NormalizeDurationMode(request.DurationMode);
        if (durationMode is null)
        {
            return Invalid("Unsupported session duration mode.");
        }

        var isFixed = durationMode == SessionDurationModes.Fixed;
        var billingMode = (request.BillingMode ?? string.Empty).Trim();
        if (billingMode == BillingModeNames.PrepaidCash && request.PlayerAccountId is not null)
        {
            return Invalid("Cash billing is for a guest without an account.", SessionErrorCodeNames.CashBillingGuestOnly);
        }

        long? compValue = null;
        if (request.IsComp)
        {
            if (!string.IsNullOrEmpty(billingMode))
            {
                return Invalid("A comp (free) session cannot specify a billing mode.");
            }

            if ((request.CompReason?.Trim().Length ?? 0) < CompReasonMinLength)
            {
                return Invalid($"A comp session requires a reason of at least {CompReasonMinLength} characters.");
            }

            if (!isFixed || request.DurationMinutes is not > 0)
            {
                return Invalid("A comp session must have a fixed duration so its value can be assessed.");
            }

            if (request.TariffVersionId is null)
            {
                return Invalid("A comp session requires a tariff version to value the free time.");
            }

            var valuation = await sessionBillingService.ComputeCompValueAsync(
                request.OrganizationId,
                branchId,
                request.TariffVersionId.Value,
                request.DurationMinutes.Value,
                cancellationToken);
            if (!valuation.Succeeded)
            {
                return Invalid(valuation.Error ?? "Comp value could not be computed.");
            }

            compValue = valuation.AmountMinorUnits;
            var branch = await dbContext.Branches
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    candidate => candidate.OrganizationId == request.OrganizationId && candidate.BranchId == branchId,
                    cancellationToken);
            var compThreshold = MoneyControlPolicy.ResolveCompThreshold(
                branch?.CompApprovalThresholdMinorUnits,
                MoneyControlPolicy.ResolveApprovalThreshold(
                    branch?.HighRiskApprovalThresholdMinorUnits,
                    MoneyControlPolicy.DefaultApprovalThresholdMinorUnits));

            if (compValue > compThreshold && !actorCanApproveComp)
            {
                return Invalid($"Comp value {compValue} exceeds the {compThreshold} approval threshold; manager approval is required.");
            }
        }

        if (isFixed)
        {
            if (request.DurationMinutes is not > 0)
            {
                return Invalid("Fixed-duration sessions require a positive duration.");
            }
        }
        else if (billingMode is not ("" or BillingModeNames.PostpaidDebt))
        {
            return Invalid("Open-tab sessions support guest or postpaid billing only; choose a fixed duration for prepaid or package billing.");
        }

        var validationMinutes = isFixed ? request.DurationMinutes!.Value : 1;
        var assignment = await LoadActiveAssignmentAsync(
            request.OrganizationId,
            branchId,
            request.SeatId,
            cancellationToken);
        if (assignment is null)
        {
            return Invalid("Seat has no active approved device assignment.");
        }

        if (await IsInMaintenanceAsync(assignment.DeviceId, cancellationToken))
        {
            return Conflict("The PC at this seat is under maintenance.", SessionErrorCodeNames.DeviceInMaintenance);
        }

        if (await IsKioskAbsentAsync(assignment.DeviceId, cancellationToken))
        {
            return Conflict("The kiosk is removed from the PC at this seat: it is not a gaming place.", DeviceCommandErrorCodeNames.KioskRemoved);
        }

        if (await planLimitGuard.CheckDeviceOnPlanAsync(request.OrganizationId, assignment.DeviceId, cancellationToken) is { } outsidePlan)
        {
            return new SessionStartStage(
                SessionCommandServiceResult.OutsidePlan(outsidePlan),
                DeviceId: null,
                Command: null);
        }

        if (await HasBlockingSessionAsync(
            request.OrganizationId,
            branchId,
            request.SeatId,
            assignment.DeviceId,
            cancellationToken))
        {
            // Занятое место — это состояние, а не кривой запрос, и отвечать на него надо тем же,
            // чем отвечают два других пути к той же правде: уникальный индекс на активном месте
            // и отмена Serializable-транзакции (см. EfSessionCommandService.ReplayOrRefuseAsync). Иначе
            // один и тот же занятый ПК получает то 409 с кодом, то 400 без него — в зависимости
            // от того, успел ли соперник закоммитить раньше нашей проверки.
            return Conflict("Seat or device already has an active session.", SessionErrorCodeNames.SeatOccupied);
        }

        var planLimit = await planLimitGuard.CheckConcurrentSessionAsync(
            request.OrganizationId,
            cancellationToken);
        if (planLimit is not null)
        {
            return new SessionStartStage(
                SessionCommandServiceResult.PlanLimitReached(planLimit),
                DeviceId: null,
                Command: null);
        }

        // Чужую бронь самообслуживание не занимает: игрока некому пересадить, а пришедший по брони
        // нашёл бы своё место занятым. Стойке это не запрет, а предупреждение на карте.
        if (origin == SessionOriginNames.SelfService &&
            await SeatClaims.NextForeignAsync(
                dbContext, request.OrganizationId, branchId, request.SeatId, request.PlayerAccountId,
                timeProvider.GetUtcNow(), cancellationToken) is { } claim &&
            timeProvider.GetUtcNow().AddMinutes(validationMinutes) > claim.StartsAtUtc)
        {
            return Conflict("The seat is reserved for another guest.", SessionErrorCodeNames.SeatReserved);
        }

        // Игрок пришёл по своей брони и садится сам или у стойки мимо раздела броней: это та же
        // посадка по брони, иначе придержанные деньги ему недоступны, а бронь потом уходит в неявку.
        ReservationEntity? ownReservation = null;
        // Старт из раздела броней (origin reservation) свою бронь уже знает и ведёт её сам.
        if (!request.IsComp && request.PlayerAccountId is { } playerAccountId &&
            origin is SessionOriginNames.SelfService or SessionOriginNames.Operator)
        {
            ownReservation = await SeatClaims.OwnAsync(
                dbContext, request.OrganizationId, branchId, playerAccountId, request.SeatId,
                validationMinutes, timeProvider.GetUtcNow(), cancellationToken);
        }

        // Придержанное под бронь возвращается в кошелёк до проверки денег: им и платят за игру.
        // Отказ ниже откатывает транзакцию вместе с этим снятием.
        if (ownReservation is not null)
        {
            await ReservationHold.ReleaseAsync(
                dbContext, ownReservation.ReservationId, ReservationHoldCauses.Seated,
                timeProvider.GetUtcNow(), cancellationToken);
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        var billingValidation = await sessionBillingService.ValidateStartAsync(
            request.OrganizationId,
            branchId,
            request.PlayerAccountId,
            billingMode,
            // Бесплатная сессия уже оценена по тарифу выше; второй раз её тариф не проверяется.
            request.IsComp ? null : request.TariffVersionId,
            request.PlayerPackageId,
            validationMinutes,
            cancellationToken);
        if (!billingValidation.Succeeded)
        {
            return Invalid(billingValidation.Error ?? "Session billing validation failed.", billingValidation.Code);
        }

        // Гость платит ровно ту сумму, которую ему назвали. Тариф могли сменить между окном старта и
        // нажатием — тогда отказ, а не другие деньги из кассы.
        if (billingMode == BillingModeNames.PrepaidCash &&
            request.ExpectedChargeMinorUnits is long expectedCharge &&
            expectedCharge != billingValidation.AmountMinorUnits)
        {
            return Conflict("The price changed since it was quoted; quote it again.", SessionErrorCodeNames.PriceChanged);
        }

        // Гостевая сессия проходит мимо биллинга (режим оплаты пуст), но версию тарифа на себе
        // всё равно уносит — из неё потом считают открытый счёт при закрытии. Значит и запрет
        // расписания к ней относится: иначе утренний тариф прикрепляется к гостю в восемь вечера,
        // и три вечерних часа считаются по утренней цене.
        var effectiveTariffRuleVersionId = string.IsNullOrWhiteSpace(billingValidation.TariffRuleVersionId)
            ? request.TariffRuleVersionId
            : billingValidation.TariffRuleVersionId;
        if (Guid.TryParse(effectiveTariffRuleVersionId, out var effectiveTariffVersionId) &&
            !await TariffAvailability.AppliesAtAsync(
                dbContext,
                request.OrganizationId,
                branchId,
                effectiveTariffVersionId,
                timeProvider.GetUtcNow(),
                cancellationToken))
        {
            return Invalid(TariffSchedule.OutsideHoursCode);
        }

        var now = timeProvider.GetUtcNow();
        var sessionId = Guid.NewGuid();
        DateTimeOffset? endsAtUtc = isFixed ? now.AddMinutes(request.DurationMinutes!.Value) : null;
        var graceMinutes = await GraceLeasePolicy.ResolveForBranchAsync(
            dbContext, branchId, leaseOptions?.Value, cancellationToken);
        var lease = leaseSigner.Sign(
            sessionId,
            request.OrganizationId,
            branchId,
            request.SeatId,
            assignment.DeviceId,
            SessionStateNames.Active,
            Sequence: 1,
            IssuedAtUtc: now,
            ExpiresAtUtc: GraceLeasePolicy.ExpiresAt(SessionStateNames.Active, endsAtUtc, now, graceMinutes));
        var leaseEntity = CreateLeaseEntity(lease);
        var session = new SessionEntity
        {
            SessionId = sessionId,
            OrganizationId = request.OrganizationId,
            BranchId = branchId,
            SeatId = request.SeatId,
            DeviceId = assignment.DeviceId,
            CreatedByStaffUserId = actorStaffUserId,
            PlayerKind = "guest",
            PlayerAccountId = request.PlayerAccountId,
            TariffRuleVersionId = effectiveTariffRuleVersionId,
            BillingMode = billingMode,
            // «Пришёл по брони» в отчётах — то же событие, кто бы ни нажал «Начать».
            Origin = ownReservation is null ? origin : SessionOriginNames.Reservation,
            State = SessionStateNames.Active,
            RequestedAtUtc = now,
            StartedAtUtc = now,
            EndsAtUtc = endsAtUtc,
            CurrentLeaseId = leaseEntity.SessionLeaseId,
            IsComp = request.IsComp,
            CompValueMinorUnits = compValue,
            UpdatedAtUtc = now,
            Version = 1
        };

        dbContext.Sessions.Add(session);
        dbContext.SessionLeases.Add(leaseEntity);
        AddEvent(session, actorStaffUserId, assignment.DeviceId, now);

        if (isFixed && !request.IsComp &&
            (request.PlayerAccountId is not null || billingMode == BillingModeNames.PrepaidCash))
        {
            await sessionBillingService.AppendStartLedgerEntriesAsync(
                sessionId,
                actorStaffUserId,
                billingValidation,
                request.PlayerAccountId,
                request.PlayerPackageId,
                billingMode,
                now,
                cancellationToken);
        }

        var command = await deviceCommandDispatchService.EnqueueAsync(
            assignment.DeviceId,
            new CreateDeviceCommandRequest(
                Type: DeviceCommandTypeNames.Unlock,
                Payload: new Dictionary<string, string>
                {
                    ["sessionId"] = sessionId.ToString("D"),
                    ["sessionLease"] = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web),
                    ["reason"] = "session-start"
                }),
            cancellationToken);
        var response = CreateResponse(request.IdempotencyKey, session, lease, [command], now);
        AddIdempotencyRecord(request, branchId, response, now);
        if (ownReservation is not null)
        {
            SeatOwnReservation(ownReservation, session, actorStaffUserId, now);
        }

        return new SessionStartStage(
            SessionCommandServiceResult.Ok(response), assignment.DeviceId, command, ownReservation);
    }

    public async Task NotifyCommittedAsync(SessionStartStage stage, CancellationToken cancellationToken)
    {
        if (!stage.Result.Succeeded || stage.Result.Response is null)
        {
            return;
        }

        if (stage.DeviceId is not null && stage.Command is not null)
        {
            await deviceCommandDispatchService.NotifyAsync(stage.DeviceId.Value, stage.Command, cancellationToken);
        }

        if (stage.Reservation is { } reservation && reservationNotifier is not null)
        {
            await reservationNotifier.NotifyAsync(
                new ReservationChangedDto(
                    reservation.OrganizationId,
                    reservation.BranchId,
                    reservation.ReservationId,
                    reservation.SeatId,
                    ReservationChangeKinds.Seated,
                    reservation.State,
                    reservation.Version,
                    reservation.StartsAtUtc,
                    timeProvider.GetUtcNow()),
                cancellationToken);
        }

        var session = stage.Result.Response.Session;
        await lifecycleNotifier.NotifyAsync(
            new SessionLifecycleChangedDto(
                OrganizationId: session.OrganizationId,
                BranchId: session.BranchId,
                SeatId: session.SeatId,
                SessionId: session.SessionId,
                Kind: SessionLifecycleKinds.Started,
                State: session.State,
                Version: session.Version,
                StartedAtUtc: session.StartedAtUtc,
                EndsAtUtc: session.EndsAtUtc,
                ObservedAtUtc: timeProvider.GetUtcNow()),
            cancellationToken);
    }

    // Бронь едет на тот ПК, за который человек на самом деле сел.
    private void SeatOwnReservation(
        ReservationEntity reservation, SessionEntity session, Guid actorStaffUserId, DateTimeOffset now)
    {
        var bookedSeatId = reservation.SeatId;
        reservation.SeatId = session.SeatId;
        reservation.State = ReservationStateNames.Seated;
        reservation.SeatedAtUtc ??= now;
        reservation.StartedSessionId = session.SessionId;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = now;
        reservation.Version += 1;
        auditRecordStager?.Stage(new AuditRecordWriteRequest(
            reservation.OrganizationId,
            reservation.BranchId,
            actorStaffUserId,
            AuditActionNames.StartReservationSession,
            "Reservation",
            reservation.ReservationId.ToString("D"),
            AuditOutcome.Succeeded,
            "PlatformApi",
            JsonSerializer.Serialize(new
            {
                reservation.ReservationId,
                session.SessionId,
                BookedSeatId = bookedSeatId,
                reservation.SeatId,
                reservation.PlayerAccountId
            })));
    }

    private static SessionStartStage Invalid(string error, string? code = null) =>
        new(SessionCommandServiceResult.Invalid(error, code), null, null);

    private static SessionStartStage Conflict(string error, string code) =>
        new(SessionCommandServiceResult.RequestConflict(error, code), null, null);

    private static string? NormalizeDurationMode(string? durationMode)
    {
        var normalized = (durationMode ?? string.Empty).Trim().ToLowerInvariant();
        return normalized.Length == 0
            ? SessionDurationModes.Open
            : SessionDurationModes.IsValid(normalized) ? normalized : null;
    }

    private async Task<DeviceSeatAssignmentEntity?> LoadActiveAssignmentAsync(
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        CancellationToken cancellationToken) =>
        await DeviceSeatAssignmentQueries.ApprovedOnSeat(dbContext, organizationId, branchId, seatId)
            .FirstOrDefaultAsync(cancellationToken);

    private Task<bool> IsInMaintenanceAsync(Guid deviceId, CancellationToken cancellationToken) =>
        dbContext.Devices.AnyAsync(
            device => device.DeviceId == deviceId && device.MaintenanceSinceUtc != null,
            cancellationToken);

    private Task<bool> IsKioskAbsentAsync(Guid deviceId, CancellationToken cancellationToken) =>
        dbContext.Devices.AnyAsync(
            device => device.DeviceId == deviceId && device.KioskAbsentSinceUtc != null,
            cancellationToken);

    private Task<bool> HasBlockingSessionAsync(
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        Guid deviceId,
        CancellationToken cancellationToken) =>
        dbContext.Sessions.AnyAsync(
            session => session.OrganizationId == organizationId &&
                session.BranchId == branchId &&
                SessionStateNames.Occupying.Contains(session.State) &&
                (session.SeatId == seatId || session.DeviceId == deviceId),
            cancellationToken);

    private static SessionLeaseEntity CreateLeaseEntity(SessionLeaseDto lease) => new()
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

    private void AddEvent(SessionEntity session, Guid actorStaffUserId, Guid deviceId, DateTimeOffset now) =>
        dbContext.SessionEvents.Add(new SessionEventEntity
        {
            SessionEventId = Guid.NewGuid(),
            SessionId = session.SessionId,
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            EventType = "session-started",
            ActorStaffUserId = actorStaffUserId,
            DeviceId = deviceId,
            CreatedAtUtc = now,
            DetailsJson = "{}"
        });

    private void AddIdempotencyRecord(
        StartGuestSessionRequest request,
        Guid branchId,
        SessionCommandResponse response,
        DateTimeOffset now) =>
        dbContext.SessionCommandIdempotency.Add(new SessionCommandIdempotencyEntity
        {
            SessionCommandIdempotencyId = Guid.NewGuid(),
            OrganizationId = request.OrganizationId,
            BranchId = branchId,
            IdempotencyKeyHash = IdempotencyRules.HashKey(request.IdempotencyKey),
            Operation = "start",
            RequestHash = IdempotencyRules.HashRequest(request),
            ResponseJson = JsonSerializer.Serialize(response, JsonSerializerOptions.Web),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.Add(IdempotencyRules.Retention)
        });

    private static SessionCommandResponse CreateResponse(
        string idempotencyKey,
        SessionEntity session,
        SessionLeaseDto lease,
        IReadOnlyList<DeviceCommandDto> commands,
        DateTimeOffset now) =>
        new(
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
                CurrentLease: lease,
                Version: session.Version),
            DeviceCommands: commands,
            CompValueMinorUnits: session.CompValueMinorUnits);
}
