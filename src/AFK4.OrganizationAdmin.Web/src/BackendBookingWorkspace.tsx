import { CommonErrorCodeNames } from '@afk4/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { projectOperatorError, type OperatorErrorProjection } from './apiErrors';
import { LoadFailureState, PartialLoadFailure } from './operatorPrimitives';
import { createOperatorApiClients, type ReservationSearchResultDto, type SessionTimelineResult } from './operatorApiClients';
import type { StartReservationSessionRequest } from './api/clients/reservations';
import { PlatformApiError } from './platformApi';
import { isOutcomeUnknown } from '@afk4/http';
import { retryKeys } from './unsettledKeys';
import type { OperatorFloorMapState } from './floorMapState';
import type { Feedback, LoadStatus, OperatorBackendContext, SessionBillingModeId } from './operatorTypes';
import { hasPermission, permissionNames } from './operatorPermissions';
import {
  addDays,
  addMinutes,
  createAuthenticatedOperatorClients,
  emptyFeedback,
  formatMinorUnits,
  projectPlayerClient,
  formatTime,
  requireBackend,
  serverBillingMode,
  type PlayerClientItem
} from './operatorHelpers';

// Старт по умолчанию выравниваем по 15 мин, чтобы он совпадал с шагом дропдауна минут.
// Сколько броней тянем на день. Настоящий предел — сервера, но показать надо и то, что в
// него упёрлись: иначе часть дня просто исчезает с экрана.
const DAY_RESERVATION_LIMIT = 200;

function roundToQuarter(date: Date): Date {
  const next = new Date(date);
  next.setMinutes(Math.round(next.getMinutes() / 15) * 15, 0, 0);
  return next;
}
import { ViewOnlyNotice } from './management/ViewOnlyNotice';
import { useDeferredFlag, Alert, Dialog } from '@afk4/ui/react';
import { useFeedbackToasts } from './useFeedbackToasts';
import { useOnReconnect } from './useOnReconnect';
import {
  mapReservationsToItems,
  mapSessionDtosToItems,
  computeAxis,
  buildSeatRows,
  unseatedOnlineRequests,
  isReservationStartable,
  onlineRequestCount,
  moveTargetSeats,
  sessionClashesWithWindow,
} from './booking/bookingModel';
import type { BookingDraft, MoveTargets } from './booking/BookingDrawer';
import { BookingDrawer } from './booking/BookingDrawer';
import { BookingDateNav, BookingTimeline } from './booking/BookingTimeline';
import { useClubSuspended } from './billing/clubStatus';
import { ShiftClosedNotice, startNeedsOpenShift } from './ShiftClosedNotice';
import { BookingRequestsLane } from './booking/BookingRequestsLane';
import { useReputation } from './players/useReputation';
import type { SeatSummary } from './operatorData';
import { e164Phone, formatDateParts, localPhoneDigits, toDateInputValue, toDateTimeLocalValue, localDayEnd, localDayStart } from '@afk4/formatting';
import { Button, Num, SectionHeader, useBlockedReason, useLoadable } from '@afk4/ui/react';
import { Plus } from 'lucide-react';
import { createSessionStartSelection, SessionStartForm, type SessionStartSelection } from './session/SessionStartForm';

/** Просьба о запуске без ключа: ключ даёт общий `retryKeys` по самой просьбе. */
export type ReservationStartAttempt = Omit<StartReservationSessionRequest, 'idempotencyKey'>;

export function buildReservationStartRequest(
  organizationId: string,
  expectedVersion: number,
  selection: SessionStartSelection,
  // Сумма, которую оператор назвал гостю за наличные (см. SessionStartForm.onChargeChange).
  expectedChargeMinorUnits: number | null = null
): ReservationStartAttempt {
  return {
    organizationId,
    expectedVersion,
    tariffRuleVersionId: selection.tariffRuleVersionId,
    durationMode: selection.durationMode,
    durationMinutes: selection.durationMinutes,
    billingMode: serverBillingMode(selection.billingMode as SessionBillingModeId, selection.durationMode, selection.isComp),
    tariffVersionId: selection.tariffVersionId,
    playerPackageId: selection.playerPackageId,
    isComp: selection.isComp,
    compReason: selection.compReason,
    expectedChargeMinorUnits
  };
}

