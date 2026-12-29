import { useCallback, useEffect, useMemo, useState } from 'react';
import { nextStepIn } from './navigationIntent';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import { WifiOff } from 'lucide-react';
import { useI18n } from '@afk4/i18n';
import { FilterChip, SectionHeader, Alert, useEscapeToClose } from '@afk4/ui/react';
import { projectOperatorError } from './apiErrors';
import { useDeferredFlag } from '@afk4/ui/react';
import { offlineBannerText, refreshSeatRemaining, type OperatorFloorMapState } from './floorMapState';
import { SEAT_TIME_LOW_SECONDS } from './seatTilePresentation';
import { ShiftClosedNotice } from './ShiftClosedNotice';
import { useOfflineDeskContext } from './offline/useOfflineDesk';
import type { OperatorAuthSession } from './authClient';
import type { Feedback, MapFilterId, PcControlActionId, PcControlActionOptions, PcControlActionResult, SeatActionRequest, SeatActionResult } from './operatorTypes';
import type { SeatSummary } from './operatorData';
import {
  countByMapFilter,
  emptyFeedback,
  guestBillingSelection,
  mapFilterOptions,
  matchesMapFilter,
  projectOperatorFacingError,
  zoneLabel
} from './operatorHelpers';
import { hasPermission, permissionNames } from './operatorPermissions';
import { buildBulkMenu, buildSeatMenu, type SeatMenuItem } from './seatMenu';
import { SeatSelectionBar } from './SeatSelectionBar';
import { PcCommandDialog } from './pc/PcCommandDialog';
import { planBulk, type BulkPlan } from './pc/pcBulk';
import { PC_COMMAND_CONFIRM, PC_COMMAND_LABELS, type PcCommandOrLock } from './pc/pcCommandCopy';
import { EmptyState, FeedbackNotice, Skeleton } from './operatorPrimitives';
import { SeatContextMenu } from './SeatContextMenu';
import { SeatTile } from './SeatTile';
import { useFeedbackToasts } from './useFeedbackToasts';
import { useClubSuspended } from './billing/clubStatus';

/**
 * Остаток на плитках тикает сам, а счётчики и фильтр пересчитываются только тогда, когда чья-то
 * сессия переходит порог: «осталось десять минут» или «время вышло». Ждать новых данных нельзя —
 * сердцебиения без новостей карту не перерисовывают, а секундный тик перерисовывал бы весь зал.
 */
function useSeatsAtThresholds(loaded: SeatSummary[]): SeatSummary[] {
  const { t } = useI18n();
  const [tick, setTick] = useState(0);
  const seats = useMemo(
    () => loaded.map((seat) => refreshSeatRemaining(seat, t, Date.now())),
    // tick — повод пересчитать на «сейчас».
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded, t, tick]
  );
  useEffect(() => {
    const now = Date.now();
    const ahead = seats
      .filter((seat) => seat.hasActiveSession && seat.sessionState !== 'Paused' && seat.remainingDeadlineMs != null)
      .flatMap((seat) => [seat.remainingDeadlineMs! - SEAT_TIME_LOW_SECONDS * 1000, seat.remainingDeadlineMs!])
      .filter((at) => at > now);
    if (ahead.length === 0) return undefined;
    const timer = window.setTimeout(() => setTick((value) => value + 1), Math.min(...ahead) - now + 50);
    return () => window.clearTimeout(timer);
  }, [seats]);
  return seats;
}

