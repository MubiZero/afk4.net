using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace AFK4.Platform.Api.Reservations;

public sealed class EfReservationSessionCoordinator(
    PlatformDbContext dbContext,
    ISessionStartWorkflow sessionStartWorkflow,
    IAuditRecordStager auditRecordStager,
    TimeProvider timeProvider) : IReservationSessionCoordinator
{
    private const int MaxAttempts = SerializableTransaction.MaxAttempts;

    public async Task<ReservationSessionStartResult> StartAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        bool actorCanApproveComp,
        StartReservationSessionRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.IdempotencyKey))
        {
            return ReservationSessionStartResult.Invalid(
                CommonErrorCodeNames.IdempotencyKeyRequired,
                "Idempotency key is required.");
        }

        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            SessionStartStage? committedStage = null;
            try
            {
                var result = await ExecuteAttemptAsync(
                    reservationId,
                    actorStaffUserId,
                    actorCanApproveComp,
                    request,
                    stage => committedStage = stage,
                    cancellationToken);

                if (result.Succeeded && committedStage is not null)
                {
                    await sessionStartWorkflow.NotifyCommittedAsync(committedStage, cancellationToken);
                }

                return result;
            }
            catch (DbUpdateConcurrencyException) when (attempt < MaxAttempts)
            {
                dbContext.ChangeTracker.Clear();
            }
            catch (Exception exception) when (IsRetryable(exception) && attempt < MaxAttempts)
            {
                dbContext.ChangeTracker.Clear();
                await RelationalFailureClassifier.BackoffBeforeRetryAsync(attempt, cancellationToken);
            }
            catch (DbUpdateConcurrencyException)
            {
                dbContext.ChangeTracker.Clear();
                return await VersionConflictAsync(reservationId, request.OrganizationId, cancellationToken);
            }
            catch (Exception exception) when (IsRetryable(exception))
            {
                dbContext.ChangeTracker.Clear();
                return await ReevaluateConflictAsync(reservationId, request, cancellationToken);
            }
        }

        throw new InvalidOperationException("Reservation session start retry loop terminated unexpectedly.");
    }

    private async Task<ReservationSessionStartResult> ExecuteAttemptAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        bool actorCanApproveComp,
        StartReservationSessionRequest request,
        Action<SessionStartStage> onCommittedStage,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            return await StageAndSaveAsync(
                reservationId,
                actorStaffUserId,
                actorCanApproveComp,
                request,
                onCommittedStage,
                cancellationToken);
        }

        await using var transaction = await dbContext.Database.BeginTransactionAsync(
            IsolationLevel.Serializable,
            cancellationToken);
        var result = await StageAndSaveAsync(
            reservationId,
            actorStaffUserId,
            actorCanApproveComp,
            request,
            onCommittedStage,
            cancellationToken);

        if (result.Succeeded)
        {
            await transaction.CommitAsync(cancellationToken);
        }
        else
        {
            await transaction.RollbackAsync(cancellationToken);
            dbContext.ChangeTracker.Clear();
        }

        return result;
    }

    private async Task<ReservationSessionStartResult> StageAndSaveAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        bool actorCanApproveComp,
        StartReservationSessionRequest request,
        Action<SessionStartStage> onCommittedStage,
        CancellationToken cancellationToken)
    {
        var reservation = await dbContext.Reservations.SingleOrDefaultAsync(
            candidate => candidate.ReservationId == reservationId &&
                candidate.OrganizationId == request.OrganizationId,
            cancellationToken);
        if (reservation is null)
        {
            return ReservationSessionStartResult.Missing(
                ReservationErrorCodeNames.NotFound,
                "Reservation was not found.");
        }

        var sessionRequest = CreateSessionRequest(reservation, request);
        var replay = await TryReplayAsync(reservation, request, cancellationToken);
        if (replay is not null)
        {
            return replay;
        }

        // Сессия уже запущена — это именно StartedSessionId, а не состояние «посажен».
        //
        // Раньше заслон ловил и Seated, и отметка прихода закрывала дверь к запуску: оператор отмечал, что
        // человек пришёл, и больше не мог начать ему сессию с той же брони — бронь и сессия теряли связь.
        // «Пришёл» и «сел за машину» — разные события, и между ними человек платит или ждёт.
        if (reservation.StartedSessionId is not null)
        {
            return ReservationSessionStartResult.RequestConflict(
                ReservationErrorCodeNames.AlreadyStarted,
                "Reservation already started a session.",
                reservation.Version);
        }

        if (reservation.Version != request.ExpectedVersion)
        {
            return ReservationSessionStartResult.RequestConflict(
                CommonErrorCodeNames.VersionConflict,
                "Reservation changed since it was loaded.",
                reservation.Version);
        }

        // Seated тоже годится: это отмеченный приход без запущенной сессии, а посадка сама служит
        // подтверждением клуба (см. SeatAsync).
        if (reservation.State != ReservationStateNames.Confirmed &&
            reservation.State != ReservationStateNames.Seated)
        {
            return ReservationSessionStartResult.RequestConflict(
                ReservationErrorCodeNames.ConfirmationRequired,
                "Reservation must be confirmed before a session can start.",
                reservation.Version);
        }

        var now = timeProvider.GetUtcNow();
        if (now >= reservation.EndsAtUtc)
        {
            return ReservationSessionStartResult.RequestConflict(
                ReservationErrorCodeNames.Expired,
                "Reservation has expired.",
                reservation.Version);
        }

        if (reservation.SeatId is null)
        {
            return ReservationSessionStartResult.RequestConflict(
                SessionErrorCodeNames.SeatUnavailable,
                "Reservation has no assigned seat.",
                reservation.Version);
        }

        if (reservation.PlayerAccountId is null && RequiresPlayer(request))
        {
            return ReservationSessionStartResult.Invalid(
                PosErrorCodeNames.PlayerRequiredForWallet,
                "The selected billing mode requires a linked player.");
        }

        if (InvalidLinkedPlayerBillingChoice(reservation, request) is { } billingChoiceError)
        {
            return ReservationSessionStartResult.Invalid(
                SessionErrorCodeNames.StartInvalid,
                billingChoiceError);
        }

        // Замороженные под бронь деньги возвращаются в баланс до проверки оплаты: ими человек и платит
        // за игру, а дальше сессию считает обычный биллинг (иначе списание было бы двойным). Отказ ниже
        // откатывает транзакцию вместе с этим снятием.
        await ReservationHold.ReleaseAsync(
            dbContext, reservation.ReservationId, ReservationHoldCauses.Seated, now, cancellationToken);
        await dbContext.SaveChangesAsync(cancellationToken);

        var stage = await sessionStartWorkflow.StageAsync(
            reservation.BranchId,
            actorStaffUserId,
            sessionRequest,
            actorCanApproveComp,
            // Человек пришёл на забронированное время — и это не «посадил оператор»: в отчётах и
            // в будущей аналитике брони это разные события.
            SessionOriginNames.Reservation,
            cancellationToken);
        if (!stage.Result.Succeeded || stage.Result.Response is null)
        {
            return MapWorkflowFailure(stage.Result, reservation.Version);
        }

        StampCoordinatorRequestHash(reservation, sessionRequest, request);

        reservation.State = ReservationStateNames.Seated;
        // Первая отметка прихода сильнее: человек пришёл тогда, когда пришёл, а не тогда, когда
        // до него дошли руки. Это же время читает разбор неявок.
        reservation.SeatedAtUtc ??= now;
        reservation.StartedSessionId = stage.Result.Response.Session.SessionId;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = now;
        reservation.Version += 1;

        auditRecordStager.Stage(new AuditRecordWriteRequest(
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
                ReservationId = reservation.ReservationId,
                SessionId = stage.Result.Response.Session.SessionId,
                reservation.SeatId,
                reservation.PlayerAccountId,
                request.ExpectedVersion,
                ReservationVersion = reservation.Version,
                request.IdempotencyKey,
                request.TariffRuleVersionId,
                request.DurationMode,
                request.DurationMinutes,
                request.BillingMode,
                request.TariffVersionId,
                request.PlayerPackageId,
                request.IsComp,
                request.CompReason
            })));

        await dbContext.SaveChangesAsync(cancellationToken);
        var response = new StartReservationSessionResponse(
            await ProjectAsync(reservation, cancellationToken),
            stage.Result.Response);
        onCommittedStage(stage);
        return ReservationSessionStartResult.Ok(response);
    }

    private async Task<ReservationSessionStartResult?> TryReplayAsync(
        ReservationEntity reservation,
        StartReservationSessionRequest request,
        CancellationToken cancellationToken)
    {
        var sessionRequest = CreateSessionRequest(reservation, request);
        var keyHash = IdempotencyRules.HashKey(sessionRequest.IdempotencyKey);
        var existing = await dbContext.SessionCommandIdempotency
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate => candidate.OrganizationId == reservation.OrganizationId &&
                    candidate.BranchId == reservation.BranchId &&
                    candidate.Operation == "start" &&
                    candidate.IdempotencyKeyHash == keyHash,
                cancellationToken);
        if (existing is null)
        {
            return null;
        }

        var requestHash = HashCoordinatorRequest(reservation.ReservationId, request);
        if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
        {
            return ReservationSessionStartResult.RequestConflict(
                CommonErrorCodeNames.IdempotencyConflict,
                "Idempotency key was already used for a different request.",
                reservation.Version);
        }

        var sessionResponse = JsonSerializer.Deserialize<SessionCommandResponse>(
            existing.ResponseJson,
            JsonSerializerOptions.Web);
        if (sessionResponse is null ||
            reservation.StartedSessionId != sessionResponse.Session.SessionId)
        {
            return ReservationSessionStartResult.RequestConflict(
                CommonErrorCodeNames.IdempotencyConflict,
                "Stored idempotent response does not match this reservation.",
                reservation.Version);
        }

        return ReservationSessionStartResult.Ok(new StartReservationSessionResponse(
            await ProjectAsync(reservation, cancellationToken),
            sessionResponse));
    }

    private void StampCoordinatorRequestHash(
        ReservationEntity reservation,
        StartGuestSessionRequest sessionRequest,
        StartReservationSessionRequest request)
    {
        var keyHash = IdempotencyRules.HashKey(sessionRequest.IdempotencyKey);
        var record = dbContext.SessionCommandIdempotency.Local.SingleOrDefault(
            candidate => candidate.OrganizationId == reservation.OrganizationId &&
                candidate.BranchId == reservation.BranchId &&
                candidate.Operation == "start" &&
                candidate.IdempotencyKeyHash == keyHash);
        if (record is null)
        {
            throw new InvalidOperationException(
                "Session start workflow did not stage its idempotency record.");
        }

        record.RequestHash = HashCoordinatorRequest(reservation.ReservationId, request);
    }

    private static string HashCoordinatorRequest(
        Guid reservationId,
        StartReservationSessionRequest request) =>
        IdempotencyRules.HashRequest(new ReservationSessionCommandIdentity(reservationId, request));

    private static StartGuestSessionRequest CreateSessionRequest(
        ReservationEntity reservation,
        StartReservationSessionRequest request) =>
        new(
            reservation.OrganizationId,
            reservation.SeatId ?? Guid.Empty,
            request.TariffRuleVersionId,
            $"reservation:{reservation.ReservationId:D}:{request.IdempotencyKey}",
            request.DurationMode,
            request.DurationMinutes,
            reservation.PlayerAccountId,
            request.BillingMode,
            request.TariffVersionId,
            request.PlayerPackageId,
            request.IsComp,
            request.CompReason,
            request.ExpectedChargeMinorUnits);

    // Гость без аккаунта платит наличными (prepaid_cash) — игрока этот режим не требует.
    private static bool RequiresPlayer(StartReservationSessionRequest request) =>
        (!string.IsNullOrWhiteSpace(request.BillingMode) && request.BillingMode.Trim() != BillingModeNames.PrepaidCash)
        || request.PlayerPackageId is not null;

    private static string? InvalidLinkedPlayerBillingChoice(
        ReservationEntity reservation,
        StartReservationSessionRequest request)
    {
        if (reservation.PlayerAccountId is null)
        {
            return null;
        }

        var billingMode = request.BillingMode.Trim();
        if (!request.IsComp && billingMode.Length == 0)
        {
            return "A linked player requires a billing mode.";
        }

        if (billingMode == BillingModeNames.Package && request.PlayerPackageId is null)
        {
            return "Package billing requires a player package.";
        }

        if (billingMode != BillingModeNames.Package && request.PlayerPackageId is not null)
        {
            return "A player package can only be used with package billing.";
        }

        return null;
    }

    private static ReservationSessionStartResult MapWorkflowFailure(
        SessionCommandServiceResult failure,
        int currentVersion)
    {
        var error = failure.Error ?? "Session could not be started.";
        if (error.Contains("seat", StringComparison.OrdinalIgnoreCase) ||
            error.Contains("device", StringComparison.OrdinalIgnoreCase))
        {
            return ReservationSessionStartResult.RequestConflict(
                SessionErrorCodeNames.SeatUnavailable,
                error,
                currentVersion);
        }

        if (error.Contains("open shift", StringComparison.OrdinalIgnoreCase))
        {
            return ReservationSessionStartResult.Invalid(ShiftErrorCodeNames.OpenShiftRequired, error);
        }

        if (error.Contains("insufficient", StringComparison.OrdinalIgnoreCase))
        {
            return ReservationSessionStartResult.Invalid(BillingErrorCodeNames.InsufficientFunds, error);
        }

        if (error.Contains("player account", StringComparison.OrdinalIgnoreCase))
        {
            return ReservationSessionStartResult.Invalid(PosErrorCodeNames.PlayerRequiredForWallet, error);
        }

        return failure.Conflict
            ? ReservationSessionStartResult.RequestConflict(
                failure.Code ?? SessionErrorCodeNames.StartConflict,
                error,
                failure.CurrentVersion ?? currentVersion,
                failure.PlanLimit)
            : ReservationSessionStartResult.Invalid(
                failure.Code ?? SessionErrorCodeNames.StartInvalid,
                error);
    }

    private Task<ReservationDto> ProjectAsync(
        ReservationEntity reservation,
        CancellationToken cancellationToken) =>
        ReservationProjection.ProjectOneAsync(dbContext, reservation, cancellationToken);

    private async Task<ReservationSessionStartResult> VersionConflictAsync(
        Guid reservationId,
        Guid organizationId,
        CancellationToken cancellationToken)
    {
        var version = await dbContext.Reservations.AsNoTracking()
            .Where(candidate => candidate.ReservationId == reservationId &&
                candidate.OrganizationId == organizationId)
            .Select(candidate => (int?)candidate.Version)
            .SingleOrDefaultAsync(cancellationToken);
        return version is null
            ? ReservationSessionStartResult.Missing(ReservationErrorCodeNames.NotFound, "Reservation was not found.")
            : ReservationSessionStartResult.RequestConflict(
                CommonErrorCodeNames.VersionConflict,
                "Reservation changed since it was loaded.",
                version);
    }

    private async Task<ReservationSessionStartResult> ReevaluateConflictAsync(
        Guid reservationId,
        StartReservationSessionRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await dbContext.Reservations.AsNoTracking().SingleOrDefaultAsync(
            candidate => candidate.ReservationId == reservationId &&
                candidate.OrganizationId == request.OrganizationId,
            cancellationToken);
        if (reservation is null)
        {
            return ReservationSessionStartResult.Missing(
                ReservationErrorCodeNames.NotFound,
                "Reservation was not found.");
        }

        var replay = await TryReplayAsync(reservation, request, cancellationToken);
        return replay ?? (reservation.StartedSessionId is not null
            ? ReservationSessionStartResult.RequestConflict(
                ReservationErrorCodeNames.AlreadyStarted,
                "Reservation already started a session.",
                reservation.Version)
            : ReservationSessionStartResult.RequestConflict(
                SessionErrorCodeNames.SeatUnavailable,
                "Seat already has an active session.",
                reservation.Version));
    }

    private static bool IsRetryable(Exception exception)
    {
        var postgres = FindPostgresException(exception);
        return postgres?.SqlState is PostgresErrorCodes.SerializationFailure or
            PostgresErrorCodes.DeadlockDetected or
            PostgresErrorCodes.UniqueViolation;
    }

    private static PostgresException? FindPostgresException(Exception exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is PostgresException postgres)
            {
                return postgres;
            }
        }

        return null;
    }

    private sealed record ReservationSessionCommandIdentity(
        Guid ReservationId,
        StartReservationSessionRequest Request);
}