export function BackendBookingWorkspace({
  floorMap,
  backend,
  currencyCode,
  onOpenSeat,
  openReservation,
  shiftClosed = false,
  onStartDialogOpen,
  isOffline = false
}: {
  floorMap: OperatorFloorMapState;
  backend: OperatorBackendContext | null;
  currencyCode: string;
  onOpenSeat: (seatId: string) => void;
  // Бронь, выбранная в командной палитре. Вместе с ней едет время начала: экран брони показывает
  // один день, и без даты нужная бронь просто не попала бы в загруженный список.
  openReservation?: { reservationId: string; startsAtUtc: string | null } | null;
  /** Смены нет: окно старта говорит это до нажатия, как карточка места на карте. */
  shiftClosed?: boolean;
  /** Смену могли открыть на соседнем ПК — окно старта спрашивает о ней заново. */
  onStartDialogOpen?: () => void;
  isOffline?: boolean;
}) {
  const { t, locale } = useI18n();

  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);
  const [reservationResult, setReservationResult] = useState<ReservationSearchResultDto | null>(null);
  // Идущие сессии накладываются на таймлайн поверх броней. Их молчаливая пропажа рисует зал
  // свободнее, чем он есть, — и оператор сажает человека на занятое место. Брони при этом
  // загрузились, поэтому это предупреждение над таймлайном, а не отказ всего экрана.
  const [loadStatus, setLoadStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState<OperatorErrorProjection | null>(null);
  // За какой день и когда сняты брони на экране: при обрыве прошлые данные этого дня остаются с
  // пометкой времени, а чужой день или пустота не выдаются за «всё свободно».
  const [loaded, setLoaded] = useState<{ key: string; at: Date } | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);

  const [drawerMode, setDrawerMode] = useState<'detail' | 'create' | null>(null);
  const [selectedReservationId, setSelectedReservationId] = useState('');
  const [draft, setDraft] = useState<BookingDraft>({
    customerName: '',
    phoneNumber: '',
    playerAccountId: '',
    clientBalanceMinorUnits: null,
    clientDebtMinorUnits: null,
    startsAt: toDateTimeLocalValue(roundToQuarter(addMinutes(new Date(), 15))),
    durationMinutes: 60,
    seatId: '',
    seatIds: []
  });
  const [groupConflicts, setGroupConflicts] = useState<Set<string>>(new Set());
  const [startDialogOpen, setStartDialogOpen] = useState(false);
  // Баланс и долг клиента брони: тянем, когда открывают запуск сессии, и только для клиента клуба.
  const [startClientWallet, setStartClientWallet] = useState<{ balanceMinorUnits: number; debtMinorUnits: number } | null>(null);
  const [startSelection, setStartSelection] = useState<SessionStartSelection>(() => createSessionStartSelection());
  const [startFormValid, setStartFormValid] = useState(true);
  // Сколько гость отдаст наличными за выбранное время; уходит с запросом старта.
  const [startCharge, setStartCharge] = useState<number | null>(null);
  const [startVersion, setStartVersion] = useState(0);
  // Попытка, исход которой неизвестен, заморожена: повтор уходит той же просьбой и тем же ключом.
  const [startAttempt, setStartAttempt] = useState<ReservationStartAttempt | null>(null);
  const [startAttemptUnresolved, setStartAttemptUnresolved] = useState(false);

  // Поиск клиента клуба для привязки брони к аккаунту (если есть право просмотра клиентов).
  const searchClients = useCallback(async (query: string): Promise<PlayerClientItem[]> => {
    if (backend === null || !hasPermission(backend.session, permissionNames.viewPlayers)) {
      return [];
    }
    const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
    const raw = await clients.players.searchPlayers(backend.branchId, query, 8);
    return (Array.isArray(raw) ? raw : []).map((player) => projectPlayerClient(player, t));
  }, [backend, t]);

  const loadStartTariffs = useCallback(async () => {
    if (backend === null || !hasPermission(backend.session, permissionNames.viewTariffs)) return [];
    return createAuthenticatedOperatorClients(backend.config, backend.session).settings.getTariffOptions(backend.branchId);
  }, [backend]);

  const loadStartPackages = useCallback(async (playerAccountId: string) => {
    if (backend === null || !hasPermission(backend.session, permissionNames.viewBilling)) return [];
    return createAuthenticatedOperatorClients(backend.config, backend.session).players.getPlayerPackages(playerAccountId);
  }, [backend]);

  const readySeats = floorMap.seats.filter((seat) => seat.tone === 'ready' && !seat.activeSessionId);
  const activeSeats = floorMap.seats.filter((seat) => seat.tone === 'active' || seat.activeSessionId);

  // Сутки — по часам клуба, как рисует лента. Сутки по UTC в Душанбе начинаются в 05:00, и ночные
  // брони (00:00–05:00) пропадали со своего дня.
  const bookingFromUtc = localDayStart(toDateInputValue(selectedDate));
  const bookingToUtc = localDayEnd(toDateInputValue(selectedDate));
  const dayKey = `${backend?.branchId ?? ''}:${bookingFromUtc}`;

  useEffect(() => {
    let disposed = false;

    if (backend === null) {
      setReservationResult(null);
      setLoaded(null);
      setLoadStatus('failed');
      setLoadError(projectOperatorError(new Error(t('op.booking.error.noBranch')), t));
      return undefined;
    }

    setLoadStatus('loading');
    setLoadError(null);

    const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
    clients.reservations.search(backend.branchId, {
      fromUtc: bookingFromUtc,
      toUtc: bookingToUtc,
      // Сорока броней не хватает загруженному дню полусотни мест: остальные просто не
      // доезжали до экрана, и ни оператор, ни интерфейс об этом не знали.
      limit: DAY_RESERVATION_LIMIT
    })
      .then((result) => {
        if (disposed) return;
        setReservationResult(result);
        setLoaded({ key: dayKey, at: new Date() });
        setLoadStatus('backend');
      })
      .catch((error) => {
        if (disposed) return;
        setLoadStatus('failed');
        setLoadError(projectOperatorError(error, t));
      });

    return () => {
      disposed = true;
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, bookingFromUtc, bookingToUtc, reloadVersion]);

  useOnReconnect(isOffline, () => setReloadVersion((v) => v + 1));

  // Сессии за тот же день — отдельный best-effort fetch: их слой не должен валить экран броней,
  // поэтому при ошибке просто скрываем сессии, а заявки/брони продолжают грузиться своим путём.
  // Пока приходит другой день, остаются прежние сессии: слой не мигает.
  const loadedSessions = useLoadable<SessionTimelineResult>(
    (signal) => createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).sessions
      .timeline(backend!.branchId, { fromUtc: bookingFromUtc, toUtc: bookingToUtc, limit: null }),
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, bookingFromUtc, bookingToUtc, reloadVersion],
    { enabled: backend !== null && hasPermission(backend.session, permissionNames.viewSessions), keepOnDepsChange: true }
  );
  const sessionResult = loadedSessions.status === 'ready' ? loadedSessions.data : null;
  const sessionsFailed = loadedSessions.status === 'error';

  // Брони другого дня (ответ за новый день не пришёл) не показываются как брони этого.
  const staleDay = backend !== null && loadStatus === 'failed' && loaded?.key !== dayKey;
  const dayReservations = staleDay ? [] : reservationResult?.reservations ?? [];
  const dayIsTruncated = dayReservations.length >= DAY_RESERVATION_LIMIT;
  const items = mapReservationsToItems(dayReservations, t('op.booking.guest'));

  const dayStartMs = Date.parse(bookingFromUtc);
  const nowMs = Date.now();
  const axis = useMemo(() => computeAxis(items, dayStartMs, nowMs), [items, dayStartMs, nowMs]);
  // Сессии (активные и завершённые) приходят отдельным эндпоинтом и привязываются к строкам мест
  // по seatId — единый источник, независимый от снимка floor-map.
  const sessionItems = useMemo(
    () => mapSessionDtosToItems(sessionResult?.sessions ?? []),
    [sessionResult]
  );
  const { groups, unplaced } = useMemo(() => buildSeatRows(floorMap.seats, items, axis, sessionItems, nowMs), [floorMap.seats, items, axis, sessionItems, nowMs]);
  const requests = unseatedOnlineRequests(items);
  const requestCount = onlineRequestCount(items);

  const showSkeleton = useDeferredFlag(loadStatus === 'loading');

  const reservationBusy = feedback.state === 'pending';
  // Приостановленному клубу сервер отказывает в любой правке броней: кнопок нет, причина одна строка.
  const clubSuspended = useClubSuspended();
  const canManageReservations = !clubSuspended && backend !== null && hasPermission(backend.session, permissionNames.manageReservations);

  const runReservationAction = async <TResult,>(
    label: string,
    operation: (clients: ReturnType<typeof createOperatorApiClients>) => Promise<TResult>,
    afterSuccess?: () => void,
    // Что сказать об успехе, когда у ответа есть что сказать. Пустой успех — норма для большинства
    // действий, но неявка возвращает удержанную сумму, и прятать её незачем: оператор всё равно
    // спросит, сколько ушло клубу.
    successDetail?: (result: TResult) => string | undefined,
    done?: string
  ) => {
    setFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageReservations)) {
        throw new Error(t('op.booking.error.noPermission'));
      }
      const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const result = await operation(clients);
      setFeedback({ label, state: 'confirmed', result: successDetail?.(result) ?? done });
      setReloadVersion((v) => v + 1);
      afterSuccess?.();
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 409 && error.code === CommonErrorCodeNames.VersionConflict) {
        setReloadVersion((v) => v + 1);
      }
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const createReservation = () => runReservationAction(t('op.booking.create.submit'), async (clients) => {
    const nextBackend = requireBackend(backend, t);
    const seatId = draft.seatId;
    if (!seatId) {
      throw new Error(t('op.booking.error.noFreeSeat'));
    }

    const startsAt = new Date(draft.startsAt);
    if (Number.isNaN(startsAt.getTime())) {
      throw new Error(t('op.booking.error.invalidStart'));
    }

    if (startsAt.getTime() < Date.now() - 60000) {
      throw new Error(t('op.booking.error.startPassed'));
    }

    const localDigits = localPhoneDigits(draft.phoneNumber);
    return await clients.reservations.create(nextBackend.branchId, {
      organizationId: nextBackend.session.organizationId,
      playerAccountId: draft.playerAccountId || null,
      seatId,
      customerName: draft.customerName.trim() || t('op.booking.guest'),
      phoneNumber: localDigits ? e164Phone(draft.phoneNumber) : null,
      startsAtUtc: startsAt.toISOString(),
      durationMinutes: Math.max(15, draft.durationMinutes),
      source: 'operator',
      note: ''
    });
  }, () => setDrawerMode(null), undefined, t('op.booking.done.created'));

  // Массовая бронь: один групповой вызов на набор мест. На 409 (хотя бы один ПК занят) — сервер
  // ничего не пишет и возвращает список конфликтных мест; подсвечиваем их в окне, drawer не закрываем.
  const createGroupReservation = async () => {
    const label = t('op.booking.create.submitGroup', { count: draft.seatIds.length });
    setFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageReservations)) {
        throw new Error(t('op.booking.error.noPermission'));
      }
      if (draft.seatIds.length === 0) {
        throw new Error(t('op.booking.error.noFreeSeat'));
      }
      const startsAt = new Date(draft.startsAt);
      if (Number.isNaN(startsAt.getTime())) {
        throw new Error(t('op.booking.error.invalidStart'));
      }
      if (startsAt.getTime() < Date.now() - 60000) {
        throw new Error(t('op.booking.error.startPassed'));
      }
      const localDigits = localPhoneDigits(draft.phoneNumber);
      const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await clients.reservations.createGroup(nextBackend.branchId, {
        organizationId: nextBackend.session.organizationId,
        playerAccountId: draft.playerAccountId || null,
        seatIds: draft.seatIds,
        customerName: draft.customerName.trim() || t('op.booking.guest'),
        phoneNumber: localDigits ? e164Phone(draft.phoneNumber) : null,
        startsAtUtc: startsAt.toISOString(),
        durationMinutes: Math.max(15, draft.durationMinutes),
        source: 'operator',
        note: ''
      });
      setGroupConflicts(new Set());
      setFeedback({ label, state: 'confirmed', result: t('op.booking.done.createdGroup') });
      setReloadVersion((v) => v + 1);
      setDrawerMode(null);
    } catch (error) {
      // Тело не разобрать (details пуст) — падаем в общий обработчик ниже.
      if (error instanceof PlatformApiError && error.status === 409 && error.details !== null) {
        const conflicts = (error.details.conflicts ?? []) as Array<{ seatId: string }>;
        setGroupConflicts(new Set(conflicts.map((c) => c.seatId)));
        setFeedback({ label, state: 'failed', detail: t('op.booking.group.conflict') });
        return;
      }
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const confirmReservation = (item: typeof items[number], label: string) => runReservationAction(label, async (clients) => {
    const nextBackend = requireBackend(backend, t);
    return await clients.reservations.confirm(item.reservationId, {
      organizationId: nextBackend.session.organizationId,
      expectedVersion: item.version
    });
  }, undefined, undefined, t('op.booking.done.accepted'));

  // Другое время или длительность той же брони: место, клиент и предоплата остаются за ней.
  // null в поле — «не трогай это».
  const rescheduleReservation = (startsAt: string, durationMinutes: number) => {
    const item = selectedItem;
    const next = new Date(startsAt);
    // Поле времени не хранит секунд: та же минута — то же начало, и бронь, что уже идёт, можно
    // продлить, не получив «время прошло».
    const startChanged = item !== null && Math.floor(next.getTime() / 60_000) !== Math.floor(item.startMs / 60_000);
    return runReservationAction(t('op.booking.reschedule.save'), async (clients) => {
      const nextBackend = requireBackend(backend, t);
      if (!item) throw new Error(t('op.booking.error.selectReservation'));
      if (Number.isNaN(next.getTime())) throw new Error(t('op.booking.error.invalidStart'));
      if (startChanged && next.getTime() < Date.now() - 60000) throw new Error(t('op.booking.error.startPassed'));
      return await clients.reservations.update(item.reservationId, {
        organizationId: nextBackend.session.organizationId,
        expectedVersion: item.version,
        seatId: null,
        playerAccountId: null,
        customerName: null,
        phoneNumber: null,
        startsAtUtc: startChanged ? next.toISOString() : null,
        durationMinutes,
        source: null,
        note: null
      });
      // Бронь, уехавшая на другой день, иначе пропала бы из открытой карточки.
    }, () => { if (startChanged) setSelectedDate(next); }, undefined, t('op.booking.done.rescheduled'));
  };

  const moveReservation = (targetSeatId: string) => runReservationAction(t('op.booking.action.move'), async (clients) => {
    const nextBackend = requireBackend(backend, t);
    if (!selectedReservationId) throw new Error(t('op.booking.error.selectReservation'));
    if (!selectedItem) throw new Error(t('op.booking.error.selectReservation'));
    // null в поле — «не трогай это», сервер так и читает пропуск. Переезд меняет только место:
    // комментарий брони — это пожелания гостя, а кто и куда перенёс, пишет журнал на сервере.
    return await clients.reservations.update(selectedReservationId, {
      organizationId: nextBackend.session.organizationId,
      expectedVersion: selectedItem.version,
      seatId: targetSeatId,
      playerAccountId: null,
      customerName: null,
      phoneNumber: null,
      startsAtUtc: null,
      durationMinutes: null,
      source: null,
      note: null
    });
  }, undefined, undefined, selectedItem?.seatId
    ? t('op.booking.done.moved')
    : t('op.booking.done.seatAssigned', { seat: floorMap.seats.find((s) => s.id === targetSeatId)?.name ?? '' }));

  const cancelReservation = () => runReservationAction(t('op.booking.action.cancel'), async (clients) => {
    const nextBackend = requireBackend(backend, t);
    if (!selectedReservationId) throw new Error(t('op.booking.error.selectReservation'));
    if (!selectedItem) throw new Error(t('op.booking.error.selectReservation'));
    return await clients.reservations.cancel(selectedReservationId, {
      organizationId: nextBackend.session.organizationId,
      reason: t('op.booking.note.cancelReason'),
      expectedVersion: selectedItem.version
    });
  }, undefined, undefined, t('op.booking.done.cancelled'));

  // Отметка прихода без запуска сессии.
  //
  // Обычный путь стойки идёт через «Начать сессию», но без этой кнопки игрок, который приехал и
  // стоит у стойки — платит, выбирает пакет, ждёт освобождения места, — проходил как неявка:
  // ReservationNoShowRunner смотрит ровно на SeatedAtUtc, и по истечении grace-окна филиала удерживал
  // предоплату и портил репутацию человеку, который стоял перед кассой. Маршрут и клиентский
  // метод существовали с самого начала и не вызывались ниоткуда.
  const seatReservation = () => runReservationAction(
    t('op.booking.actions.seat'),
    async (clients) => {
      const nextBackend = requireBackend(backend, t);
      if (!selectedReservationId) throw new Error(t('op.booking.error.selectReservation'));
      if (!selectedItem) throw new Error(t('op.booking.error.selectReservation'));
      return await clients.reservations.seat(selectedReservationId, {
        organizationId: nextBackend.session.organizationId,
        expectedVersion: selectedItem.version
      });
    },
    undefined,
    // Главное последствие нажатия — не смена состояния в списке, а то, что автоматика больше не
    // пометит этого человека неявившимся. Об этом и стоит сказать вслух.
    () => t('op.booking.seat.done')
  );

  // Отказ в заявке: не отмена, поэтому и действие своё. Деньги игроку вернёт сервер целиком.
  const rejectReservation = (reasonCode: string, note: string | null) =>
    runReservationAction(t('op.booking.actions.reject'), async (clients) => {
      const nextBackend = requireBackend(backend, t);
      if (!selectedReservationId) throw new Error(t('op.booking.error.selectReservation'));
      if (!selectedItem) throw new Error(t('op.booking.error.selectReservation'));
      return await clients.reservations.reject(selectedReservationId, {
        organizationId: nextBackend.session.organizationId,
        reasonCode,
        note,
        expectedVersion: selectedItem.version
      });
    }, undefined, undefined, t('op.booking.done.rejected'));

  // Неявка. Не отмена и не отказ: место освобождается, а предоплата уходит по правилам филиала —
  // удержала ли она что-нибудь, знает только сервер, поэтому сумма берётся из его же ответа, а не
  // угадывается по настройкам.
  const markNoShow = () => runReservationAction(
    t('op.booking.actions.noShow'),
    async (clients) => {
      const nextBackend = requireBackend(backend, t);
      if (!selectedReservationId) throw new Error(t('op.booking.error.selectReservation'));
      if (!selectedItem) throw new Error(t('op.booking.error.selectReservation'));
      return await clients.reservations.noShow(selectedReservationId, {
        organizationId: nextBackend.session.organizationId,
        expectedVersion: selectedItem.version
      });
    },
    undefined,
    (result) => {
      const retained = result.retainedAmountMinorUnits;
      // Пустое поле — это «не удерживали вовсе», а ноль читался бы как «удержали нисколько».
      return typeof retained === 'number'
        ? t('op.booking.noShow.retained', { amount: formatMinorUnits(retained, currencyCode) })
        : t('op.booking.noShow.retainedNothing');
    }
  );

  // Отмена всей группы: отменяем каждую активную бронь с тем же ReservationGroupId по очереди.
  const cancelReservationGroup = () => runReservationAction(t('op.booking.group.cancelAll'), async (clients) => {
    const nextBackend = requireBackend(backend, t);
    const groupId = selectedItem?.reservationGroupId;
    if (!groupId) throw new Error(t('op.booking.error.selectReservation'));
    const members = items.filter((item) => item.reservationGroupId === groupId && item.state !== 'cancelled');
    for (const member of members) {
      await clients.reservations.cancel(member.reservationId, {
        organizationId: nextBackend.session.organizationId,
        reason: t('op.booking.note.cancelReason'),
        expectedVersion: member.version
      });
    }
  }, () => setDrawerMode(null), undefined, t('op.booking.done.cancelledGroup'));

  const openCreateDrawer = () => {
    setFeedback(emptyFeedback);
    setGroupConflicts(new Set());
    setDraft({
      customerName: '',
      phoneNumber: '',
      playerAccountId: '',
      clientBalanceMinorUnits: null,
      clientDebtMinorUnits: null,
      startsAt: toDateTimeLocalValue(roundToQuarter(addMinutes(new Date(), 15))),
      durationMinutes: 60,
      seatId: readySeats[0]?.id ?? '',
      seatIds: []
    });
    setDrawerMode('create');
  };

  const openCreateDrawerForCell = (seat: SeatSummary, startMs: number, durationMinutes = 60) => {
    setFeedback(emptyFeedback);
    setGroupConflicts(new Set());
    setDraft({
      customerName: '',
      phoneNumber: '',
      playerAccountId: '',
      clientBalanceMinorUnits: null,
      clientDebtMinorUnits: null,
      startsAt: toDateTimeLocalValue(new Date(startMs)),
      durationMinutes,
      seatId: seat.id,
      seatIds: []
    });
    setDrawerMode('create');
  };

  // Протягивание по нескольким строкам → массовая (групповая) бронь: окно создания с набором мест.
  const openGroupDrawer = (seats: SeatSummary[], startMs: number, durationMinutes: number) => {
    setFeedback(emptyFeedback);
    setGroupConflicts(new Set());
    setDraft({
      customerName: '',
      phoneNumber: '',
      playerAccountId: '',
      clientBalanceMinorUnits: null,
      clientDebtMinorUnits: null,
      startsAt: toDateTimeLocalValue(new Date(startMs)),
      durationMinutes,
      seatId: '',
      seatIds: seats.map((seat) => seat.id)
    });
    setDrawerMode('create');
  };

  // Ctrl/Command-клик дополняет текущий черновик произвольным местом, не меняя общий
  // интервал после первого выбора. Текущее состояние ПК не фильтруем: для будущего времени
  // авторитетны фактические пересечения, рассчитанные ниже и повторно проверяемые сервером.
  const toggleDraftSeat = (seat: SeatSummary, startMs: number) => {
    const continueCurrentDraft = drawerMode === 'create';
    setFeedback(emptyFeedback);
    setGroupConflicts(new Set());
    setDrawerMode('create');
    setDraft((current) => {
      if (!continueCurrentDraft) {
        return {
          customerName: '',
          phoneNumber: '',
          playerAccountId: '',
          clientBalanceMinorUnits: null,
          clientDebtMinorUnits: null,
          startsAt: toDateTimeLocalValue(new Date(startMs)),
          durationMinutes: 60,
          seatId: '',
          seatIds: [seat.id]
        };
      }
      const basis = current.seatIds.length > 0 ? current.seatIds : current.seatId ? [current.seatId] : [];
      const seatIds = basis.includes(seat.id) ? basis.filter((id) => id !== seat.id) : [...basis, seat.id];
      return {
        ...current,
        seatId: '',
        seatIds,
        startsAt: basis.length === 0 ? toDateTimeLocalValue(new Date(startMs)) : current.startsAt
      };
    });
  };

  const removeGroupSeat = (seatId: string) => {
    setDraft((d) => ({ ...d, seatIds: d.seatIds.filter((id) => id !== seatId) }));
    setGroupConflicts((prev) => {
      if (!prev.has(seatId)) return prev;
      const next = new Set(prev);
      next.delete(seatId);
      return next;
    });
  };

  useEffect(() => {
    if (!openReservation) return;
    if (openReservation.startsAtUtc) {
      const startsAt = new Date(openReservation.startsAtUtc);
      if (!Number.isNaN(startsAt.getTime())) {
        setSelectedDate(startsAt);
      }
    }

    setFeedback(emptyFeedback);
    setSelectedReservationId(openReservation.reservationId);
    setDrawerMode('detail');
  }, [openReservation?.reservationId, openReservation?.startsAtUtc]);

  const openDetailDrawer = (reservationId: string) => {
    setFeedback(emptyFeedback);
    setSelectedReservationId(reservationId);
    setDrawerMode('detail');
  };

  const selectedItem = items.find((i) => i.reservationId === selectedReservationId) ?? null;

  // Куда перенести открытую бронь, спрашивается у сервера на её же время: текущий зал говорит
  // только про «сейчас», а бронь бывает и на завтра. Ответ на другое окно или другую бронь —
  // уже не про эту бронь, поэтому ключ едет вместе с ответом.
  const moveWindow = drawerMode === 'detail' && selectedItem !== null
    ? { reservationId: selectedItem.reservationId, startMs: selectedItem.startMs, endMs: selectedItem.endMs }
    : null;
  const moveWindowKey = moveWindow ? `${moveWindow.reservationId}:${moveWindow.startMs}:${moveWindow.endMs}` : '';
  const [moveFreeSeats, setMoveFreeSeats] = useState<{ key: string; status: 'ready' | 'failed'; seatIds: Set<string> } | null>(null);
  useEffect(() => {
    if (backend === null || moveWindow === null) return undefined;
    let disposed = false;
    // Закрыли карточку или экран: запрос и его повторы отменяются, а не долетают до чужого экрана.
    const abort = new AbortController();
    const key = moveWindowKey;
    createAuthenticatedOperatorClients(backend.config, backend.session, abort.signal).reservations
      .freeSeats(backend.branchId, {
        startsAtUtc: new Date(moveWindow.startMs).toISOString(),
        endsAtUtc: new Date(moveWindow.endMs).toISOString(),
        excludeReservationId: moveWindow.reservationId
      })
      .then((result) => {
        if (disposed) return;
        setMoveFreeSeats({ key, status: 'ready', seatIds: new Set(result.freeSeatIds) });
      })
      .catch(() => {
        if (disposed) return;
        setMoveFreeSeats({ key, status: 'failed', seatIds: new Set() });
      });
    return () => { disposed = true; abort.abort(); };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, moveWindowKey, reloadVersion]);
  const moveTargets: MoveTargets = moveFreeSeats === null || moveFreeSeats.key !== moveWindowKey || selectedItem === null
    ? { status: 'loading', seats: [] }
    : {
        status: moveFreeSeats.status,
        seats: moveTargetSeats(floorMap.seats, moveFreeSeats.seatIds, selectedItem, nowMs)
      };
  // Чего не хватает форме, она говорит сама. Окно открывается у подтверждённой и у посаженной брони, но
  // статус может смениться под открытым окном (игрок отменил, отмечена неявка) — и кнопка гасла молча.
  const startBlocked = useBlockedReason(
    selectedItem !== null && !isReservationStartable(selectedItem.state) ? t('op.booking.start.notConfirmed') : null
  );
  const reputation = useReputation(backend, selectedItem?.phoneNumber ?? '', selectedItem?.platformPersonId || null);
  const selectedGroupSize = selectedItem?.reservationGroupId
    ? items.filter((i) => i.reservationGroupId === selectedItem.reservationGroupId && i.state !== 'cancelled').length
    : 0;

  const openReservationStart = () => {
    if (!selectedItem || !isReservationStartable(selectedItem.state) || !selectedItem.seatId) return;
    setFeedback(emptyFeedback);
    setStartSelection(createSessionStartSelection(selectedItem.playerAccountId ? 'prepaid_wallet' : 'guest'));
    setStartFormValid(selectedItem.playerAccountId.length === 0);
    setStartVersion(selectedItem.version);
    setStartAttempt(null);
    setStartAttemptUnresolved(false);
    setStartClientWallet(null);
    setStartDialogOpen(true);
    onStartDialogOpen?.();

    // Кошелёк и долг клиента подтягиваем рядом с диалогом: без них форма не может сказать
    // «хватит на N минут», хотя с Карты говорит. Не пришли — просто нет подсказки, как раньше.
    const playerAccountId = selectedItem.playerAccountId;
    if (backend === null || playerAccountId.length === 0) return;
    void createAuthenticatedOperatorClients(backend.config, backend.session).players
      .getWalletSummary(playerAccountId)
      .then((summary) => setStartClientWallet({
        balanceMinorUnits: summary.walletBalance.minorUnits,
        debtMinorUnits: summary.debtBalance.minorUnits
      }))
      .catch(() => setStartClientWallet(null));
  };

  const submitReservationStart = async () => {
    const item = selectedItem;
    const label = t('op.booking.start.submit');
    setFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!item || !isReservationStartable(item.state) || !item.seatId) throw new Error(t('op.booking.error.selectReservation'));
      if (!hasPermission(nextBackend.session, permissionNames.manageReservations) || !hasPermission(nextBackend.session, permissionNames.startSession)) {
        throw new Error(t('op.booking.error.noPermission'));
      }
      const request = startAttempt ?? buildReservationStartRequest(
        nextBackend.session.organizationId,
        item.version,
        startSelection,
        startCharge
      );
      if (startAttempt === null) setStartAttempt(request);
      const reservations = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session).reservations;
      const response = await retryKeys.send('reservation-session-start', [item.reservationId, request], (idempotencyKey) =>
        reservations.startSession(item.reservationId, { ...request, idempotencyKey }));
      const linkedSeatId = response.reservation.seatId || item.seatId;
      setFeedback({ label, state: 'confirmed', result: t('op.booking.done.started') });
      setReloadVersion((value) => value + 1);
      setStartDialogOpen(false);
      setDrawerMode(null);
      setStartAttempt(null);
      setStartAttemptUnresolved(false);
      if (linkedSeatId) onOpenSeat(linkedSeatId);
    } catch (error) {
      // Any uncertain failure triggers an authoritative refresh. If the server committed, the
      // durable StartedSessionId link below wins and opens the linked seat; resubmit retains key.
      if (!isOutcomeUnknown(error)) {
        setStartAttempt(null);
        setStartAttemptUnresolved(false);
      } else {
        setStartAttemptUnresolved(true);
      }
      setReloadVersion((value) => value + 1);
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  useEffect(() => {
    if (!startDialogOpen || !selectedItem) return;
    if (selectedItem.startedSessionId && selectedItem.seatId) {
      setStartAttempt(null);
      setStartAttemptUnresolved(false);
      setStartDialogOpen(false);
      setDrawerMode(null);
      onOpenSeat(selectedItem.seatId);
      return;
    }
    if (selectedItem.version !== startVersion) {
      // A known authoritative version change is an explicit new attempt: the payload carries the
      // new expectedVersion, so retryKeys hands it a new key on its own.
      setStartVersion(selectedItem.version);
      setStartAttempt(null);
      setStartAttemptUnresolved(false);
    }
  }, [startDialogOpen, selectedItem?.startedSessionId, selectedItem?.seatId, selectedItem?.version, startVersion]);

  // Подсветка выбранного интервала на таймлайне, пока открыто окно создания — следует за формой.
  const previewStartMs = drawerMode === 'create' ? new Date(draft.startsAt).getTime() : Number.NaN;
  const draftEndMs = previewStartMs + Math.max(15, draft.durationMinutes) * 60_000;
  // Места для персистентной подсветки: групповой режим — весь набор, одиночный — одно место.
  const previewSeatIds = draft.seatIds.length > 0 ? draft.seatIds : (draft.seatId ? [draft.seatId] : []);
  const previewBlock = drawerMode === 'create' && previewSeatIds.length > 0 && Number.isFinite(previewStartMs)
    ? { seatIds: previewSeatIds, startMs: previewStartMs, endMs: draftEndMs }
    : null;

  // Конфликт: бронь на это же место, пересекающаяся по времени (пред-проверка до отправки).
  const conflict = drawerMode === 'create' && draft.seatId && Number.isFinite(previewStartMs)
    ? items.find((item) => item.seatId === draft.seatId && item.state !== 'cancelled' && item.startMs < draftEndMs && previewStartMs < item.endMs) ?? null
    : null;

  // Пересекается ли место по времени с активной бронью ИЛИ сессией — правилом сервера: бессрочная
  // сессия держит место только в окне, которое уже началось.
  const seatHasClash = (seatId: string): boolean =>
    Number.isFinite(previewStartMs) && (
      items.some((item) => item.seatId === seatId && item.state !== 'cancelled' && item.startMs < draftEndMs && previewStartMs < item.endMs)
      || sessionItems.some((s) => s.seatId === seatId && sessionClashesWithWindow(s, previewStartMs, draftEndMs, nowMs))
    );

  // Проактивные конфликты массовой брони: считаем на фронте (бронь + сессия) ещё до отправки и
  // объединяем с тем, что вернул бэк на 409 — конфликтные ПК подсвечиваются и блокируют создание.
  const predictedGroupConflicts = drawerMode === 'create' && draft.seatIds.length > 0
    ? new Set(draft.seatIds.filter(seatHasClash))
    : new Set<string>();
  const mergedGroupConflicts = predictedGroupConflicts.size > 0
    ? new Set<string>([...groupConflicts, ...predictedGroupConflicts])
    : groupConflicts;

  // Одиночное место: тот же критерий, что у массовой (бронь ИЛИ сессия). `conflict` выше — только
  // бронь (для детальной подписи); это покрывает ещё и сессии и блокирует создание.
  const singleSeatConflict = drawerMode === 'create' && draft.seatId !== '' && seatHasClash(draft.seatId);

  const needsShift = shiftClosed && startNeedsOpenShift(startSelection);

  const todayValue = toDateInputValue(new Date());
  const dateValue = toDateInputValue(selectedDate);
  const isToday = dateValue === todayValue;
  const dateLabel = isToday
    ? t('common.today')
    : formatDateParts(new Date(selectedDate), locale, { day: 'numeric', month: 'short' });
  const dateNav = {
    dateLabel,
    dateValue,
    isToday,
    onPrevDay: () => setSelectedDate((d) => addDays(d, -1)),
    onNextDay: () => setSelectedDate((d) => addDays(d, 1)),
    onToday: () => setSelectedDate(new Date()),
    onPickDate: (value: string) => { const picked = new Date(`${value}T00:00:00`); if (!Number.isNaN(picked.getTime())) setSelectedDate(picked); }
  };

  return (
    <main className="workspace-screen booking-screen">
      <SectionHeader
        title={t('op.booking.title')}
        counts={[
          { label: t('op.booking.strip.busy'), value: <Num>{activeSeats.length}</Num> },
          { label: t('op.booking.strip.free'), value: <Num>{readySeats.length}</Num> },
          { label: t('op.booking.strip.requests'), value: staleDay ? '—' : <Num>{requestCount}</Num>, tone: requestCount > 0 ? 'warning' : undefined }
        ]}
        action={canManageReservations && !staleDay ? (
          <Button variant="primary" onClick={openCreateDrawer}><Plus size={14} aria-hidden="true" />{t('op.booking.createBtn')}</Button>
        ) : undefined}
      />

      {/* Брони открываются по праву смотреть их, а ведёт их другое право: у бухгалтера серые все
          кнопки ленты и карточки. Одна строка вместо подписи под каждой. */}
      <ViewOnlyNotice reason={backend !== null && !canManageReservations ? t(clubSuspended ? 'op.shell.club.blocked' : 'op.booking.viewOnly') : null} />

      {backend === null && loadError !== null && <Alert spaced>{loadError.detail}</Alert>}
      {backend !== null && loadStatus === 'failed' && !staleDay && loaded !== null && loadError !== null && (
        <PartialLoadFailure
          text={t('op.booking.stale', { time: formatTime(loaded.at.toISOString()) })}
          failure={loadError}
          onRetry={() => setReloadVersion((v) => v + 1)}
        />
      )}

      {/* Упёрлись в предел выдачи: молчать об этом нельзя — день выглядел бы свободнее, чем он есть. */}
      {dayIsTruncated && (
        <Alert spaced role="status">{t('op.booking.truncated', { count: DAY_RESERVATION_LIMIT })}</Alert>
      )}

      {!staleDay && sessionsFailed && (
        <Alert spaced>{t('op.booking.sessions.failed')}</Alert>
      )}

      <BookingRequestsLane
        requests={requests}
        busy={reservationBusy}
        canManage={canManageReservations}
        onAccept={(item) => confirmReservation(item, t('op.booking.requests.acceptLabel', { client: item.customerName }))}
        onClarify={(item) => openDetailDrawer(item.reservationId)}
      />

      {/* Ничего за этот день не загружено: пустая лента читалась бы как «всё свободно». Дату можно
          сменить после повтора, поэтому на месте ленты только причина и «Повторить». */}
      {staleDay && loadError !== null ? (
        <>
          <BookingDateNav {...dateNav} />
          <LoadFailureState
            title={t('op.booking.load.failedTitle')}
            failure={loadError}
            onRetry={() => setReloadVersion((v) => v + 1)}
          />
        </>
      ) : (
      <section className={`booking-layout${drawerMode ? ' with-drawer' : ''}`}>
        <BookingTimeline
          groups={groups}
          axis={axis}
          nowMs={nowMs}
          loading={loadStatus === 'loading'}
          showSkeleton={showSkeleton}
          selectedReservationId={selectedReservationId}
          previewBlock={previewBlock}
          unseated={unplaced}
          {...dateNav}
          onSelectBlock={(item) => openDetailDrawer(item.reservationId)}
          onCellCreate={openCreateDrawerForCell}
          onSeatsCreate={openGroupDrawer}
          onSeatToggle={toggleDraftSeat}
        />

        {drawerMode && (
          <BookingDrawer
            mode={drawerMode}
            selected={selectedItem}
            freeSeats={readySeats}
            moveTargets={moveTargets}
            allSeats={floorMap.seats}
            draft={draft}
            busy={reservationBusy}
            canManage={canManageReservations}
            canStartSessions={backend !== null && hasPermission(backend.session, permissionNames.startSession)}
            currencyCode={currencyCode}
            conflict={conflict}
            seatConflict={singleSeatConflict}
            groupConflicts={mergedGroupConflicts}
            groupSize={selectedGroupSize}
            searchClients={searchClients}
            reputation={reputation}
            onClose={() => setDrawerMode(null)}
            onChangeDraft={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            onCreate={createReservation}
            onCreateGroup={createGroupReservation}
            onRemoveSeat={removeGroupSeat}
            onCancelGroup={cancelReservationGroup}
            onStart={openReservationStart}
            onSeat={seatReservation}
            onMove={moveReservation}
            onReschedule={rescheduleReservation}
            onCancel={cancelReservation}
            onReject={rejectReservation}
            onMarkNoShow={markNoShow}
            onConfirm={(item) => confirmReservation(item, t('op.booking.requests.acceptLabel', { client: item.customerName }))}
            onOpenMap={onOpenSeat}
          />
        )}

        {startDialogOpen && selectedItem && (
          <Dialog
            title={t('op.booking.start.title')}
            subtitle={`${selectedItem.seatName} · ${selectedItem.customerName}`}
            onClose={() => setStartDialogOpen(false)}
            closeDisabled={reservationBusy || startAttemptUnresolved}
          >
            {Date.now() < selectedItem.startMs && (
              <div className="booking-start-warning" role="note">
                {t('op.booking.start.earlyWarning', { time: formatTime(new Date(selectedItem.startMs).toISOString()) })}
              </div>
            )}
            <SessionStartForm
              seatName={selectedItem.seatName}
              zoneId={floorMap.seats.find((seat) => seat.id === selectedItem.seatId)?.zoneId}
              currencyCode={currencyCode}
              disabled={reservationBusy || startAttemptUnresolved}
              value={startSelection}
              onChange={setStartSelection}
              fixedClient={selectedItem.playerAccountId ? {
                playerAccountId: selectedItem.playerAccountId,
                name: selectedItem.customerName,
                phoneNumber: selectedItem.phoneNumber,
                // Кошелёк и долг: с Карты форма их знает и подсказывает «хватит на N минут», а из
                // брони приезжали нули — тот же запуск, а подсказки нет.
                balanceMinorUnits: startClientWallet?.balanceMinorUnits ?? null,
                debtMinorUnits: startClientWallet?.debtMinorUnits ?? 0
              } : null}
              loadTariffs={loadStartTariffs}
              loadPackages={loadStartPackages}
              onValidityChange={(valid) => setStartFormValid(valid)}
              onChargeChange={setStartCharge}
            />
            {needsShift && <ShiftClosedNotice session={backend?.session ?? null} messageKey="op.map.shiftClosed.start" />}
            {feedback.state === 'failed' && feedback.detail && <p className="checkout-error" role="alert">{feedback.detail}</p>}
            <div className="critical-confirmation-actions">
              <button type="button" disabled={reservationBusy || startAttemptUnresolved} onClick={() => setStartDialogOpen(false)}>{t('common.cancel')}</button>
              {feedback.state === 'failed' && <button type="button" disabled={reservationBusy} onClick={() => {
                // Оператор решил: прошлой попытки не было. Её ключ забываем явно — даже с той
                // же просьбой следующее нажатие будет новой попыткой.
                if (startAttempt !== null) retryKeys.forget('reservation-session-start', [selectedItem.reservationId, startAttempt]);
                setStartVersion(selectedItem.version);
                setStartAttempt(null);
                setStartAttemptUnresolved(false);
                setFeedback(emptyFeedback);
              }}>{t('op.booking.start.newAttempt')}</button>}
              <button type="button" className="cta-primary" disabled={reservationBusy || needsShift || !startFormValid || !isReservationStartable(selectedItem.state)}
                aria-describedby={startBlocked.describedBy}
                onClick={() => void submitReservationStart()}>{t('op.booking.start.submit')}</button>
            </div>
            {startBlocked.hint}
          </Dialog>
        )}
      </section>
      )}
    </main>
  );
}