export function MapWorkspace({
  floorMap,
  session,
  actionsEnabled,
  shiftClosed = false,
  selectedSeatId,
  activeFilter,
  offlineActionAudit,
  onSelectSeat,
  onStartSeat,
  onFilterChange,
  onPcControlAction,
  onResolveAssistance,
  onSeatAction
}: {
  floorMap: OperatorFloorMapState;
  session: OperatorAuthSession | null;
  actionsEnabled: boolean;
  shiftClosed?: boolean;
  selectedSeatId: string;
  activeFilter: MapFilterId;
  offlineActionAudit: string[];
  onSelectSeat: (seatId: string) => void;
  onStartSeat?: (seatId: string) => void;
  onFilterChange: (filter: MapFilterId) => void;
  onPcControlAction: (seat: SeatSummary, action: PcControlActionId, options?: PcControlActionOptions) => Promise<PcControlActionResult>;
  onResolveAssistance: (seat: SeatSummary) => Promise<PcControlActionResult>;
  onSeatAction: (request: SeatActionRequest) => Promise<SeatActionResult>;
}) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);
  const [seatMenu, setSeatMenu] = useState<{ seat: SeatSummary; x: number; y: number; bulk: boolean } | null>(null);
  // Выбранные для общей команды места — отдельно от места, открытого в карточке: карточка одна,
  // а перезагружают сразу ряд.
  const [picked, setPicked] = useState<string[]>([]);
  const [pickAnchor, setPickAnchor] = useState<string | null>(null);
  const [commandPlan, setCommandPlan] = useState<BulkPlan | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const clubSuspended = useClubSuspended();
  const seatMenuCaps = useMemo(() => ({
    actionsEnabled,
    canStart: !clubSuspended && hasPermission(session, permissionNames.startSession),
    canExtend: !clubSuspended && hasPermission(session, permissionNames.extendSession),
    canLockUnlock: hasPermission(session, permissionNames.dispatchDeviceCommand),
    canResolveAssistance: hasPermission(session, permissionNames.resolveAssistanceRequest),
    canPause: !clubSuspended && hasPermission(session, permissionNames.pauseSession),
    canMaintain: hasPermission(session, permissionNames.maintainDevice)
  }), [actionsEnabled, clubSuspended, session]);
  const pcAccess = useMemo(
    () => ({ canDispatch: seatMenuCaps.canLockUnlock, canMaintain: seatMenuCaps.canMaintain }),
    [seatMenuCaps]
  );
  const seats = useSeatsAtThresholds(floorMap.seats);
  const visibleSeats = useMemo(
    () => seats.filter((seat) => matchesMapFilter(seat, activeFilter)),
    [activeFilter, seats]
  );
  // Группируем места по залам в порядке появления (сорт уже задан floorMapState).
  const zoneGroups = useMemo(() => {
    const groups: { zone: string; seats: SeatSummary[] }[] = [];
    const indexByZone = new Map<string, number>();
    for (const seat of visibleSeats) {
      const at = indexByZone.get(seat.zone);
      if (at === undefined) {
        indexByZone.set(seat.zone, groups.length);
        groups.push({ zone: seat.zone, seats: [seat] });
      } else {
        groups[at].seats.push(seat);
      }
    }
    return groups;
  }, [visibleSeats]);
  const selectedSeat = floorMap.seats.find((seat) => seat.id === selectedSeatId) ?? null;
  const isLoadingSeats = floorMap.seats.length === 0 && (floorMap.loadStatus === 'loading' || floorMap.loadStatus === 'idle');
  const showSeatSkeleton = useDeferredFlag(isLoadingSeats);
  const offlineDesk = useOfflineDeskContext();
  const offlineBanner = offlineBannerText(floorMap, t, offlineDesk ? offlineDesk.unavailableReason : 'none');
  const selectedSeatVisible = visibleSeats.some((seat) => seat.id === selectedSeatId);
  const pickedSeats = useMemo(
    () => picked.map((id) => floorMap.seats.find((seat) => seat.id === id)).filter((seat): seat is SeatSummary => seat !== undefined),
    [floorMap.seats, picked]
  );

  const clearPicks = useCallback(() => {
    setPicked([]);
    setPickAnchor(null);
  }, []);

  // Сменили фильтр — выбор сбрасывается: иначе общая команда ушла бы и на места, которых на экране
  // уже нет.
  useEffect(() => clearPicks(), [activeFilter, clearPicks]);

  // Ctrl/⌘-клик добавляет место или убирает его; Shift-клик — все места подряд от прошлого выбора
  // в том порядке, в каком они видны на карте.
  const pickSeat = (seat: SeatSummary, mode: 'toggle' | 'range') => {
    if (mode === 'range' && pickAnchor !== null) {
      const order = visibleSeats.map((candidate) => candidate.id);
      const from = order.indexOf(pickAnchor);
      const to = order.indexOf(seat.id);
      if (from >= 0 && to >= 0) {
        const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        setPicked((current) => [...current, ...range.filter((id) => !current.includes(id))]);
        return;
      }
    }

    setPicked((current) => (current.includes(seat.id) ? current.filter((id) => id !== seat.id) : [...current, seat.id]));
    setPickAnchor(seat.id);
  };

  const toggleZone = (seats: SeatSummary[]) => {
    const ids = seats.map((seat) => seat.id);
    const allIn = ids.every((id) => picked.includes(id));
    setPicked((current) => (allIn ? current.filter((id) => !ids.includes(id)) : [...current, ...ids.filter((id) => !current.includes(id))]));
  };

  // Esc снимает выбор — если над картой не открыто окно или меню: их Esc закрывает первыми.
  useEscapeToClose(clearPicks, picked.length > 0 && commandPlan === null && seatMenu === null);

  /**
   * Команда одному месту или нескольким. Одному и безопасной — сразу, как кнопкой карточки;
   * остальное — через подтверждение со списком.
   */
  const askCommand = (seats: SeatSummary[], command: PcCommandOrLock) => {
    const plan = planBulk(seats, command, pcAccess);
    if (seats.length === 1 && plan.targets.length === 1 && PC_COMMAND_CONFIRM[command] === undefined) {
      void runPlan(plan);
      return;
    }

    setCommandPlan(plan);
  };

  // По четыре запроса разом: зал в сорок ПК не должен ждать сорок запросов по очереди, а сервер —
  // получать их все в одну миллисекунду.
  const runPlan = async (plan: BulkPlan, text?: string) => {
    setCommandPlan(null);
    const label = t(PC_COMMAND_LABELS[plan.command]);
    if (plan.targets.length === 0) return;

    setBulkBusy(true);
    setFeedback({ label, state: 'pending' });
    const failed: string[] = [];
    let lastDetail: string | undefined;
    const queue = [...plan.targets];
    const worker = async () => {
      for (let seat = queue.shift(); seat !== undefined; seat = queue.shift()) {
        try {
          const result = await onPcControlAction(seat, plan.command, plan.command === 'message' ? { text } : undefined);
          lastDetail = result.detail;
        } catch (error) {
          failed.push(`${seat.name}: ${projectOperatorError(error, t).detail}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    setBulkBusy(false);

    const sent = plan.targets.length - failed.length;
    if (plan.targets.length === 1) {
      setFeedback(failed.length === 0
        ? { label, state: 'confirmed', result: lastDetail }
        : { label, state: 'failed', detail: failed[0] });
      return;
    }

    // Не вышло хоть у одного — тост красный: он не гаснет сам, и список «не вышло» остаётся на
    // экране, пока оператор его не прочтёт. Зелёный за четыре секунды уносил его вместе с собой.
    setFeedback(failed.length === 0
      ? { label, state: 'confirmed', result: t('op.pc.bulk.done', { sent }) }
      : { label, state: 'failed', detail: t('op.pc.bulk.partial', { sent, total: plan.targets.length, failed: failed.join('; ') }) });
  };

  const runPcControlAction = async (action: PcControlActionId, label: string, seat: SeatSummary | null = selectedSeat) => {
    if (seat === null) {
      setFeedback({ label, state: 'failed', detail: t('op.map.selectPcDetail') });
      return;
    }

    setFeedback({ label, state: 'pending' });
    try {
      const result = await onPcControlAction(seat, action);
      setFeedback({ label, state: 'confirmed', result: result.detail });
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const runResolveAssistance = async (label: string, seat: SeatSummary) => {
    setFeedback({ label, state: 'pending' });
    try {
      await onResolveAssistance(seat);
      setFeedback({ label, state: 'confirmed', result: t('op.map.done.assistance', { seat: seat.name }) });
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const runSeatAction = async (label: string, request: SeatActionRequest, done: string) => {
    setFeedback({ label, state: 'pending' });
    try {
      await onSeatAction(request);
      setFeedback({ label, state: 'confirmed', result: done });
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectOperatorFacingError(error, t) });
    }
  };

  // Правый клик: выбираем место (раскрывает карточку справа) и открываем меню у курсора.
  // Клавиатурный вызов (Menu/Shift+F10) даёт coords 0 — тогда якоримся к самому элементу.
  // Правый клик по одному из выбранных мест — меню для всех выбранных, по любому другому — для него.
  const openSeatMenu = (seat: SeatSummary, event: ReactMouseEvent) => {
    event.preventDefault();
    const bulk = picked.length > 1 && picked.includes(seat.id);
    if (!bulk) onSelectSeat(seat.id);
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setSeatMenu({
      seat,
      bulk,
      x: fromKeyboard ? rect.left + 12 : event.clientX,
      y: fromKeyboard ? rect.top + 12 : event.clientY
    });
  };

  const onSeatMenuSelect = (item: SeatMenuItem) => {
    const seat = seatMenu?.seat ?? null;
    setSeatMenu(null);
    if (seat === null) {
      return;
    }

    const label = t(item.feedbackKey);
    const run = item.run;
    if (run.kind === 'start-guest') {
      // Гость платит наличными: сначала тариф, время и названная сумма, а не сессия в один тап.
      onSelectSeat(seat.id);
      onStartSeat?.(seat.id);
    } else if (run.kind === 'extend') {
      void runSeatAction(label, { type: 'extend', seat, minutes: run.minutes, billing: guestBillingSelection },
        t('op.map.done.extended', { seat: seat.name, minutes: run.minutes }));
    } else if (run.kind === 'resolve-assistance') {
      void runResolveAssistance(label, seat);
    } else if (run.kind === 'pause' || run.kind === 'resume') {
      void runSeatAction(label, { type: run.kind, seat },
        t(run.kind === 'pause' ? 'op.map.done.paused' : 'op.map.done.resumed', { seat: seat.name }));
    } else if (run.kind === 'pc-command') {
      askCommand([seat], run.command);
    } else if (run.kind === 'bulk') {
      askCommand(pickedSeats, run.command);
    } else {
      void runPcControlAction(run.action, label, seat);
    }
  };

  useEffect(() => {
    if (visibleSeats.length === 0 || selectedSeatVisible) {
      return;
    }

    onSelectSeat(visibleSeats[0].id);
  }, [activeFilter, floorMap.seats, onSelectSeat, selectedSeatVisible, visibleSeats]);

  return (
    <main className="floor-workspace">
      {/* Шапка раздела — как у остальных разделов Панели: название, под ним фильтры. Имя клуба
          уже стоит в нижней строке окна, повторять его заголовком незачем. */}
      <SectionHeader
        title={t('op.map.title')}
        tools={(
          <div className="map-filters" role="group" aria-label={t('op.map.filterLabel')}>
            {mapFilterOptions(t).map((option) => {
              const count = countByMapFilter(seats, option.id);
              if (option.id === 'commandFailed' && count === 0 && activeFilter !== option.id) return null;
              return (
                <FilterChip
                  key={option.id}
                  label={option.label}
                  count={count}
                  pressed={activeFilter === option.id}
                  onClick={() => onFilterChange(option.id)}
                />
              );
            })}
          </div>
        )}
      />
      {floorMap.loadStatus === 'failed' && (
        <Alert spaced>{floorMap.error ?? t('op.map.loadError')}</Alert>
      )}
      {shiftClosed && <ShiftClosedNotice session={session} messageKey="op.map.shiftClosed.text" spaced />}
      {/* Только настоящий обрыв связи: данные заморожены, «только просмотр». Устаревший снимок
          при живой связи не показываем — это тех-шум для админа. */}
      {offlineBanner !== null && (
        <div className="floor-snapshot-banner offline" role="status" aria-live="polite">
          <WifiOff size={14} aria-hidden="true" />
          <span>{offlineBanner}</span>
        </div>
      )}
      {offlineActionAudit.map((note, index) => (
        <FeedbackNotice key={`offline-audit-${index}`} feedback={{ label: t('op.map.feedbackQueue'), state: 'failed', detail: note }} />
      ))}

      <section className="map-board" aria-label={t('op.map.seatsLabel')}>
        {isLoadingSeats ? (
          showSeatSkeleton ? (
            <div className="seat-grid" role="status" aria-label={t('op.map.loading')}>
              {Array.from({ length: 10 }).map((_, index) => (
                <Skeleton key={index} className="seat-skeleton" />
              ))}
            </div>
          ) : null
        ) : visibleSeats.length === 0 ? (
          // Отбор, под который ничего не подошло, и пустой филиал — разные беды: первое снимается
          // одной кнопкой, второе чинится в Управлении. Сбой загрузки уже назван строкой выше.
          activeFilter !== 'all' ? (
            <EmptyState
              title={t('op.map.emptyTitle')}
              next={{ kind: 'action', label: t('op.empty.resetFilter'), onClick: () => onFilterChange('all') }}
              className="map-empty-state"
            />
          ) : floorMap.loadStatus === 'failed' ? null : (
            <EmptyState
              title={t('op.map.noSeats.emptyTitle')}
              next={nextStepIn({ workspace: 'management', destination: 'halls' }, t('op.map.noSeats.emptyHint'), t('op.nav.goto.halls'))}
              className="map-empty-state"
            />
          )
        ) : (
          // Сколько плиток в самом длинном зале: столько колонок сетка и старается уместить, растягивая
          // плитки, — иначе на широком экране зал из шести ПК занимал левую половину доски.
          <div className="seat-zones" style={{ '--seat-cols': Math.max(...zoneGroups.map((group) => group.seats.length)) } as CSSProperties}>
            {zoneGroups.map((group) => (
              <section className="zone-group" key={group.zone}>
                <header className="zone-group-head">
                  <span>{zoneLabel(group.zone, t)}</span>
                  <strong className="ui-num">{group.seats.length}</strong>
                  {/* Переключатель: нажатость говорит aria-pressed, подпись одна. Раньше подпись
                      менялась на «Снять выбор зала» вдобавок к нажатости, и диктор читал двойное. */}
                  {pcAccess.canDispatch && group.seats.some((seat) => seat.deviceId) && (
                    <FilterChip
                      className="zone-group-pick"
                      label={t('op.map.pick.zone')}
                      pressed={group.seats.every((seat) => picked.includes(seat.id))}
                      onClick={() => toggleZone(group.seats)}
                    />
                  )}
                </header>
                <div className="seat-grid">
                  {group.seats.map((seat) => (
                    <SeatTile
                      key={seat.id}
                      seat={seat}
                      selected={seat.id === selectedSeatId}
                      picked={picked.includes(seat.id)}
                      onPick={pcAccess.canDispatch || pcAccess.canMaintain ? (mode) => pickSeat(seat, mode) : undefined}
                      onSelect={() => onSelectSeat(seat.id)}
                      onStartSession={onStartSeat && seatMenuCaps.canStart ? () => onStartSeat(seat.id) : undefined}
                      onContextMenu={(event) => openSeatMenu(seat, event)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>

      {pickedSeats.length > 0 && (
        <SeatSelectionBar
          seats={pickedSeats}
          access={pcAccess}
          busy={bulkBusy}
          onCommand={(command) => askCommand(pickedSeats, command)}
          onClear={clearPicks}
        />
      )}

      {commandPlan !== null && (
        <PcCommandDialog plan={commandPlan} onCancel={() => setCommandPlan(null)} onConfirm={(text) => void runPlan(commandPlan, text)} />
      )}

      {seatMenu !== null && (
        <SeatContextMenu
          seat={seatMenu.seat}
          heading={seatMenu.bulk
            ? { title: t('op.map.bulk.count', { count: pickedSeats.length }), subtitle: pickedSeats.map((seat) => seat.name).join(', ') }
            : undefined}
          sections={seatMenu.bulk ? buildBulkMenu(pickedSeats, seatMenuCaps, bulkBusy) : buildSeatMenu(seatMenu.seat, seatMenuCaps)}
          x={seatMenu.x}
          y={seatMenu.y}
          onClose={() => setSeatMenu(null)}
          onSelect={onSeatMenuSelect}
        />
      )}
    </main>
  );
}
