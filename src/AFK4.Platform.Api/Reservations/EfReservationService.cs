using System.Data;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Branches;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Tariffs;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reservations;

public sealed class EfReservationService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    // Нужен единственному действию — отметке неявки, которой положено попасть в кассовую смену.
    // Необязателен намеренно: сорок мест, где сервис создаётся в тестах, не имеют к смене
    // отношения, а отсутствие смены — законный ответ и в бою («клуб в этот момент был закрыт»).
    IOpenShiftResolver? openShiftResolver = null,
    // Необязателен по той же причине, что и резолвер смены: сорок мест, где сервис создаётся в
    // тестах, к живому экрану стойки отношения не имеют. В бою его подставляет DI.
    IReservationChangeNotifier? reservationNotifier = null)
{
    private const int DefaultLimit = 40;
    private const int MaxLimit = 100;

    private static readonly string[] ActiveReservationStates =
    [
        ReservationStateNames.Pending,
        ReservationStateNames.Confirmed
    ];


    public async Task<ReservationSearchResultDto> SearchAsync(
        Guid organizationId,
        Guid branchId,
        ReservationSearchQuery query,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var (fromUtc, toUtc) = NormalizeRange(query.FromUtc, query.ToUtc, now);
        var limit = NormalizeLimit(query.Limit);

        var reservationsQuery = dbContext.Reservations
            .AsNoTracking()
            .Where(reservation =>
                reservation.OrganizationId == organizationId &&
                reservation.BranchId == branchId &&
                reservation.StartsAtUtc <= toUtc &&
                reservation.EndsAtUtc >= fromUtc);

        if (!string.IsNullOrWhiteSpace(query.State))
        {
            reservationsQuery = reservationsQuery.Where(reservation => reservation.State == query.State);
        }

        if (!string.IsNullOrWhiteSpace(query.Source))
        {
            reservationsQuery = reservationsQuery.Where(reservation => reservation.Source == query.Source);
        }

        if (query.PlayerAccountId is Guid playerAccountId)
        {
            reservationsQuery = reservationsQuery.Where(reservation => reservation.PlayerAccountId == playerAccountId);
        }

        var reservations = await reservationsQuery
            .OrderBy(reservation => reservation.StartsAtUtc)
            .ThenBy(reservation => reservation.CreatedAtUtc)
            .Take(limit)
            .ToListAsync(cancellationToken);

        return new ReservationSearchResultDto(
            await ProjectAsync(reservations, cancellationToken),
            limit);
    }

    /// <summary>
    /// Места, на которые бронь в окне [<paramref name="startsAtUtc"/>, <paramref name="endsAtUtc"/>)
    /// встанет без конфликта. Правило то же, по которому создание и перенос брони её принимают:
    /// список, посчитанный иначе, обещал бы то, что сервер отклонит, или прятал бы то, что примет.
    /// <paramref name="excludedReservationId"/> — сама переносимая бронь: своё место она не занимает.
    /// </summary>
    public async Task<ReservationSeatAvailabilityDto> FindFreeSeatsAsync(
        Guid organizationId,
        Guid branchId,
        DateTimeOffset startsAtUtc,
        DateTimeOffset endsAtUtc,
        Guid? excludedReservationId,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();

        var reservedSeatIds = OverlappingReservations(
                organizationId, branchId, startsAtUtc, endsAtUtc, excludedReservationId)
            .Where(reservation => reservation.SeatId != null)
            .Select(reservation => reservation.SeatId!.Value);
        var busySeatIds = SeatOccupancy
            .BlockingSessions(dbContext.Sessions.AsNoTracking(), organizationId, branchId, startsAtUtc, endsAtUtc, now)
            .Select(session => session.SeatId);

        var withoutKiosk = BranchCapacity.SeatsWithoutKiosk(dbContext, organizationId, branchId);

        var freeSeatIds = await dbContext.Seats
            .AsNoTracking()
            .Where(seat =>
                seat.OrganizationId == organizationId &&
                seat.BranchId == branchId &&
                !reservedSeatIds.Contains(seat.SeatId) &&
                !busySeatIds.Contains(seat.SeatId) &&
                !withoutKiosk.Contains(seat.SeatId))
            .Select(seat => seat.SeatId)
            .ToListAsync(cancellationToken);

        return new ReservationSeatAvailabilityDto(startsAtUtc, endsAtUtc, freeSeatIds);
    }

    public async Task<ReservationServiceResult<ReservationDto>> CreateAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreateReservationRequest request,
        CancellationToken cancellationToken)
    {
        var validation = await ValidateReservationShapeAsync(
            request.OrganizationId,
            branchId,
            request.PlayerAccountId,
            request.SeatId,
            request.CustomerName,
            request.StartsAtUtc,
            request.DurationMinutes,
            request.Source,
            cancellationToken);
        if (validation is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(validation);
        }

        var now = timeProvider.GetUtcNow();
        var endsAtUtc = request.StartsAtUtc.AddMinutes(request.DurationMinutes);
        var conflict = await FindConflictAsync(
            request.OrganizationId,
            branchId,
            request.SeatId,
            request.StartsAtUtc,
            endsAtUtc,
            excludedReservationId: null,
            cancellationToken);
        if (conflict is not null)
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(conflict.Value.Message, conflict.Value.Code);
        }

        var source = NormalizeSource(request.Source);
        var waitsForAnswer = source == ReservationSourceNames.Online;
        var reservation = new ReservationEntity
        {
            ReservationId = Guid.NewGuid(),
            OrganizationId = request.OrganizationId,
            BranchId = branchId,
            PlayerAccountId = request.PlayerAccountId,
            SeatId = request.SeatId,
            CustomerName = request.CustomerName.Trim(),
            PhoneNumber = NormalizeNullable(request.PhoneNumber),
            StartsAtUtc = request.StartsAtUtc,
            EndsAtUtc = endsAtUtc,
            State = waitsForAnswer
                ? ReservationStateNames.Pending
                : ReservationStateNames.Confirmed,
            RespondByUtc = waitsForAnswer
                ? await ResolveRespondByAsync(
                    request.OrganizationId, branchId, request.StartsAtUtc, now, cancellationToken)
                : null,
            ConfirmedAtUtc = waitsForAnswer ? null : now,
            Source = source,
            Note = NormalizeText(request.Note),
            CreatedByStaffUserId = actorStaffUserId,
            UpdatedByStaffUserId = actorStaffUserId,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            CancelReason = string.Empty
        };

        dbContext.Reservations.Add(reservation);
        await dbContext.SaveChangesAsync(cancellationToken);

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    public async Task<CreateReservationGroupResult> CreateGroupAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreateReservationGroupRequest request,
        CancellationToken cancellationToken)
    {
        var seatIds = (request.SeatIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        if (seatIds.Count == 0)
        {
            return CreateReservationGroupResult.Invalid("At least one seat is required for a group reservation.");
        }

        var endsAtUtc = request.StartsAtUtc.AddMinutes(request.DurationMinutes);

        // Validate the shared shape against every seat (seat exists & belongs to the branch, time/source ok).
        foreach (var seatId in seatIds)
        {
            var validation = await ValidateReservationShapeAsync(
                request.OrganizationId,
                branchId,
                request.PlayerAccountId,
                seatId,
                request.CustomerName,
                request.StartsAtUtc,
                request.DurationMinutes,
                request.Source,
                cancellationToken);
            if (validation is not null)
            {
                return CreateReservationGroupResult.Invalid(validation);
            }
        }

        // All-or-nothing: a group is one booking, so any taken seat (active reservation OR blocking
        // session) rejects the whole group. Report every conflicting seat so the UI can adjust.
        var conflicts = new List<ReservationGroupConflictDto>();
        foreach (var seatId in seatIds)
        {
            var conflict = await FindConflictAsync(
                request.OrganizationId,
                branchId,
                seatId,
                request.StartsAtUtc,
                endsAtUtc,
                excludedReservationId: null,
                cancellationToken);
            if (conflict is not null)
            {
                conflicts.Add(new ReservationGroupConflictDto(seatId, conflict.Value.Message));
            }
        }
        if (conflicts.Count > 0)
        {
            return CreateReservationGroupResult.Conflict(new ReservationGroupResultDto(null, [], conflicts));
        }

        var now = timeProvider.GetUtcNow();
        var source = NormalizeSource(request.Source);
        var waitsForAnswer = source == ReservationSourceNames.Online;
        var state = waitsForAnswer
            ? ReservationStateNames.Pending
            : ReservationStateNames.Confirmed;
        // Обещание одно на всю компанию: срок считается один раз и ставится каждому месту группы.
        DateTimeOffset? respondByUtc = waitsForAnswer
            ? await ResolveRespondByAsync(
                request.OrganizationId, branchId, request.StartsAtUtc, now, cancellationToken)
            : null;
        var groupId = Guid.NewGuid();
        var customerName = request.CustomerName.Trim();
        var phoneNumber = NormalizeNullable(request.PhoneNumber);
        var note = NormalizeText(request.Note);

        var reservations = seatIds.Select(seatId => new ReservationEntity
        {
            ReservationId = Guid.NewGuid(),
            OrganizationId = request.OrganizationId,
            BranchId = branchId,
            ReservationGroupId = groupId,
            PlayerAccountId = request.PlayerAccountId,
            SeatId = seatId,
            CustomerName = customerName,
            PhoneNumber = phoneNumber,
            StartsAtUtc = request.StartsAtUtc,
            EndsAtUtc = endsAtUtc,
            State = state,
            RespondByUtc = respondByUtc,
            ConfirmedAtUtc = waitsForAnswer ? null : now,
            Source = source,
            Note = note,
            CreatedByStaffUserId = actorStaffUserId,
            UpdatedByStaffUserId = actorStaffUserId,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            CancelReason = string.Empty
        }).ToList();

        dbContext.Reservations.AddRange(reservations);
        await dbContext.SaveChangesAsync(cancellationToken);

        var dtos = await ProjectAsync(reservations, cancellationToken);
        return CreateReservationGroupResult.Created(new ReservationGroupResultDto(groupId, dtos, []));
    }

    public Task<ReservationServiceResult<ReservationDto>> UpdateAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        UpdateReservationRequest request,
        CancellationToken cancellationToken) =>
        // Сдвиг брони с предоплатой пишет и бронь, и заморозку денег: одной транзакцией.
        ExecuteBookingAsync(
            () => UpdateCoreAsync(reservationId, actorStaffUserId, request, cancellationToken),
            () => ChangedSinceLoaded<ReservationDto>(),
            cancellationToken);

    private async Task<ReservationServiceResult<ReservationDto>> UpdateCoreAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        UpdateReservationRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        var versionConflict = GuardVersion(reservation, request.ExpectedVersion);
        if (versionConflict is not null)
        {
            return versionConflict;
        }

        if (!CanChange(reservation))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending or confirmed reservations can be changed.", ReservationErrorCodeNames.NotChangeable);
        }

        var nextCustomerName = string.IsNullOrWhiteSpace(request.CustomerName)
            ? reservation.CustomerName
            : request.CustomerName.Trim();
        var nextStartsAtUtc = request.StartsAtUtc ?? reservation.StartsAtUtc;
        var nextDurationMinutes = request.DurationMinutes ?? DurationMinutes(reservation);
        var nextSeatId = request.SeatId ?? reservation.SeatId;
        var nextPlayerAccountId = request.PlayerAccountId ?? reservation.PlayerAccountId;
        var nextSource = string.IsNullOrWhiteSpace(request.Source)
            ? reservation.Source
            : NormalizeSource(request.Source);
        var nextPhoneNumber = request.PhoneNumber is null
            ? reservation.PhoneNumber
            : NormalizeNullable(request.PhoneNumber);
        var nextNote = request.Note is null
            ? reservation.Note
            : NormalizeText(request.Note);
        var nextEndsAtUtc = nextStartsAtUtc.AddMinutes(nextDurationMinutes);

        if (nextPlayerAccountId == reservation.PlayerAccountId &&
            nextSeatId == reservation.SeatId &&
            string.Equals(nextCustomerName, reservation.CustomerName, StringComparison.Ordinal) &&
            string.Equals(nextPhoneNumber, reservation.PhoneNumber, StringComparison.Ordinal) &&
            nextStartsAtUtc == reservation.StartsAtUtc &&
            nextEndsAtUtc == reservation.EndsAtUtc &&
            string.Equals(nextSource, reservation.Source, StringComparison.Ordinal) &&
            string.Equals(nextNote, reservation.Note, StringComparison.Ordinal))
        {
            return ReservationServiceResult<ReservationDto>.Ok(
                (await ProjectAsync([reservation], cancellationToken))[0]);
        }

        var validation = await ValidateReservationShapeAsync(
            request.OrganizationId,
            reservation.BranchId,
            nextPlayerAccountId,
            nextSeatId,
            nextCustomerName,
            nextStartsAtUtc,
            nextDurationMinutes,
            nextSource,
            cancellationToken);
        if (validation is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(validation);
        }

        var conflict = await FindConflictAsync(
            request.OrganizationId,
            reservation.BranchId,
            nextSeatId,
            nextStartsAtUtc,
            nextEndsAtUtc,
            reservation.ReservationId,
            cancellationToken);
        if (conflict is not null)
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(conflict.Value.Message, conflict.Value.Code);
        }

        // Бронь из приложения держит деньги игрока под свою цену. Другое время или длительность —
        // другая цена: заморозка едет вместе с бронью, как при переносе самим игроком.
        if (reservation.EstimatedCostMinorUnits is { } heldAmount &&
            reservation.PlayerAccountId is { } holder &&
            (nextStartsAtUtc != reservation.StartsAtUtc || nextEndsAtUtc != reservation.EndsAtUtc))
        {
            var holdError = await RepriceHoldAsync(
                reservation, holder, heldAmount, nextStartsAtUtc, nextDurationMinutes, cancellationToken);
            if (holdError is not null)
            {
                return ReservationServiceResult<ReservationDto>.Invalid(holdError);
            }
        }

        reservation.PlayerAccountId = nextPlayerAccountId;
        reservation.SeatId = nextSeatId;
        reservation.CustomerName = nextCustomerName;
        reservation.PhoneNumber = nextPhoneNumber;
        reservation.StartsAtUtc = nextStartsAtUtc;
        reservation.EndsAtUtc = nextEndsAtUtc;
        // Бронь передвинули на более раннее время — обещание ответа едет вместе с ней: отвечать
        // после начала уже некому.
        if (reservation.RespondByUtc is { } respondByUtc && respondByUtc > nextStartsAtUtc)
        {
            reservation.RespondByUtc = nextStartsAtUtc;
        }

        reservation.Source = nextSource;
        reservation.Note = nextNote;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = timeProvider.GetUtcNow();
        reservation.Version++;

        var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
        if (saveConflict is not null)
        {
            return saveConflict;
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    public async Task<ReservationServiceResult<ReservationDto>> ConfirmAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        ConfirmReservationRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        var versionConflict = GuardVersion(reservation, request.ExpectedVersion);
        if (versionConflict is not null)
        {
            return versionConflict;
        }

        if (reservation.State == ReservationStateNames.Confirmed)
        {
            return ReservationServiceResult<ReservationDto>.Ok(
                (await ProjectAsync([reservation], cancellationToken))[0]);
        }

        if (reservation.State != ReservationStateNames.Pending)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending reservations can be confirmed.", ReservationErrorCodeNames.NotPending);
        }

        var conflict = await FindConflictAsync(
            request.OrganizationId,
            reservation.BranchId,
            reservation.SeatId,
            reservation.StartsAtUtc,
            reservation.EndsAtUtc,
            reservation.ReservationId,
            cancellationToken);
        if (conflict is not null)
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(conflict.Value.Message, conflict.Value.Code);
        }

        var answeredAt = timeProvider.GetUtcNow();
        reservation.State = ReservationStateNames.Confirmed;
        // Когда клуб ответил. Срок в RespondByUtc остаётся как след обещания: он больше ничего
        // не решает, но по нему видно, уложилась стойка в своё слово или нет.
        reservation.ConfirmedAtUtc = answeredAt;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = answeredAt;
        reservation.Version++;
        var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
        if (saveConflict is not null)
        {
            return saveConflict;
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    public async Task<ReservationServiceResult<ReservationDto>> SeatAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        SeatReservationRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        var versionConflict = GuardVersion(reservation, request.ExpectedVersion);
        if (versionConflict is not null)
        {
            return versionConflict;
        }

        if (reservation.State == ReservationStateNames.Seated)
        {
            return ReservationServiceResult<ReservationDto>.Ok(
                (await ProjectAsync([reservation], cancellationToken))[0]);
        }

        if (!CanChange(reservation))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending or confirmed reservations can be seated.", ReservationErrorCodeNames.NotSeatable);
        }

        if (reservation.SeatId is null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Reservation must have a seat before seating.", ReservationErrorCodeNames.SeatRequired);
        }

        var now = timeProvider.GetUtcNow();
        if (await HasBlockingSessionAsync(
            request.OrganizationId,
            reservation.BranchId,
            reservation.SeatId.Value,
            now,
            now.AddMinutes(Math.Max(1, DurationMinutes(reservation))),
            cancellationToken))
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict("Seat has an active, paused, or ending session.", SessionErrorCodeNames.SeatUnavailable);
        }

        if (await BranchCapacity.SeatsWithoutKiosk(dbContext, request.OrganizationId, reservation.BranchId)
            .AnyAsync(id => id == reservation.SeatId.Value, cancellationToken))
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(
                "The kiosk is removed from the PC at this seat: it is not a gaming place.", DeviceCommandErrorCodeNames.KioskRemoved);
        }

        reservation.State = ReservationStateNames.Seated;
        reservation.SeatedAtUtc = now;
        // Посадить — это и есть ответ клуба: заявку, которую никто не подтверждал, стойка приняла
        // тем, что усадила человека за машину. Без этой отметки посаженная заявка выглядела бы
        // «так и не подтверждённой».
        reservation.ConfirmedAtUtc ??= now;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = now;
        reservation.Version++;
        // Игрок сел — холд снимается, дальше считает обычный биллинг сессии. Оставить холд
        // значит взять деньги дважды: сначала заморозкой, потом настоящим списанием.
        await ReservationHold.ReleaseAsync(
            dbContext, reservation.ReservationId, ReservationHoldCauses.Seated, now, cancellationToken);
        var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
        if (saveConflict is not null)
        {
            return saveConflict;
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    /// <summary>
    /// Клуб отказывает в заявке и говорит почему. Не отмена: игрок ничего не отменял, деньги ему
    /// возвращаются целиком при любых настройках филиала, и в его сетевые числа отказ не идёт.
    /// </summary>
    public async Task<ReservationServiceResult<ReservationDto>> RejectAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        RejectReservationRequest request,
        CancellationToken cancellationToken)
    {
        if (!RejectReasonCodes.IsSupported(request.ReasonCode))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                $"ReasonCode must be one of: {string.Join(", ", RejectReasonCodes.All)}.",
                ReservationErrorCodeNames.RejectReasonUnsupported);
        }

        var note = NormalizeNullable(request.Note);

        // Код «своими словами» без слов — тот же пустой отказ, от которого уходили: игрок снова
        // не узнаёт причину, а статистика получает мусорную корзину вместо ответа.
        if (request.ReasonCode == RejectReasonCodes.Other && note is null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "A free-form refusal must say what happened.", ReservationErrorCodeNames.RefusalNoteRequired);
        }

        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        if (request.ExpectedVersion is { } expectedVersion
            && GuardVersion(reservation, expectedVersion) is { } versionConflict)
        {
            return versionConflict;
        }

        // Уже отказанная заявка отвечает первым ответом: переписывать причину задним числом
        // значит менять то, что игрок уже прочитал.
        if (reservation.State == ReservationStateNames.Rejected)
        {
            return ReservationServiceResult<ReservationDto>.Ok(
                (await ProjectAsync([reservation], cancellationToken))[0]);
        }

        // Отказывают в заявке, которую ещё не приняли. Подтверждённую бронь клуб отменяет — это
        // другое действие и другой разговор с человеком, которому уже пообещали место.
        if (reservation.State != ReservationStateNames.Pending)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only a request the club has not answered yet can be rejected.",
                ReservationErrorCodeNames.NotRejectable);
        }

        var now = timeProvider.GetUtcNow();

        // Клуб отказал — деньги возвращаются целиком и при любых настройках филиала: удержание
        // платит за неявку игрока, а не за решение клуба.
        await ReservationHold.ReleaseAsync(
            dbContext, reservation.ReservationId, ReservationHoldCauses.Rejected, now, cancellationToken);

        reservation.State = ReservationStateNames.Rejected;
        reservation.RejectedAtUtc = now;
        reservation.RejectReasonCode = request.ReasonCode;
        reservation.RejectReasonNote = note;
        reservation.UpdatedByStaffUserId = actorStaffUserId;
        reservation.UpdatedAtUtc = now;
        reservation.Version++;

        var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
        if (saveConflict is not null)
        {
            return saveConflict;
        }

        await AnnounceAsync(reservation, ReservationChangeKinds.Rejected, now, cancellationToken);

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    /// <summary>
    /// Рассказать стойке о том, что уже случилось. Зовётся только после удачного сохранения:
    /// событие о правке, которой нет в базе, — это спор экрана с базой.
    /// </summary>
    private async Task AnnounceAsync(
        ReservationEntity reservation, string kind, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (reservationNotifier is null)
        {
            return;
        }

        await reservationNotifier.NotifyAsync(
            new ReservationChangedDto(
                reservation.OrganizationId,
                reservation.BranchId,
                reservation.ReservationId,
                reservation.SeatId,
                kind,
                reservation.State,
                reservation.Version,
                reservation.StartsAtUtc,
                now),
            cancellationToken);
    }

    /// <summary>
    /// Администратор говорит «он не приехал». Таймер ждёт положенных филиалу минут и знает только
    /// про брони с замороженными деньгами; человек за стойкой видит пустое место раньше и знает
    /// про бронь без предоплаты то, чего таймер не знает вовсе.
    /// </summary>
    public async Task<ReservationServiceResult<ReservationDto>> MarkNoShowAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        MarkReservationNoShowRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        // Версия проверяется, только если её назвали: повторный клик по уже отмеченной неявке не
        // должен выглядеть конфликтом версий — ответ на него тот же самый результат.
        if (request.ExpectedVersion is { } expectedVersion
            && GuardVersion(reservation, expectedVersion) is { } versionConflict)
        {
            return versionConflict;
        }

        var now = timeProvider.GetUtcNow();
        if (ReservationNoShow.WhyNot(reservation, now) is { } refusal)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(refusal, ReservationErrorCodeNames.NoShowNotAllowed);
        }

        // Уже отмеченная неявка отвечает собой: повторный клик и вторая вкладка — не ошибка
        // стойки, а обычная жизнь, и удерживать за одну неявку дважды нельзя.
        if (reservation.State != ReservationStateNames.NoShow)
        {
            var settings = await BranchBookingSettingsDefaults.ResolveAsync(
                dbContext, reservation.OrganizationId, reservation.BranchId, cancellationToken);

            Guid? shiftId = null;
            if (openShiftResolver is not null)
            {
                var openShift = await openShiftResolver.GetOpenShiftIdAsync(
                    reservation.OrganizationId, reservation.BranchId, cancellationToken);
                shiftId = openShift.Succeeded && openShift.Response != Guid.Empty
                    ? openShift.Response
                    : null;
            }

            await ReservationNoShow.MarkAsync(
                dbContext, reservation, settings, shiftId, actorStaffUserId, now, cancellationToken);

            var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
            if (saveConflict is not null)
            {
                return saveConflict;
            }
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    public async Task<ReservationServiceResult<ReservationDto>> CancelAsync(
        Guid reservationId,
        Guid actorStaffUserId,
        CancelReservationRequest request,
        CancellationToken cancellationToken)
    {
        var reservation = await LoadForWriteAsync(request.OrganizationId, reservationId, cancellationToken);
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        var versionConflict = GuardVersion(reservation, request.ExpectedVersion);
        if (versionConflict is not null)
        {
            return versionConflict;
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Cancel reason is required.", ReservationErrorCodeNames.CancelReasonRequired);
        }

        if (reservation.State is not ReservationStateNames.Pending and not ReservationStateNames.Confirmed and not ReservationStateNames.Cancelled)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending or confirmed reservations can be cancelled.", ReservationErrorCodeNames.NotCancellable);
        }

        if (reservation.State != ReservationStateNames.Cancelled)
        {
            var now = timeProvider.GetUtcNow();
            reservation.State = ReservationStateNames.Cancelled;
            reservation.CancelReason = request.Reason.Trim();
            reservation.CancelledAtUtc = now;
            reservation.UpdatedByStaffUserId = actorStaffUserId;
            reservation.UpdatedAtUtc = now;
            reservation.Version++;
            // Отмена со стойки возвращает деньги так же, как отмена из приложения: игроку всё
            // равно, кто нажал кнопку, а замороженные после отмены деньги он считает списанием.
            await ReservationHold.ReleaseAsync(
                dbContext, reservation.ReservationId, ReservationHoldCauses.Cancelled, now, cancellationToken);
            var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
            if (saveConflict is not null)
            {
                return saveConflict;
            }
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    private static ReservationServiceResult<ReservationDto>? GuardVersion(
        ReservationEntity reservation,
        int expectedVersion) =>
        reservation.Version == expectedVersion
            ? null
            : VersionConflict(reservation.Version);

    private async Task<ReservationServiceResult<ReservationDto>?> SaveMutationAsync(
        ReservationEntity reservation,
        CancellationToken cancellationToken)
    {
        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
            return null;
        }
        catch (DbUpdateConcurrencyException)
        {
            dbContext.ChangeTracker.Clear();
            var currentVersion = await dbContext.Reservations
                .AsNoTracking()
                .Where(candidate => candidate.ReservationId == reservation.ReservationId)
                .Select(candidate => (int?)candidate.Version)
                .SingleOrDefaultAsync(cancellationToken);
            return currentVersion is int version
                ? VersionConflict(version)
                : ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }
    }

    /// <summary>Повторы гонки кончились: бронь меняет кто-то ещё, клиент перечитает и повторит сам.</summary>
    private static ReservationServiceResult<T> ChangedSinceLoaded<T>() =>
        ReservationServiceResult<T>.RequestConflict(
            "Reservation changed since it was loaded.",
            CommonErrorCodeNames.VersionConflict);

    private static ReservationServiceResult<ReservationDto> VersionConflict(int currentVersion) =>
        ReservationServiceResult<ReservationDto>.RequestConflict(
            "Reservation changed since it was loaded.",
            CommonErrorCodeNames.VersionConflict,
            currentVersion);

    /// <summary>Имя на брони из приложения. Безымянного (имя в приложении ещё не спросили) стойка узнаёт
    /// по номеру: отказывать ему в брони не за что, а чинить это отказом он не может.</summary>
    private static string BookingName(PlayerAccountEntity account) =>
        string.IsNullOrWhiteSpace(account.DisplayName) ? account.PhoneNumber ?? string.Empty : account.DisplayName;

    private async Task<string?> ValidateReservationShapeAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        Guid? seatId,
        string customerName,
        DateTimeOffset startsAtUtc,
        int durationMinutes,
        string source,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(customerName))
        {
            return "Customer name is required.";
        }

        if (customerName.Trim().Length > 160)
        {
            return "Customer name is too long.";
        }

        if (durationMinutes <= 0)
        {
            return "Reservation duration must be positive.";
        }

        if (durationMinutes > 24 * 60)
        {
            return "Reservation duration must be 24 hours or less.";
        }

        if (startsAtUtc == default)
        {
            return "Reservation start time is required.";
        }

        if (!IsKnownSource(source))
        {
            return "Reservation source is not supported.";
        }

        if (seatId is not null && !await dbContext.Seats.AnyAsync(
            seat =>
                seat.OrganizationId == organizationId &&
                seat.BranchId == branchId &&
                seat.SeatId == seatId,
            cancellationToken))
        {
            return "Seat was not found in this branch.";
        }

        if (playerAccountId is not null && !await dbContext.PlayerAccounts.AnyAsync(
            player =>
                player.OrganizationId == organizationId &&
                player.HomeBranchId == branchId &&
                player.PlayerAccountId == playerAccountId,
            cancellationToken))
        {
            return "Player account was not found in this branch.";
        }

        return null;
    }

    private async Task<(string Message, string Code)?> FindConflictAsync(
        Guid organizationId,
        Guid branchId,
        Guid? seatId,
        DateTimeOffset startsAtUtc,
        DateTimeOffset endsAtUtc,
        Guid? excludedReservationId,
        CancellationToken cancellationToken)
    {
        if (seatId is null)
        {
            return null;
        }

        // Место, за которым стоит ПК без киоска, не игровое: обещать его нельзя, пока ПК не вернут в зал.
        if (await BranchCapacity.SeatsWithoutKiosk(dbContext, organizationId, branchId).AnyAsync(id => id == seatId.Value, cancellationToken))
        {
            return ("The kiosk is removed from the PC at this seat: it is not a gaming place.", DeviceCommandErrorCodeNames.KioskRemoved);
        }

        var hasReservationConflict = await OverlappingReservations(
                organizationId, branchId, startsAtUtc, endsAtUtc, excludedReservationId)
            .AnyAsync(reservation => reservation.SeatId == seatId, cancellationToken);
        if (hasReservationConflict)
        {
            return ("Seat already has an overlapping active reservation.", ReservationErrorCodeNames.SeatBooked);
        }

        // Правило общее со списком свободных мест и с вместимостью: место с гостем без конца
        // сессии сегодня не закрыто для брони на завтра.
        var hasBlockingSession = await SeatOccupancy
            .BlockingSessions(dbContext.Sessions, organizationId, branchId, startsAtUtc, endsAtUtc, timeProvider.GetUtcNow())
            .AnyAsync(session => session.SeatId == seatId.Value, cancellationToken);
        // Тот же код, что и при старте сессии на занятое место, — это одна и та же причина
        // «место сейчас недоступно» разными словами клиента.
        return hasBlockingSession
            ? ("Seat has an active, paused, or ending session.", SessionErrorCodeNames.SeatUnavailable)
            : null;
    }

    private IQueryable<ReservationEntity> OverlappingReservations(
        Guid organizationId,
        Guid branchId,
        DateTimeOffset startsAtUtc,
        DateTimeOffset endsAtUtc,
        Guid? excludedReservationId) =>
        dbContext.Reservations.Where(reservation =>
            reservation.OrganizationId == organizationId &&
            reservation.BranchId == branchId &&
            reservation.ReservationId != excludedReservationId &&
            ActiveReservationStates.Contains(reservation.State) &&
            reservation.StartsAtUtc < endsAtUtc &&
            reservation.EndsAtUtc > startsAtUtc);

    /// <summary>
    /// Сидит ли кто-то за этой машиной прямо сейчас — вопрос посадки, а не будущего окна: здесь
    /// бессрочная сессия занимает машину всегда, ведь человек за ней ещё сидит.
    /// </summary>
    private async Task<bool> HasBlockingSessionAsync(
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        DateTimeOffset startsAtUtc,
        DateTimeOffset endsAtUtc,
        CancellationToken cancellationToken)
    {
        return await dbContext.Sessions.AnyAsync(
            session =>
                session.OrganizationId == organizationId &&
                session.BranchId == branchId &&
                session.SeatId == seatId &&
                SessionStateNames.Occupying.Contains(session.State) &&
                (session.EndsAtUtc == null || session.EndsAtUtc > startsAtUtc) &&
                session.RequestedAtUtc < endsAtUtc,
            cancellationToken);
    }

    // Есть ли игроку чем платить: кошелёк положительный и долга нет. Само по себе это больше не
    // решает судьбу брони — решает режим приёма у филиала, — но в режиме «подтверждаем сами» это
    // и есть то условие, по которому клуб раньше подтверждал брони молча.
    private async Task<bool> HasSpendableFundsAsync(Guid playerAccountId, CancellationToken cancellationToken)
    {
        var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, playerAccountId, cancellationToken);
        if (summary is null)
        {
            return false;
        }

        return summary.WalletBalance.MinorUnits > 0 && summary.DebtBalance.MinorUnits <= 0;
    }

    private async Task<ReservationEntity?> LoadForWriteAsync(
        Guid organizationId,
        Guid reservationId,
        CancellationToken cancellationToken)
    {
        return await dbContext.Reservations.SingleOrDefaultAsync(
            reservation =>
                reservation.OrganizationId == organizationId &&
                reservation.ReservationId == reservationId,
            cancellationToken);
    }

    private Task<IReadOnlyList<ReservationDto>> ProjectAsync(
        IReadOnlyList<ReservationEntity> reservations,
        CancellationToken cancellationToken) =>
        ReservationProjection.ProjectAsync(dbContext, reservations, cancellationToken);

    private static (DateTimeOffset FromUtc, DateTimeOffset ToUtc) NormalizeRange(
        DateTimeOffset? fromUtc,
        DateTimeOffset? toUtc,
        DateTimeOffset nowUtc)
    {
        var to = toUtc ?? nowUtc.AddDays(1);
        var from = fromUtc ?? new DateTimeOffset(to.UtcDateTime.Date, TimeSpan.Zero);

        return from <= to
            ? (from, to)
            : (to, from);
    }

    private static int NormalizeLimit(int? limit)
    {
        return limit is null or <= 0 ? DefaultLimit : Math.Min(limit.Value, MaxLimit);
    }

    private static string NormalizeSource(string value)
    {
        return string.Equals(value, ReservationSourceNames.Online, StringComparison.OrdinalIgnoreCase)
            ? ReservationSourceNames.Online
            : ReservationSourceNames.Operator;
    }

    private static bool IsKnownSource(string value)
    {
        return string.Equals(value, ReservationSourceNames.Operator, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(value, ReservationSourceNames.Online, StringComparison.OrdinalIgnoreCase);
    }

    private static bool CanChange(ReservationEntity reservation)
    {
        return reservation.State is ReservationStateNames.Pending or ReservationStateNames.Confirmed;
    }

    private static string NormalizeText(string? value)
    {
        return string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim();
    }

    private static string? NormalizeNullable(string? value)
    {
        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    /// <summary>
    /// Докуда клуб обещал ответить на заявку. Обещать ответ позже начала брони нельзя: к этому
    /// времени отвечать уже не на что, и игрок ждал бы того, чего не будет.
    /// </summary>
    private static DateTimeOffset RespondBy(
        DateTimeOffset now,
        DateTimeOffset startsAtUtc,
        int respondWithinMinutes)
    {
        var promised = now.AddMinutes(respondWithinMinutes);
        return promised < startsAtUtc ? promised : startsAtUtc;
    }

    /// <summary>
    /// Срок для заявки, заведённой на стойке: настройки филиала здесь ещё не читались, в отличие
    /// от брони из приложения, где они уже посчитаны для этого игрока.
    /// </summary>
    private async Task<DateTimeOffset> ResolveRespondByAsync(
        Guid organizationId,
        Guid branchId,
        DateTimeOffset startsAtUtc,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var settings = await BranchBookingSettingsDefaults.ResolveAsync(
            dbContext, organizationId, branchId, cancellationToken);
        return RespondBy(now, startsAtUtc, settings.RespondWithinMinutes);
    }

    private static int DurationMinutes(ReservationEntity reservation) => ReservationDuration.Minutes(reservation);

    public Task<ReservationServiceResult<ReservationDto>> CreateOnlineAsync(
        Guid playerAccountId,
        Guid organizationId,
        Guid branchId,
        CreatePlayerReservationRequest request,
        CancellationToken cancellationToken) =>
        ExecuteBookingAsync(
            () => CreateOnlineCoreAsync(playerAccountId, organizationId, branchId, request, cancellationToken),
            () => ReservationServiceResult<ReservationDto>.RequestConflict(BranchCapacity.NoSeatsAvailableCode),
            cancellationToken);

    private async Task<ReservationServiceResult<ReservationDto>> CreateOnlineCoreAsync(
        Guid playerAccountId,
        Guid organizationId,
        Guid branchId,
        CreatePlayerReservationRequest request,
        CancellationToken cancellationToken)
    {
        // Повтор той же попытки — не вторая бронь. Ответ мог потеряться уже после того, как
        // бронь встала и деньги заморозились; без этой проверки второе нажатие занимает ещё одно
        // место и морозит сумму второй раз.
        var attemptHash = IdempotencyHash(request.IdempotencyKey);
        if (attemptHash is not null)
        {
            var already = await dbContext.Reservations
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    candidate => candidate.PlayerAccountId == playerAccountId &&
                        candidate.IdempotencyKeyHash == attemptHash,
                    cancellationToken);
            if (already is not null)
            {
                return ReservationServiceResult<ReservationDto>.Ok(
                    (await ProjectAsync([already], cancellationToken))[0]);
            }
        }

        if (request.StartsAtUtc >= request.EndsAtUtc)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Reservation end time must be after start time.");
        }

        // Compute duration in minutes from the absolute times.
        var durationMinutes = ReservationDuration.RoundedMinutes(request.StartsAtUtc, request.EndsAtUtc);

        // Первым делом — решение клуба о приёме гостей: филиал, закрывший брони из приложения,
        // не должен объяснять игроку ни цену, ни занятость зала.
        var rules = await PlayerBookingRules.EvaluateAsync(
            dbContext, organizationId, branchId, playerAccountId, timeProvider.GetUtcNow(), cancellationToken);
        if (!rules.AcceptsBookings)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(PlayerBookingRules.BookingDisabledCode);
        }

        // Load the player's display name and phone for the reservation record.
        var account = await dbContext.PlayerAccounts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                player =>
                    player.OrganizationId == organizationId &&
                    player.HomeBranchId == branchId &&
                    player.PlayerAccountId == playerAccountId,
                cancellationToken);

        if (account is null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Player account was not found in this branch.");
        }

        var validation = await ValidateReservationShapeAsync(
            organizationId,
            branchId,
            playerAccountId,
            request.SeatId,
            BookingName(account),
            request.StartsAtUtc,
            durationMinutes,
            ReservationSourceNames.Online,
            cancellationToken);

        if (validation is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(validation);
        }

        var endsAtUtc = request.StartsAtUtc.AddMinutes(durationMinutes);
        if (!rules.IsOpenFor(request.StartsAtUtc, endsAtUtc))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(PlayerBookingRules.OutsideWorkingHoursCode);
        }

        var conflict = await FindConflictAsync(
            organizationId,
            branchId,
            request.SeatId,
            request.StartsAtUtc,
            endsAtUtc,
            excludedReservationId: null,
            cancellationToken);

        if (conflict is not null)
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(conflict.Value.Message, conflict.Value.Code);
        }

        // Свободные машины считаются раньше денег: сказать «не хватает средств» про вечер, на
        // который в зале всё равно нет мест, — это отправить игрока пополнять кошелёк впустую.
        if (!await BranchCapacity.HasRoomForAsync(
            dbContext, organizationId, branchId, request.StartsAtUtc, endsAtUtc, 1,
            timeProvider.GetUtcNow(), cancellationToken))
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(
                BranchCapacity.NoSeatsAvailableCode);
        }

        // Потолок броней у новичка считается после зала: сказать «броней хватит» про вечер, на
        // который всё равно нет мест, — это отказ не по той причине.
        if (!rules.HasRoomForOneMoreBooking)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                PlayerBookingRules.ActiveReservationLimitCode);
        }

        var now = timeProvider.GetUtcNow();

        var pricing = await PriceOnlineBookingAsync(
            organizationId, branchId, request.TariffVersionId, durationMinutes, request.StartsAtUtc, now,
            cancellationToken);
        if (pricing.Error is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(pricing.Error);
        }

        var tariffVersion = pricing.TariffVersion;
        var estimate = pricing.Estimate;

        // Клуб просит незнакомого гостя заплатить вперёд. Без выбранного тарифа замораживать
        // нечего, поэтому такая бронь отклоняется, а не висит «в ожидании».
        if (rules.PrepaymentRequired && estimate is null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                PlayerBookingRules.PrepaymentRequiredCode);
        }

        // Бронь с выбранным тарифом сразу замораживает деньги: слот занят, значит и сумма должна
        // быть занята — иначе к моменту прихода игрока её потратят в баре или на другой брони.
        // Не хватает денег — бронь отклоняется, а не висит «в ожидании»: «бронь только с деньгами»
        // (решение владельца 2026-06-18). Бронь без тарифа считают на стойке, там всё как раньше.
        LedgerEntryEntity? hold = null;
        if (estimate is not null)
        {
            var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(
                dbContext, playerAccountId, cancellationToken);
            var available = wallet?.WalletBalance.MinorUnits ?? 0;
            if (available < estimate.AmountMinorUnits)
            {
                return ReservationServiceResult<ReservationDto>.Invalid(BillingErrorCodeNames.InsufficientFunds);
            }
        }

        // Подтверждает бронь клуб, а не код. В режиме «смотрит администратор» заявка ждёт стойку
        // даже с замороженными деньгами: клуб так решил, и деньги этого решения не отменяют.
        // В режиме «подтверждаем сами» действует прежнее правило — «свободный слот и есть чем
        // платить», где замороженные деньги ответ более сильный, чем положительный баланс.
        var autoConfirm = rules.ConfirmsWithoutOperator
            && (estimate is not null || await HasSpendableFundsAsync(playerAccountId, cancellationToken));
        var reservation = new ReservationEntity
        {
            ReservationId = Guid.NewGuid(),
            OrganizationId = organizationId,
            BranchId = branchId,
            PlayerAccountId = playerAccountId,
            SeatId = request.SeatId,
            CustomerName = BookingName(account),
            PhoneNumber = account.PhoneNumber,
            StartsAtUtc = request.StartsAtUtc,
            EndsAtUtc = endsAtUtc,
            State = autoConfirm
                ? ReservationStateNames.Confirmed
                : ReservationStateNames.Pending,
            // Заявка, которую смотрит стойка, несёт срок ответа: по нему идёт обратный отсчёт у
            // игрока и таймер у администратора, и по нему же заявка снимается, если клуб промолчал.
            RespondByUtc = autoConfirm
                ? null
                : RespondBy(now, request.StartsAtUtc, rules.Settings.RespondWithinMinutes),
            ConfirmedAtUtc = autoConfirm ? now : null,
            Source = ReservationSourceNames.Online,
            Note = NormalizeText(request.Note),
            // Guid.Empty = self-service sentinel; no staff actor for online bookings.
            CreatedByStaffUserId = Guid.Empty,
            UpdatedByStaffUserId = Guid.Empty,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            CancelReason = string.Empty,
            TariffVersionId = tariffVersion?.TariffVersionId,
            EstimatedCostMinorUnits = estimate?.AmountMinorUnits,
            CurrencyCode = estimate?.CurrencyCode,
            IdempotencyKeyHash = attemptHash
        };

        dbContext.Reservations.Add(reservation);
        if (estimate is not null)
        {
            hold = ReservationHold.Create(reservation, estimate.AmountMinorUnits, estimate.CurrencyCode, now);
            dbContext.LedgerEntries.Add(hold);
        }

        // Бронь и холд сохраняются одним разом: бронь без замороженных денег — это занятый слот
        // без обеспечения, а холд без брони — деньги, которые некому вернуть.
        await dbContext.SaveChangesAsync(cancellationToken);

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    public Task<ReservationServiceResult<ReservationDto>> CancelOnlineAsync(
        Guid reservationId,
        Guid playerAccountId,
        CancellationToken cancellationToken) =>
        ExecuteBookingAsync(
            () => CancelOnlineCoreAsync(reservationId, playerAccountId, cancellationToken),
            () => ChangedSinceLoaded<ReservationDto>(),
            cancellationToken);

    private async Task<ReservationServiceResult<ReservationDto>> CancelOnlineCoreAsync(
        Guid reservationId,
        Guid playerAccountId,
        CancellationToken cancellationToken)
    {
        var reservation = await dbContext.Reservations
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.ReservationId == reservationId &&
                    candidate.PlayerAccountId == playerAccountId,
                cancellationToken);

        // Return NotFound (not Forbidden) to avoid existence disclosure.
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing(
                "Reservation was not found.");
        }

        if (reservation.State is not ReservationStateNames.Pending and not ReservationStateNames.Confirmed and not ReservationStateNames.Cancelled)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending or confirmed reservations can be cancelled.",
                ReservationErrorCodeNames.NotCancellable);
        }

        if (reservation.State != ReservationStateNames.Cancelled)
        {
            var now = timeProvider.GetUtcNow();
            reservation.State = ReservationStateNames.Cancelled;
            reservation.CancelReason = "player-initiated";
            reservation.CancelledAtUtc = now;
            reservation.UpdatedByStaffUserId = Guid.Empty;
            reservation.UpdatedAtUtc = now;
            // Версия растёт и здесь: она токен конкурентности брони. Без неё две одновременные
            // отмены обе проходили и обе снимали заморозку.
            reservation.Version++;
            // Отменил — деньги свободны в тот же момент. Держать их «до выяснения» не за чем:
            // слот освободился, а замороженный без причины баланс игрок считает списанием.
            await ReservationHold.ReleaseAsync(
                dbContext, reservation.ReservationId, ReservationHoldCauses.Cancelled, now, cancellationToken);
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    /// <summary>
    /// Перенос собственной брони игроком: другое время, при желании другое место, та же
    /// длительность.
    ///
    /// До этого перенести бронь можно было только отменой и повторной: место при этом уходит в
    /// общий доступ на те секунды, что человек ищет новое время, а замороженная предоплата
    /// возвращается и замораживается заново — и если за эти секунды денег на кошельке не осталось,
    /// второй брони уже не будет.
    ///
    /// Цена пересчитывается: тариф зависит от времени суток, и перенос вечерней брони на утро
    /// меняет сумму. Старая заморозка снимается, новая ставится на новую сумму.
    /// </summary>
    public Task<ReservationServiceResult<ReservationDto>> MoveOnlineAsync(
        Guid reservationId,
        Guid playerAccountId,
        DateTimeOffset startsAtUtc,
        Guid? seatId,
        int? expectedVersion,
        CancellationToken cancellationToken) =>
        ExecuteBookingAsync(
            () => MoveOnlineCoreAsync(reservationId, playerAccountId, startsAtUtc, seatId, expectedVersion, cancellationToken),
            () => ChangedSinceLoaded<ReservationDto>(),
            cancellationToken);

    private async Task<ReservationServiceResult<ReservationDto>> MoveOnlineCoreAsync(
        Guid reservationId,
        Guid playerAccountId,
        DateTimeOffset startsAtUtc,
        Guid? seatId,
        int? expectedVersion,
        CancellationToken cancellationToken)
    {
        var reservation = await dbContext.Reservations
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.ReservationId == reservationId &&
                    candidate.PlayerAccountId == playerAccountId,
                cancellationToken);

        // Чужая бронь отвечает «не найдено», а не «нельзя»: иначе отказ подсказывал бы, что такая
        // бронь существует.
        if (reservation is null)
        {
            return ReservationServiceResult<ReservationDto>.Missing("Reservation was not found.");
        }

        if (expectedVersion is { } version && GuardVersion(reservation, version) is { } versionConflict)
        {
            return versionConflict;
        }

        if (!CanChange(reservation))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(
                "Only pending or confirmed reservations can be moved.",
                ReservationErrorCodeNames.NotChangeable);
        }

        var durationMinutes = DurationMinutes(reservation);
        var nextSeatId = seatId ?? reservation.SeatId;
        var nextEndsAtUtc = startsAtUtc.AddMinutes(durationMinutes);

        if (nextSeatId == reservation.SeatId && startsAtUtc == reservation.StartsAtUtc)
        {
            return ReservationServiceResult<ReservationDto>.Ok(
                (await ProjectAsync([reservation], cancellationToken))[0]);
        }

        var validation = await ValidateReservationShapeAsync(
            reservation.OrganizationId,
            reservation.BranchId,
            reservation.PlayerAccountId,
            nextSeatId,
            reservation.CustomerName,
            startsAtUtc,
            durationMinutes,
            reservation.Source,
            cancellationToken);
        if (validation is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(validation);
        }

        if (startsAtUtc != reservation.StartsAtUtc && !(await PlayerBookingRules.EvaluateAsync(
                dbContext, reservation.OrganizationId, reservation.BranchId, playerAccountId,
                timeProvider.GetUtcNow(), cancellationToken)).IsOpenFor(startsAtUtc, nextEndsAtUtc))
        {
            return ReservationServiceResult<ReservationDto>.Invalid(PlayerBookingRules.OutsideWorkingHoursCode);
        }

        var conflict = await FindConflictAsync(
            reservation.OrganizationId,
            reservation.BranchId,
            nextSeatId,
            startsAtUtc,
            nextEndsAtUtc,
            reservation.ReservationId,
            cancellationToken);
        if (conflict is not null)
        {
            return ReservationServiceResult<ReservationDto>.RequestConflict(conflict.Value.Message, conflict.Value.Code);
        }

        var now = timeProvider.GetUtcNow();
        var holdError = await RepriceHoldAsync(
            reservation, playerAccountId, reservation.EstimatedCostMinorUnits ?? 0,
            startsAtUtc, durationMinutes, cancellationToken);
        if (holdError is not null)
        {
            return ReservationServiceResult<ReservationDto>.Invalid(holdError);
        }

        reservation.SeatId = nextSeatId;
        reservation.StartsAtUtc = startsAtUtc;
        reservation.EndsAtUtc = nextEndsAtUtc;
        // Обещание ответа едет вместе с бронью: отвечать после её начала уже некому.
        if (reservation.RespondByUtc is { } respondByUtc && respondByUtc > startsAtUtc)
        {
            reservation.RespondByUtc = startsAtUtc;
        }

        reservation.UpdatedByStaffUserId = Guid.Empty;
        reservation.UpdatedAtUtc = now;
        reservation.Version++;

        var saveConflict = await SaveMutationAsync(reservation, cancellationToken);
        if (saveConflict is not null)
        {
            return saveConflict;
        }

        return ReservationServiceResult<ReservationDto>.Ok(
            (await ProjectAsync([reservation], cancellationToken))[0]);
    }

    private const int MaxBookingAttempts = 3;

    /// <summary>
    /// Проверка вместимости и вставка брони — одно неделимое действие.
    ///
    /// Порознь они образуют классическую гонку: две брони одновременно читают «места есть», обе
    /// проходят проверку и обе вставляются, и зал на одну машину раздаёт два обещания и замораживает
    /// деньги дважды. Читающая проверка на READ COMMITTED от этого не спасает: соперник вставляет
    /// строку уже после нашего чтения.
    ///
    /// Тот же приём, что у старта сессии (EfSessionCommandService) и у старта по брони
    /// (EfReservationSessionCoordinator): Serializable плюс повтор при конфликте сериализации,
    /// который транзиентен. Исчерпали попытки — отвечаем «мест нет»: раз соперник продолжает
    /// выигрывать гонку, места достались ему.
    /// </summary>
    /// <summary>
    /// Хеш ключа попытки. Пустой ключ — это «клиент его не шлёт»: установленные приложения и
    /// стойка работают как раньше, без защиты от повтора, но и без отказа.
    /// </summary>
    private static string? IdempotencyHash(string? idempotencyKey) =>
        string.IsNullOrWhiteSpace(idempotencyKey)
            ? null
            : IdempotencyRules.HashKey(idempotencyKey);

    private async Task<T> ExecuteBookingAsync<T>(
        Func<Task<T>> action,
        Func<T> whenSeatsRanOut,
        CancellationToken cancellationToken)
    {
        // In-memory провайдер транзакций не знает; тесты на нём проверяют логику, а не изоляцию.
        if (!dbContext.Database.IsRelational())
        {
            return await action();
        }

        for (var attempt = 1; attempt <= MaxBookingAttempts; attempt++)
        {
            try
            {
                await using var transaction = await dbContext.Database.BeginTransactionAsync(
                    IsolationLevel.Serializable, cancellationToken);
                var result = await action();
                await transaction.CommitAsync(cancellationToken);
                return result;
            }
            catch (Exception exception) when (RelationalFailureClassifier.IsSerializationFailure(exception))
            {
                dbContext.ChangeTracker.Clear();
                if (attempt == MaxBookingAttempts)
                {
                    return whenSeatsRanOut();
                }
            }
        }

        return whenSeatsRanOut();
    }

    /// <summary>
    /// Пересчитывает цену брони под новое время и заменяет заморозку денег. Возвращает код отказа,
    /// если тариф в это время не действует или денег на разницу не хватает; тогда ничего не тронуто.
    /// </summary>
    private async Task<string?> RepriceHoldAsync(
        ReservationEntity reservation,
        Guid playerAccountId,
        long heldAmountMinorUnits,
        DateTimeOffset startsAtUtc,
        int durationMinutes,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();

        // Цена зависит от времени суток: перенос вечерней брони на утро меняет сумму, и держать
        // заморозку под вчерашнюю цену значит однажды посадить человека за ПК, за который
        // заморожено меньше, чем он стоит.
        var pricing = await PriceOnlineBookingAsync(
            reservation.OrganizationId,
            reservation.BranchId,
            reservation.TariffVersionId,
            durationMinutes,
            startsAtUtc,
            now,
            cancellationToken);
        if (pricing.Error is not null)
        {
            return pricing.Error;
        }

        var estimate = pricing.Estimate;
        if (estimate is not null)
        {
            var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(
                dbContext, playerAccountId, cancellationToken);
            // Старая заморозка возвращается в остаток вместе с переносом, поэтому денег нужно
            // ровно на разницу, а не на всю новую сумму: перенос на час позже не должен требовать
            // второй оплаты того же часа.
            var available = (wallet?.WalletBalance.MinorUnits ?? 0) + heldAmountMinorUnits;
            if (available < estimate.AmountMinorUnits)
            {
                return BillingErrorCodeNames.InsufficientFunds;
            }

            await ReservationHold.ReleaseAsync(
                dbContext, reservation.ReservationId, ReservationHoldCauses.Moved, now, cancellationToken);
            dbContext.LedgerEntries.Add(
                ReservationHold.Create(reservation, estimate.AmountMinorUnits, estimate.CurrencyCode, now));
        }

        reservation.EstimatedCostMinorUnits = estimate?.AmountMinorUnits;
        reservation.CurrencyCode = estimate?.CurrencyCode;
        return null;
    }

    private sealed record OnlineBookingPricing(
        string? Error,
        TariffVersionEntity? TariffVersion,
        TariffComputation? Estimate);

    /// <summary>
    /// Цена выбора игрока — за одно место. Считается на сервере, а не в приложении: минимальная
    /// оплачиваемая длительность и шаг округления живут в биллинге, и вторая их реализация в
    /// клиенте разошлась бы с настоящим списанием при первой же правке любой из сторон.
    ///
    /// Общая и для одиночной брони, и для брони на компанию: две копии этого расчёта — верный
    /// способ однажды показать компании одну цену, а заморозить другую.
    /// </summary>
    private async Task<OnlineBookingPricing> PriceOnlineBookingAsync(
        Guid organizationId,
        Guid branchId,
        Guid? tariffVersionId,
        int durationMinutes,
        DateTimeOffset startsAtUtc,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        // Тарифа нет — бронь считают на стойке, как было до самообслуживания.
        if (tariffVersionId is not { } versionId)
        {
            return new OnlineBookingPricing(null, null, null);
        }

        var tariffVersion = await dbContext.TariffVersions
            .AsNoTracking()
            .SingleOrDefaultAsync(
                version =>
                    version.TariffVersionId == versionId &&
                    version.OrganizationId == organizationId &&
                    version.BranchId == branchId &&
                    version.EffectiveFromUtc <= now &&
                    (version.RetiredAtUtc == null || version.RetiredAtUtc > now),
                cancellationToken);

        // Снятый с публикации или чужой тариф отклоняется, а не подменяется тихо тарифом по
        // умолчанию: игрок согласился на конкретную цену, и забронировать по другой — это ложь
        // о деньгах.
        if (tariffVersion is null)
        {
            return new OnlineBookingPricing(TariffErrorCodeNames.NotAvailable, null, null);
        }

        // Расписание проверяется по времени брони, а не по «сейчас»: игрок в восемь вечера
        // бронирует завтрашнее утро, и утренний тариф для этой брони действует, хотя в момент
        // нажатия кнопки — нет.
        //
        // Решает начало брони, как и у сессии (решение владельца 2026-09-23): бронь, начатая в
        // часы тарифа, целиком считается по нему.
        if (!await TariffAvailability.AppliesAtAsync(
            dbContext, organizationId, branchId, versionId, startsAtUtc, cancellationToken))
        {
            return new OnlineBookingPricing(TariffSchedule.OutsideHoursCode, null, null);
        }

        var estimate = TariffBilling.ComputeForMinutes(
            durationMinutes,
            new TariffPricing(
                tariffVersion.PricePerHourMinorUnits,
                tariffVersion.MinimumBillableMinutes,
                tariffVersion.RoundingIncrementMinutes,
                tariffVersion.CurrencyCode));

        return estimate is null
            ? new OnlineBookingPricing("Selected tariff cannot price this booking.", null, null)
            : new OnlineBookingPricing(null, tariffVersion, estimate);
    }

    /// <summary>
    /// Бронь на компанию из приложения: несколько мест на одно время одним действием, под одним
    /// идентификатором группы. Всё-или-ничего — денег не хватает на всю компанию, значит не
    /// бронируется ни одно место: посадить половину компании хуже, чем честно отказать.
    /// </summary>
    public Task<ReservationServiceResult<IReadOnlyList<ReservationDto>>> CreateOnlineGroupAsync(
        Guid playerAccountId,
        Guid organizationId,
        Guid branchId,
        CreatePlayerReservationGroupRequest request,
        CancellationToken cancellationToken) =>
        ExecuteBookingAsync(
            () => CreateOnlineGroupCoreAsync(playerAccountId, organizationId, branchId, request, cancellationToken),
            () => ReservationServiceResult<IReadOnlyList<ReservationDto>>.RequestConflict(
                BranchCapacity.NoSeatsAvailableCode),
            cancellationToken);

    private async Task<ReservationServiceResult<IReadOnlyList<ReservationDto>>> CreateOnlineGroupCoreAsync(
        Guid playerAccountId,
        Guid organizationId,
        Guid branchId,
        CreatePlayerReservationGroupRequest request,
        CancellationToken cancellationToken)
    {
        // Повтор той же попытки — не вторая компания. Ключ носит первая бронь группы: с ним
        // находится вся группа, а уникальный индекс не спорит сам с собой на остальных местах.
        var attemptHash = IdempotencyHash(request.IdempotencyKey);
        if (attemptHash is not null)
        {
            var already = await dbContext.Reservations
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    candidate => candidate.PlayerAccountId == playerAccountId &&
                        candidate.IdempotencyKeyHash == attemptHash,
                    cancellationToken);
            if (already?.ReservationGroupId is { } bookedGroupId)
            {
                var group = await dbContext.Reservations
                    .AsNoTracking()
                    .Where(candidate => candidate.ReservationGroupId == bookedGroupId)
                    .ToListAsync(cancellationToken);
                return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Ok(
                    await ProjectAsync(group, cancellationToken));
            }
        }

        if (!PlayerReservationGroupLimits.IsAllowedSeatCount(request.SeatCount))
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                PlayerReservationGroupLimits.InvalidSeatCountCode);
        }

        if (request.StartsAtUtc >= request.EndsAtUtc)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                "Reservation end time must be after start time.");
        }

        var durationMinutes = ReservationDuration.RoundedMinutes(request.StartsAtUtc, request.EndsAtUtc);

        var rules = await PlayerBookingRules.EvaluateAsync(
            dbContext, organizationId, branchId, playerAccountId, timeProvider.GetUtcNow(), cancellationToken);
        if (!rules.AcceptsBookings)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                PlayerBookingRules.BookingDisabledCode);
        }

        var account = await dbContext.PlayerAccounts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                player =>
                    player.OrganizationId == organizationId &&
                    player.HomeBranchId == branchId &&
                    player.PlayerAccountId == playerAccountId,
                cancellationToken);

        if (account is null)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                "Player account was not found in this branch.");
        }

        // Форма проверяется один раз: у всех мест группы она общая, а конкретного места у брони из
        // приложения нет — его назначает клуб.
        var validation = await ValidateReservationShapeAsync(
            organizationId,
            branchId,
            playerAccountId,
            seatId: null,
            BookingName(account),
            request.StartsAtUtc,
            durationMinutes,
            ReservationSourceNames.Online,
            cancellationToken);

        if (validation is not null)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(validation);
        }

        var now = timeProvider.GetUtcNow();
        var endsAtUtc = request.StartsAtUtc.AddMinutes(durationMinutes);
        if (!rules.IsOpenFor(request.StartsAtUtc, endsAtUtc))
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(PlayerBookingRules.OutsideWorkingHoursCode);
        }

        // Компания влезает целиком или не влезает вовсе. Посадить четверых из пятерых и промолчать
        // про пятого — это тот же подвод компании в клубе, что и «денег хватило на троих».
        if (!await BranchCapacity.HasRoomForAsync(
            dbContext, organizationId, branchId, request.StartsAtUtc, endsAtUtc, request.SeatCount,
            now, cancellationToken))
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.RequestConflict(
                BranchCapacity.NoSeatsAvailableCode);
        }

        // Компания — это одна бронь, а не четыре: потолок новичка она занимает целиком один раз.
        if (!rules.HasRoomForOneMoreBooking)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                PlayerBookingRules.ActiveReservationLimitCode);
        }

        var pricing = await PriceOnlineBookingAsync(
            organizationId, branchId, request.TariffVersionId, durationMinutes, request.StartsAtUtc, now,
            cancellationToken);
        if (pricing.Error is not null)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(pricing.Error);
        }

        if (rules.PrepaymentRequired && pricing.Estimate is null)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(
                PlayerBookingRules.PrepaymentRequiredCode);
        }

        // Денег должно хватить на ВСЮ компанию сразу. Забронировать три места из четырёх и
        // промолчать про четвёртое — это подвести компанию в клубе, а не «частичный успех».
        if (pricing.Estimate is { } perSeat)
        {
            var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(
                dbContext, playerAccountId, cancellationToken);
            var available = wallet?.WalletBalance.MinorUnits ?? 0;
            if (available < perSeat.AmountMinorUnits * request.SeatCount)
            {
                return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Invalid(BillingErrorCodeNames.InsufficientFunds);
            }
        }

        var autoConfirm = rules.ConfirmsWithoutOperator
            && (pricing.Estimate is not null || await HasSpendableFundsAsync(playerAccountId, cancellationToken));
        var groupId = Guid.NewGuid();
        var note = NormalizeText(request.Note);
        var reservations = new List<ReservationEntity>(request.SeatCount);

        for (var index = 0; index < request.SeatCount; index++)
        {
            var reservation = new ReservationEntity
            {
                ReservationId = Guid.NewGuid(),
                OrganizationId = organizationId,
                BranchId = branchId,
                ReservationGroupId = groupId,
                PlayerAccountId = playerAccountId,
                SeatId = null,
                CustomerName = BookingName(account),
                PhoneNumber = account.PhoneNumber,
                StartsAtUtc = request.StartsAtUtc,
                EndsAtUtc = endsAtUtc,
                State = autoConfirm
                    ? ReservationStateNames.Confirmed
                    : ReservationStateNames.Pending,
                RespondByUtc = autoConfirm
                    ? null
                    : RespondBy(now, request.StartsAtUtc, rules.Settings.RespondWithinMinutes),
                ConfirmedAtUtc = autoConfirm ? now : null,
                Source = ReservationSourceNames.Online,
                Note = note,
                CreatedByStaffUserId = Guid.Empty,
                UpdatedByStaffUserId = Guid.Empty,
                CreatedAtUtc = now,
                UpdatedAtUtc = now,
                CancelReason = string.Empty,
                TariffVersionId = pricing.TariffVersion?.TariffVersionId,
                EstimatedCostMinorUnits = pricing.Estimate?.AmountMinorUnits,
                CurrencyCode = pricing.Estimate?.CurrencyCode,
                IdempotencyKeyHash = reservations.Count == 0 ? attemptHash : null
            };

            reservations.Add(reservation);
            dbContext.Reservations.Add(reservation);

            // Холд на КАЖДОЕ место отдельной записью, а не один общий на группу. Так отмена
            // одного места, посадка одного человека и неявка одного из компании работают ровно
            // тем же кодом, что и у одиночной брони, — ничего не пришлось учить про группы.
            if (pricing.Estimate is { } estimate)
            {
                dbContext.LedgerEntries.Add(
                    ReservationHold.Create(reservation, estimate.AmountMinorUnits, estimate.CurrencyCode, now));
            }
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Ok(
            await ProjectAsync(reservations, cancellationToken));
    }

    /// <summary>
    /// Отмена всей компании разом. Отменять по одному месту тоже можно обычной отменой — это для
    /// случая «идти передумали все», когда четыре отдельных отмены выглядят как четыре шанса
    /// оборваться на полпути и оставить часть денег замороженной.
    /// </summary>
    public Task<ReservationServiceResult<IReadOnlyList<ReservationDto>>> CancelOnlineGroupAsync(
        Guid reservationGroupId,
        Guid playerAccountId,
        CancellationToken cancellationToken) =>
        ExecuteBookingAsync(
            () => CancelOnlineGroupCoreAsync(reservationGroupId, playerAccountId, cancellationToken),
            () => ChangedSinceLoaded<IReadOnlyList<ReservationDto>>(),
            cancellationToken);

    private async Task<ReservationServiceResult<IReadOnlyList<ReservationDto>>> CancelOnlineGroupCoreAsync(
        Guid reservationGroupId,
        Guid playerAccountId,
        CancellationToken cancellationToken)
    {
        var reservations = await dbContext.Reservations
            .Where(candidate =>
                candidate.ReservationGroupId == reservationGroupId &&
                candidate.PlayerAccountId == playerAccountId)
            .ToListAsync(cancellationToken);

        // Чужая группа неотличима от несуществующей — иначе перебором идентификаторов можно
        // узнать, что она есть.
        if (reservations.Count == 0)
        {
            return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Missing(
                "Reservation group was not found.");
        }

        var now = timeProvider.GetUtcNow();
        foreach (var reservation in reservations)
        {
            // Уже отменённые и отыгранные пропускаются молча: отмена компании — это одно действие
            // с одним исходом, и падать на месте, которое уже отменили, значит запретить отменить
            // остальные.
            if (reservation.State is not ReservationStateNames.Pending and not ReservationStateNames.Confirmed)
            {
                continue;
            }

            reservation.State = ReservationStateNames.Cancelled;
            reservation.CancelReason = "player-initiated";
            reservation.CancelledAtUtc = now;
            reservation.UpdatedByStaffUserId = Guid.Empty;
            reservation.UpdatedAtUtc = now;
            reservation.Version++;
            await ReservationHold.ReleaseAsync(
                dbContext, reservation.ReservationId, ReservationHoldCauses.Cancelled, now, cancellationToken);
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        return ReservationServiceResult<IReadOnlyList<ReservationDto>>.Ok(
            await ProjectAsync(reservations, cancellationToken));
    }
}
