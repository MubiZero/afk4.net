import { useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { useI18n } from '@afk4/i18n';
import { ApiError, isOutcomeUnknown } from '@afk4/http';
import { isStaleSessionVersion, projectOperatorError, isServerUnreachable } from './apiErrors';
import { refreshOperatorSession, isUnauthorizedStaffAuthError, type OperatorAuthSession } from './authClient';
import {
  createFixtureFloorMapState,
  hydrateFloorMapStateFromCache,
  isPendingSeatCommand,
  refreshFloorMapRemaining,
  type OperatorFloorMapState
} from './floorMapState';
import { loadFloorMapCache } from './floorMapCache';
import {
  acknowledgeAction,
  enqueueAction,
  outboxForBranch,
  reconcileActionOutbox,
  type OperatorActionOutboxEntry,
  type OperatorCommandType
} from './actionOutbox';
import type { SeatSummary } from './operatorData';
import { realtimeRetryDelayMs } from './operatorRealtime';
import { retryKeys } from './unsettledKeys';
import type {
  AuthStatus,
  OperatorConfig,
  OperatorBackendContext,
  SeatActionResult,
  SeatActionRequest,
  PcControlActionId,
  PcControlActionOptions,
  PcControlActionResult
} from './operatorTypes';
import type { SessionActionResponse } from './operatorApiClients';
import { permissionNames, hasPermission } from './operatorPermissions';
import {
  defaultSessionDurationMinutes,
  serverBillingMode,
  createAuthenticatedOperatorClients,
  isUnauthorizedPlatformError,
  clearStoredOperatorSession,
  loadBackendFloorMapState,
  createIdempotencyKey,
  requireBackend,
  describeSeatActionResult,
  describeDispatchedDeviceCommand,
  describeTechModeResult,
  projectAuthSignInError
} from './operatorHelpers';

type Translate = ReturnType<typeof useI18n>['t'];

// Перечитанная карта не сбрасывает выбор кассира на первое место, если его место всё ещё в зале.
function keepSelectedSeat(currentSeatId: string, nextState: OperatorFloorMapState): string {
  return nextState.seats.some((seat) => seat.id === currentSeatId)
    ? currentSeatId
    : nextState.seats[0]?.id ?? '';
}

export interface UseFloorMapOptions {
  config: OperatorConfig;
  t: Translate;
  authStatus: AuthStatus;
  authSession: OperatorAuthSession | null;
  // Активный филиал (реактивный выбор из свитчера — Task 11), а не выведенный внутри хука через
  // замороженный 2-арг resolveActiveBranchId; свитчер должен переносить сюда И загрузку карты,
  // И billing-действия (start/extend/transfer/checkout/end), иначе оператор видит новый филиал,
  // но оперирует старым.
  activeBranchId: string | null;
  backendContext: OperatorBackendContext | null;
  setAuthSession: Dispatch<SetStateAction<OperatorAuthSession | null>>;
  setAuthStatus: Dispatch<SetStateAction<AuthStatus>>;
  setAuthError: Dispatch<SetStateAction<string | null>>;
}

export interface FloorMap {
  floorMap: OperatorFloorMapState;
  floorMapRef: MutableRefObject<OperatorFloorMapState>;
  displayedFloorMap: OperatorFloorMapState;
  selectedSeat: SeatSummary | null;
  selectedSeatId: string;
  setSelectedSeatId: Dispatch<SetStateAction<string>>;
  setFloorMap: Dispatch<SetStateAction<OperatorFloorMapState>>;
  offlineActionAudit: string[];
  /** Перечитать карту молча: раскладку и привязки ПК меняют без событий в канал. */
  reloadFloorMap: () => void;
  handleSeatAction: (request: SeatActionRequest) => Promise<SeatActionResult>;
  handleResolveAssistance: (seat: SeatSummary) => Promise<PcControlActionResult>;
  handlePcControlAction: (seat: SeatSummary, action: PcControlActionId, options?: PcControlActionOptions) => Promise<PcControlActionResult>;
}

// Owns the operator floor map: authoritative load (with token-refresh + offline-cache fallback), the
// live 1s remaining-time tick, seat lifecycle actions, and offline lock/unlock queue draining.
export function useFloorMap({
  config,
  t,
  authStatus,
  authSession,
  activeBranchId,
  backendContext,
  setAuthSession,
  setAuthStatus,
  setAuthError
}: UseFloorMapOptions): FloorMap {
  const [floorMap, setFloorMap] = useState<OperatorFloorMapState>(() => createFixtureFloorMapState());
  const floorMapRef = useRef(floorMap);
  const [selectedSeatId, setSelectedSeatId] = useState('');
  const [offlineActionAudit, setOfflineActionAudit] = useState<string[]>([]);
  // Повтор загрузки, пока карта показывает офлайн-снимок: каждое увеличение перезапускает загрузку.
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const drainingRef = useRef(false);

  // Остаток — на момент загрузки; дальше его ведёт каждое место само (useLiveSeat). Секундный тик
  // здесь перерисовывал всю Панель каждую секунду, пока в зале шла хоть одна сессия.
  const displayedFloorMap = useMemo(
    () => refreshFloorMapRemaining(floorMap, t, Date.now()),
    [floorMap, t]
  );
  const selectedSeat = displayedFloorMap.seats.find((seat) => seat.id === selectedSeatId) ?? displayedFloorMap.seats[0] ?? null;

  useEffect(() => {
    floorMapRef.current = floorMap;
  }, [floorMap]);

  useEffect(() => {
    if (authStatus !== 'signed-in' || authSession === null) {
      setFloorMap(createFixtureFloorMapState());
      setSelectedSeatId('');
      return undefined;
    }

    const branchId = activeBranchId;
    if (!branchId) {
      setFloorMap((current) => ({
        ...current,
        loadStatus: 'failed',
        error: t('op.dashboard.noBranch')
      }));
      return undefined;
    }

    let disposed = false;

    // Повтор поверх офлайн-снимка того же филиала идёт молча: скелетон на месте зала при каждой
    // попытке мигал бы у кассира весь обрыв.
    // Так же молча перечитывается и живая карта того же филиала (возврат на «Карту», опрос).
    setFloorMap((current) => (current.isOffline || current.loadStatus === 'ready') && current.branchId === branchId
      ? current
      : {
          ...current,
          branchId,
          loadStatus: 'loading',
          serverUnreachable: false,
          error: null
        });

    void (async () => {
      try {
        const requestedAtMs = Date.now();
        const nextState = await loadBackendFloorMapState(config, authSession, branchId, t);
        if (disposed) {
          return;
        }

        // Пока ответ шёл (плохой интернет), карту уже обновило действие администратора или канал:
        // старый ответ вернул бы только что занятое место в свободные.
        setFloorMap((current) => current.loadStatus === 'ready' && !current.isOffline && current.branchId === branchId
          && (current.cachedAtMs ?? 0) > requestedAtMs
          ? current
          : nextState);
        setSelectedSeatId((current) => keepSelectedSeat(current, nextState));
      } catch (error) {
        if (isUnauthorizedPlatformError(error)) {
          try {
            const nextSession = await refreshOperatorSession();
            // A token refresh doesn't move the operator's chosen branch — reuse the reactive
            // activeBranchId prop rather than re-deriving it from the refreshed session.
            const nextBranchId = activeBranchId;
            if (!nextBranchId) {
              throw new Error(t('op.dashboard.noBranch'));
            }

            const nextState = await loadBackendFloorMapState(config, nextSession, nextBranchId, t);
            if (disposed) {
              return;
            }

            setAuthSession(nextSession);
            setFloorMap(nextState);
            setSelectedSeatId((current) => keepSelectedSeat(current, nextState));
            return;
          } catch (refreshError) {
            if (!isUnauthorizedStaffAuthError(refreshError)) {
              // Транзиентный сбой refresh (сеть/5xx) или временно нет активного филиала — это НЕ
              // то же самое, что отозванный/просроченный refresh-токен (401). Сессия может быть ещё
              // годной, поэтому её не стираем и не форсим релогин — показываем ошибку карты и
              // остаёмся signed-in (тот же класс фикса, что useOperatorAuth уже применяет к
              // silent-refresh на старте).
              if (disposed) {
                return;
              }

              setFloorMap((current) => ({
                ...current,
                branchId,
                loadStatus: 'failed',
                serverUnreachable: isServerUnreachable(refreshError),
                error: projectOperatorError(refreshError, t).detail
              }));
              return;
            }

            await clearStoredOperatorSession();
            if (disposed) {
              return;
            }

            setAuthSession(null);
            setAuthStatus('signed-out');
            setAuthError(projectAuthSignInError(refreshError, t));
            setFloorMap(createFixtureFloorMapState());
            setSelectedSeatId('');
            return;
          }
        }

        if (disposed) {
          return;
        }

        // Platform unreachable: hydrate the last-known-good snapshot into a read-only mirror (§6.5).
        // Fall back to the error surface only when there is nothing cached for this branch.
        const cached = loadFloorMapCache(branchId);
        if (cached) {
          const degraded = hydrateFloorMapStateFromCache(cached, branchId, t);
          setFloorMap(degraded);
          setSelectedSeatId((current) => current || degraded.seats[0]?.id || '');
          return;
        }

        setFloorMap((current) => ({
          ...current,
          branchId,
          loadStatus: 'failed',
          serverUnreachable: isServerUnreachable(error),
          error: projectOperatorError(error, t).detail
        }));
      }
    })();

    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus, authSession, activeBranchId, config.platformBaseUrl, reloadAttempt]);

  // Офлайн-снимок раньше висел до перезапуска Панели: после обрыва карту ничто не перечитывало.
  // Теперь каждая неудачная попытка (новый снимок из кэша) назначает следующую с нарастающей
  // паузой до 30 с, а возврат сети в браузере будит попытку сразу.
  const offlineRetriesRef = useRef(0);
  useEffect(() => {
    if (!floorMap.isOffline) {
      offlineRetriesRef.current = 0;
      return undefined;
    }

    const retry = () => setReloadAttempt((attempt) => attempt + 1);
    const timeoutId = window.setTimeout(retry, realtimeRetryDelayMs(offlineRetriesRef.current++));
    window.addEventListener('online', retry);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener('online', retry);
    };
  }, [floorMap]);

  // Очередь блокировок досылается при любом возврате живой карты — и своей загрузкой, и
  // перечитыванием после переподключения realtime. Раньше только при первой загрузке, и
  // поставленное в офлайне ждало перезапуска Панели.
  useEffect(() => {
    if (floorMap.source === 'backend' && !floorMap.isOffline && floorMap.loadStatus === 'ready') {
      void drainQueuedActions(floorMap.seats);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floorMap.source, floorMap.isOffline, floorMap.loadStatus]);

  const runSeatAction = async (request: SeatActionRequest): Promise<SeatActionResult> => {
    const session = authSession;
    if (session === null) {
      throw new Error(t('op.shell.err.notSignedIn'));
    }

    const branchId = activeBranchId;
    if (!branchId) {
      throw new Error(t('op.dashboard.noBranch'));
    }

    if (floorMap.source !== 'backend') {
      throw new Error(t('op.shell.err.mapNotLoaded'));
    }

    if (isPendingSeatCommand(request.seat)) {
      throw new Error(t('op.map.panel.confirmStatusPending'));
    }

    const clients = createAuthenticatedOperatorClients(config, session);
    // Каждое действие над сессией несёт версию, которую оператор видел. Сервер её проверяет и
    // отвечает 409 `stale_version`, если сессию успели изменить: иначе теряется не одновременный
    // доступ (его ловит база), а устаревший взгляд — второй оператор продлил, первый завершил по
    // прежнему виду, и продление исчезло молча.
    // Ключ нажатия держится, пока исход неизвестен (retryKeys): повтор после обрыва получит
    // исходный ответ сервера, а не «место занято» или «устарело» за уже сделанное.
    let response: SessionActionResponse;
    // Действие над идущей сессией: намерение — без версии и цены (они меняются между нажатиями),
    // тело первой попытки повторяется дословно.
    const onSession = async <B, R>(
      operation: string,
      sessionId: string,
      intent: unknown,
      body: B,
      send: (idempotencyKey: string, first: B) => Promise<R>
    ): Promise<R> => {
      const result = await retryKeys.settle(operation, [sessionId, intent], body, send);
      retryKeys.forgetAbout(sessionId);
      return result;
    };
    if (request.type === 'start') {
      if (!hasPermission(session, permissionNames.startSession)) {
        throw new Error(t('op.shell.err.noPermStart'));
      }

      if (request.seat.tone !== 'ready' || request.seat.activeSessionId) {
        throw new Error(t('op.shell.err.pcNotReady'));
      }

      const billing = request.billing;
      const isOpenTab = request.durationMode === 'open';
      const start = {
        organizationId: session.organizationId,
        seatId: request.seat.id,
        durationMode: isOpenTab ? 'open' : 'fixed',
        durationMinutes: isOpenTab ? null : (request.durationMinutes ?? defaultSessionDurationMinutes),
        tariffRuleVersionId: billing.tariffRuleVersionId,
        playerAccountId: billing.playerAccountId ?? null,
        billingMode: serverBillingMode(billing.mode, isOpenTab ? 'open' : 'fixed', request.isComp ?? false),
        tariffVersionId: billing.tariffVersionId ?? null,
        playerPackageId: billing.playerPackageId ?? null,
        isComp: request.isComp ?? false,
        compReason: request.compReason ?? null,
        // Сумма, которую оператор назвал гостю: сменился тариф — сервер откажет, а не возьмёт другую.
        expectedChargeMinorUnits: request.expectedChargeMinorUnits ?? null
      };
      response = await retryKeys.settle('session-start', [branchId, start], start, (idempotencyKey, first) =>
        clients.sessions.startGuestSession(branchId, { ...first, idempotencyKey }));
    } else if (request.type === 'extend') {
      if (!hasPermission(session, permissionNames.extendSession)) {
        throw new Error(t('op.shell.err.noPermExtend'));
      }

      if (!request.seat.activeSessionId) {
        throw new Error(t('op.map.panel.noActiveSession'));
      }

      const billing = request.billing;
      const sessionId = request.seat.activeSessionId;
      const extend = {
        additionalMinutes: request.minutes,
        tariffRuleVersionId: billing.tariffRuleVersionId,
        expectedVersion: request.seat.sessionVersion ?? null,
        playerAccountId: billing.playerAccountId ?? null,
        billingMode: billing.mode === 'guest' ? '' : billing.mode,
        tariffVersionId: billing.tariffVersionId ?? null,
        playerPackageId: billing.playerPackageId ?? null,
        expectedChargeMinorUnits: request.expectedChargeMinorUnits ?? null
      };
      const asked = { minutes: request.minutes, billingMode: extend.billingMode };
      response = await onSession('session-extend', sessionId, asked, extend, (idempotencyKey, first) =>
        clients.sessions.extendSession(sessionId, { ...first, idempotencyKey }));
    } else if (request.type === 'transfer') {
      if (!hasPermission(session, permissionNames.transferSession)) {
        throw new Error(t('op.shell.err.noPermTransfer'));
      }

      if (!request.seat.activeSessionId) {
        throw new Error(t('op.map.panel.noActiveSession'));
      }

      const sessionId = request.seat.activeSessionId;
      const transfer = { targetSeatId: request.targetSeatId, expectedVersion: request.seat.sessionVersion ?? null };
      response = await onSession('session-transfer', sessionId, request.targetSeatId, transfer, (idempotencyKey, first) =>
        clients.sessions.transferSession(sessionId, { ...first, idempotencyKey }));
    } else if (request.type === 'pause' || request.type === 'resume') {
      if (!hasPermission(session, permissionNames.pauseSession)) {
        throw new Error(t('op.shell.err.noPermPause'));
      }

      if (!request.seat.activeSessionId) {
        throw new Error(t('op.map.panel.noActiveSession'));
      }

      const sessionId = request.seat.activeSessionId;
      const change = { reason: 'operator', expectedVersion: request.seat.sessionVersion ?? null };
      const pause = request.type === 'pause';
      response = await onSession(`session-${request.type}`, sessionId, null, change, (idempotencyKey, first) => pause
        ? clients.sessions.pauseSession(sessionId, { ...first, idempotencyKey })
        : clients.sessions.resumeSession(sessionId, { ...first, idempotencyKey }));
    } else if (request.type === 'checkout') {
      if (!hasPermission(session, permissionNames.endSession)) {
        throw new Error(t('op.shell.err.noPermCheckout'));
      }

      if (!request.seat.activeSessionId) {
        throw new Error(t('op.map.panel.noActiveSession'));
      }

      const sessionId = request.seat.activeSessionId;
      const checkout = {
        organizationId: session.organizationId,
        payments: request.payments,
        expectedVersion: request.seat.sessionVersion ?? null
      };
      response = await onSession('session-checkout', sessionId, request.payments, checkout, (idempotencyKey, first) =>
        clients.sessions.checkoutSession(sessionId, { ...first, idempotencyKey }));
    } else {
      if (!hasPermission(session, permissionNames.endSession)) {
        throw new Error(t('op.shell.err.noPermEnd'));
      }

      if (!request.seat.activeSessionId) {
        throw new Error(t('op.map.panel.noActiveSession'));
      }

      const sessionId = request.seat.activeSessionId;
      const unpaidReason = request.unpaidReason ?? null;
      const end = { reason: 'operator', expectedVersion: request.seat.sessionVersion ?? null, unpaidReason };
      response = await onSession('session-end', sessionId, unpaidReason, end, (idempotencyKey, first) =>
        clients.sessions.endSession(sessionId, { ...first, idempotencyKey }));
    }

    const detail = await describeSeatActionResult(clients, session, request.seat, response, t);
    const nextState = await loadBackendFloorMapState(config, session, branchId, t);
    const preferredSeatId = request.type === 'transfer' ? request.targetSeatId : request.seat.id;
    setFloorMap(nextState);
    setSelectedSeatId(nextState.seats.some((seat) => seat.id === preferredSeatId)
      ? preferredSeatId
      : nextState.seats[0]?.id ?? '');
    return { detail };
  };

  // On reconnect (§6.5): replay queued lock/unlock against the now-authoritative map; drop actions whose
  // seat or session moved on while offline, recording an operator-visible audit note (D9).
  const drainQueuedActions = async (liveSeats: SeatSummary[]): Promise<void> => {
    // Очередь общая на все филиалы этого ПК: карта филиала сверяет и стирает только его команды, а команды
    // другого филиала ждут, когда откроют его карту.
    const pending = activeBranchId ? outboxForBranch(activeBranchId) : [];
    if (pending.length === 0 || drainingRef.current) {
      return;
    }

    drainingRef.current = true;
    try {
      await replayQueuedActions(pending, liveSeats);
    } finally {
      drainingRef.current = false;
    }
  };

  const replayQueuedActions = async (pending: OperatorActionOutboxEntry[], liveSeats: SeatSummary[]): Promise<void> => {

    const { replay, dropped } = reconcileActionOutbox(pending, liveSeats, t);
    for (const drop of dropped) {
      acknowledgeAction(drop.entry.idempotencyKey);
    }
    if (dropped.length > 0) {
      setOfflineActionAudit((current) => [...current, ...dropped.map((drop) => drop.note)]);
    }

    if (replay.length === 0) {
      return;
    }

    const nextBackend = backendContext;
    if (nextBackend === null || !hasPermission(nextBackend.session, permissionNames.dispatchDeviceCommand)) {
      return;
    }

    const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
    for (const entry of replay) {
      try {
        // Ключ из очереди: ответ на прошлую попытку мог потеряться, и тогда сервер узнает повтор.
        await clients.devices.dispatchDeviceCommand(entry.deviceId, {
          type: entry.commandType,
          payload: { reason: 'operator-offline-replay', source: 'operator-map', seatId: entry.seatId },
          idempotencyKey: entry.idempotencyKey
        });
        acknowledgeAction(entry.idempotencyKey);
      } catch {
        // Connectivity dropped again mid-drain; keep the rest queued for the next refresh.
        break;
      }
    }
  };

  /**
   * Оператор подошёл к месту, которое его звало. Карта перечитывается сразу: значок вызова
   * должен исчезнуть у всех, кто смотрит на этот зал, а не только у того, кто нажал.
   */
  const handleResolveAssistance = async (seat: SeatSummary): Promise<PcControlActionResult> => {
    const nextBackend = requireBackend(backendContext, t);
    if (!seat.deviceId) {
      throw new Error(t('op.shell.err.noDevice'));
    }

    if (!hasPermission(nextBackend.session, permissionNames.resolveAssistanceRequest)) {
      throw new Error(t('op.shell.err.noPermDispatch'));
    }

    const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
    await clients.devices.resolveAssistanceRequest(seat.deviceId, { organizationId: nextBackend.session.organizationId });

    if (authSession !== null && activeBranchId) {
      setFloorMap(await loadBackendFloorMapState(config, authSession, activeBranchId, t));
    }

    return { detail: t('op.map.menu.resolveAssistanceHint') };
  };

  /**
   * Команда ПК с ключом нажатия: повтор после обрыва связи уходит с тем же ключом, и сервер
   * отдаёт уже записанную команду. Сообщение с другим текстом — другое нажатие.
   */
  const dispatchOnce = (
    clients: ReturnType<typeof createAuthenticatedOperatorClients>,
    deviceId: string,
    type: PcControlActionId,
    payload: Record<string, string>
  ) => retryKeys.send(
    `device-${type}`,
    [deviceId, payload],
    (idempotencyKey) => clients.devices.dispatchDeviceCommand(deviceId, { type, payload, idempotencyKey })
  );

  const handlePcControlAction = async (
    seat: SeatSummary,
    action: PcControlActionId,
    options?: PcControlActionOptions
  ): Promise<PcControlActionResult> => {
    const nextBackend = requireBackend(backendContext, t);
    if (!seat.deviceId) {
      throw new Error(t('op.shell.err.noDevice'));
    }

    const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
    if (action === 'status') {
      if (!hasPermission(nextBackend.session, permissionNames.viewDiagnostics) ||
        !hasPermission(nextBackend.session, permissionNames.viewDeviceDetail)) {
        throw new Error(t('op.shell.err.noPermDiag'));
      }

      const [device, diagnostics] = await Promise.all([
        clients.devices.getDeviceDetail(seat.deviceId),
        clients.diagnostics.getDiagnostics(nextBackend.branchId)
      ]);

      return { detail: describeTechModeResult(seat, device, diagnostics, t) };
    }

    if (action === 'lock' || action === 'unlock') {
      if (!hasPermission(nextBackend.session, permissionNames.dispatchDeviceCommand)) {
        throw new Error(t('op.shell.err.noPermDispatch'));
      }

      // Offline (§6.5): queue the idempotent lock/unlock locally instead of dispatching; it replays (or is
      // dropped if superseded) on reconnect. Billing actions stay online-only (D2) and are gated elsewhere.
      if (floorMapRef.current.isOffline) {
        enqueueAction({
          idempotencyKey: createIdempotencyKey(`device-${action}`),
          branchId: nextBackend.branchId,
          deviceId: seat.deviceId,
          seatId: seat.id,
          seatName: seat.name,
          commandType: action as OperatorCommandType,
          expectedSessionId: seat.activeSessionId ?? null,
          queuedAtMs: Date.now()
        });
        return { detail: t('op.shell.queuedCommand', { action }) };
      }

      const command = await dispatchOnce(clients, seat.deviceId, action, {
        reason: 'operator-pc-control',
        source: 'operator-map',
        seatId: seat.id
      });
      return { detail: await describeDispatchedDeviceCommand(clients, nextBackend.session, seat, command, t) };
    }

    if (action === 'maintenance-on' || action === 'maintenance-off') {
      // Обслуживание закрывает ПК для игроков — своё право, не у каждого, кто может его запереть.
      if (!hasPermission(nextBackend.session, permissionNames.maintainDevice)) {
        throw new Error(t('op.shell.err.noPermMaintain'));
      }

      const command = await dispatchOnce(clients, seat.deviceId, action, {
        reason: 'operator-pc-control',
        source: 'operator-map',
        seatId: seat.id
      });
      // Карта должна сразу показать «обслуживание» или «свободен», а не ждать следующего опроса.
      if (authSession !== null && activeBranchId) {
        setFloorMap(await loadBackendFloorMapState(config, authSession, activeBranchId, t));
      }
      return { detail: await describeDispatchedDeviceCommand(clients, nextBackend.session, seat, command, t) };
    }

    if (action === 'reboot' || action === 'shutdown' || action === 'wake' || action === 'sign-out' || action === 'message') {
      if (!hasPermission(nextBackend.session, permissionNames.dispatchDeviceCommand)) {
        throw new Error(t('op.shell.err.noPermDispatch'));
      }

      const payload: Record<string, string> = { reason: 'operator-pc-control', source: 'operator-map', seatId: seat.id };
      if (action === 'message') {
        payload.text = options?.text ?? '';
      }

      const command = await dispatchOnce(clients, seat.deviceId, action, payload);
      // Выключенный ПК будит сосед по сети: команда записана на соседа, и спрашивать её статус у
      // этого ПК бесполезно — честнее сказать, как это работает.
      if (action === 'wake') {
        return { detail: t('op.pc.wakeSent') };
      }
      return { detail: await describeDispatchedDeviceCommand(clients, nextBackend.session, seat, command, t) };
    }

    throw new Error(t('op.shell.err.commandUnsupported'));
  };

  /**
   * Устаревший взгляд лечится только свежим.
   *
   * Сервер отвечает 409 `stale_version`, когда сессию успели изменить с тех пор, как оператор её
   * открыл. Без обновления карты он повторит то же действие с той же старой версией и упрётся в
   * тот же отказ; отказ при этом остаётся — решает человек, а не экран за него.
   */
  const handleSeatAction = async (request: SeatActionRequest): Promise<SeatActionResult> => {
    try {
      return await runSeatAction(request);
    } catch (error) {
      // И после обрыва с неизвестным исходом: место на карте — единственное, что скажет правду.
      const unknown = (error instanceof ApiError || error instanceof TypeError) && isOutcomeUnknown(error);
      if ((unknown || isStaleSessionVersion(error)) && authSession !== null && activeBranchId) {
        try {
          setFloorMap(await loadBackendFloorMapState(config, authSession, activeBranchId, t));
        } catch {
          // Связи всё ещё нет: отказ ниже важнее, а карта перечитается сама.
          if (!unknown) throw error;
        }
      }
      throw unknown ? new Error(t('op.map.panel.outcomeUnknown')) : error;
    }
  };

  return {
    floorMap,
    floorMapRef,
    displayedFloorMap,
    selectedSeat,
    selectedSeatId,
    setSelectedSeatId,
    setFloorMap,
    offlineActionAudit,
    reloadFloorMap: () => setReloadAttempt((attempt) => attempt + 1),
    handleSeatAction,
    handleResolveAssistance,
    handlePcControlAction
  };
}
