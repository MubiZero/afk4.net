import { minorToMajor } from '@afk4/money';
import { formatClock, formatDuration, formatNumber as formatLocaleNumber } from '@afk4/formatting';
import { activeLocaleTag } from '@afk4/i18n';
import { formatMinorUnits } from '@afk4/i18n';
import { type MessageKey } from '@afk4/i18n';
import type { FloorMapCacheEntry } from './floorMapCache';
import type { FloorMapDto, FloorMapZoneDto, SeatStatusDto } from './operatorApiClients';
import { SeatStateNames } from '@afk4/contracts';
import type { SeatSummary, SeatTone } from './operatorData';
import type { DeviceStatusChangedDto } from './operatorRealtime';

type TFn = (key: MessageKey, values?: Record<string, string | number>) => string;

export type FloorMapLoadStatus = 'idle' | 'loading' | 'ready' | 'failed';
export type FloorMapSource = 'fixture' | 'backend';

export interface OperatorFloorMapState {
  /** Карта не загрузилась, потому что сервер не ответил (а не отказал в праве). */
  serverUnreachable?: boolean;
  branchId?: string;
  branchName: string;
  seats: SeatSummary[];
  // Зоны как структура зала: по ним карта группирует места. Живые обновления мест их не трогают.
  zones: FloorMapZoneDto[];
  source: FloorMapSource;
  loadStatus: FloorMapLoadStatus;
  error: string | null;
  // Offline mirror (spec §6.5): degraded read-only flag and the timestamp of the snapshot on screen.
  isOffline: boolean;
  cachedAtMs: number | null;
}

export const fixtureBranchName = 'AFK4 Dushanbe';

// Стартовое состояние карты до ответа бэка: пустой набор мест, source 'fixture' (гейтит живые
// действия до загрузки). Пустые seats → MapWorkspace показывает скелетон, а не фейковые ПК.
export function createFixtureFloorMapState(): OperatorFloorMapState {
  return {
    branchName: fixtureBranchName,
    seats: [],
    zones: [],
    source: 'fixture',
    loadStatus: 'idle',
    error: null,
    isOffline: false,
    cachedAtMs: null
  };
}

export function mapFloorMapDtoToState(floorMap: FloorMapDto, t: TFn, loadedAtMs = Date.now()): OperatorFloorMapState {
  return {
    branchId: floorMap.branchId,
    branchName: floorMap.branchName,
    seats: mapFloorMapSeats(floorMap.seats, t, loadedAtMs),
    zones: floorMap.zones ?? [],
    source: 'backend',
    loadStatus: 'ready',
    error: null,
    isOffline: false,
    cachedAtMs: loadedAtMs
  };
}

// Hydrate a degraded, read-only floor map from the last-known-good cache when the platform is unreachable
// (spec §6.5). Seats render from the cached snapshot; billing actions are gated off by floorActionsEnabled.
export function hydrateFloorMapStateFromCache(
  entry: FloorMapCacheEntry,
  branchId: string,
  t: TFn
): OperatorFloorMapState {
  return {
    branchId,
    branchName: entry.floorMap.branchName,
    seats: mapFloorMapSeats(entry.floorMap.seats, t, entry.cachedAtMs),
    zones: entry.floorMap.zones ?? [],
    source: 'backend',
    loadStatus: 'ready',
    error: null,
    isOffline: true,
    cachedAtMs: entry.cachedAtMs
  };
}

/**
 * Можно ли сейчас сажать, продлевать, рассчитывать — всё, что идёт через сервер. Карта из кэша
 * без связи тоже «готова», и раньше кнопки оставались живыми: кассир сажал гостя, а получал сетевую
 * ошибку. Запереть и открыть ПК от этого не зависят — они без связи встают в очередь.
 */
export function floorActionsEnabled(state: OperatorFloorMapState): boolean {
  return state.source === 'backend' && state.loadStatus === 'ready' && !state.isOffline;
}

// Баннер показываем ТОЛЬКО при настоящем обрыве связи: данные заморожены, режим «только
// просмотр» — это операционно важно. Просто устаревший снимок при живой связи админу не нужен
// (приложение тихо обновится) — раньше D8 показывал «снимок устарел», убрано как тех-шум.
export function offlineBannerText(state: OperatorFloorMapState, t: TFn, desk: string | null = 'none'): string | null {
  if (!state.isOffline || state.cachedAtMs === null) {
    return null;
  }

  // Касса без связи готова (null), ждёт новую смену или недоступна — от этого зависит, что здесь можно.
  const key = desk === null ? 'op.floor.offlineBannerCash' : desk === 'shift-closed' ? 'op.floor.offlineBannerNoShift' : 'op.floor.offlineBanner';
  return t(key, { time: formatClock(new Date(state.cachedAtMs), activeLocaleTag()) });
}

export function mapFloorMapSeats(nextSeats: SeatStatusDto[], t: TFn, loadedAtMs = Date.now()): SeatSummary[] {
  return [...nextSeats]
    .sort((left, right) => left.sortOrder - right.sortOrder || left.seatName.localeCompare(right.seatName))
    .map((seat) => mapFloorMapSeat(seat, t, loadedAtMs));
}

export function refreshFloorMapRemaining(
  floorMap: OperatorFloorMapState,
  t: TFn,
  nowMs = Date.now()
): OperatorFloorMapState {
  let changed = false;
  const nextSeats = floorMap.seats.map((seat) => {
    const nextSeat = refreshSeatRemaining(seat, t, nowMs);
    if (nextSeat !== seat) {
      changed = true;
    }

    return nextSeat;
  });

  return changed
    ? { ...floorMap, seats: nextSeats }
    : floorMap;
}

export function applyDeviceStatusToSeats(
  currentSeats: SeatSummary[],
  status: DeviceStatusChangedDto,
  t: TFn
): SeatSummary[] {
  if (!isGamingPcStatus(status)) {
    return currentSeats;
  }

  let applied = false;
  const nextSeats = currentSeats.map((seat) => {
    if (!matchesDeviceStatus(seat, status)) {
      return seat;
    }

    const next = applyDeviceStatusToSeat(seat, status, t);
    // Сердцебиение без новостей не меняет место: иначе каждое из них перерисовывало всю Панель.
    if (isSameDeviceState(seat, next)) {
      return seat;
    }

    applied = true;
    return next;
  });

  return applied ? nextSeats : currentSeats;
}

const DEVICE_STATE_FIELDS = [
  'tone', 'stateLabel', 'remaining', 'command', 'rawState', 'deviceId', 'deviceName',
  'isDeviceOnline', 'isDeviceLocked', 'remainingSeconds', 'remainingDeadlineMs'
] as const satisfies readonly (keyof SeatSummary)[];

function isSameDeviceState(left: SeatSummary, right: SeatSummary): boolean {
  return DEVICE_STATE_FIELDS.every((field) => left[field] === right[field]);
}

/**
 * Можно ли прямо сейчас посадить гостя на это место — то же правило, что у «Посадить гостя» на
 * карте (тон «готово» и нет сессии). Состояние с сервера приходит как есть: «Free», «Locked»,
 * «Offline», — а свободным считается и «Locked» (ПК ждёт гостя на экране блокировки). Сравнение
 * сырой строки с 'free' на живом сервере не совпадало ни разу: «Посадить за ПК» из карточки
 * клиента предлагал пустой список.
 */
export function isSeatReadyForGuest(dto: SeatStatusDto): boolean {
  const hasActiveSession = dto.activeSessionId !== null && dto.activeSessionId !== undefined;
  const hasDevice = dto.deviceId !== null && dto.deviceId !== undefined;
  // У консоли нет агента и нет «связи» — она свободна, если на ней никто не играет (как на карте).
  const isDeviceOnline = dto.isConsole === true ? true : dto.isDeviceOnline ?? false;
  const tone = resolveTone(normalizeState(dto.state), hasDevice, isDeviceOnline, false);
  // «Сбой команды» — ПК на связи, посадить гостя всё равно можно: прошлая команда (например,
  // неудавшийся ребут) не мешает начать новую сессию.
  return !hasActiveSession
    && dto.isOutsidePlan !== true
    && dto.isKioskAbsent !== true
    && (tone === 'ready' || tone === 'failed');
}

/**
 * Место ждёт ответа ПК на команду — своя или сессионная. Пока команда в полёте, вторую слать
 * рано: она либо продублирует первую, либо ударит по ещё не подтверждённому состоянию.
 * Перенесена сюда из operatorHelpers.ts (23.09.2026), чтобы модель команд ПК (pcCommandOptions.ts)
 * могла на неё опереться, не таща за собой клиентские зависимости operatorHelpers.
 */
export function isPendingSeatCommand(seat: SeatSummary): boolean {
  return seat.tone === 'pending' || seat.command.toLowerCase().includes('pending');
}

/** Сессию уже завершают, ПК ещё не подтвердил блокировку. */
export function isEndingSeat(seat: Pick<SeatSummary, 'sessionState'>): boolean {
  return seat.sessionState === 'Ending';
}

function mapFloorMapSeat(dto: SeatStatusDto, t: TFn, loadedAtMs: number): SeatSummary {
  const normalizedState = normalizeState(dto.state);
  const hasActiveSession = dto.activeSessionId !== null && dto.activeSessionId !== undefined;
  const hasDevice = dto.deviceId !== null && dto.deviceId !== undefined;
  const isConsole = dto.isConsole === true;
  // У консоли нет агента и нет «связи»: её место не бывает «без связи».
  const isDeviceOnline = isConsole ? true : dto.isDeviceOnline ?? false;
  const isDeviceLocked = dto.isDeviceLocked ?? true;
  // ПК сверх предела бесплатного тарифа: новую сессию на нём не начать, поэтому свободное место —
  // спокойный серый, как обслуживание, а не «готов». Идущая сессия доживает в своём цвете.
  const isOutsidePlan = dto.isOutsidePlan === true;
  // Киоск снят — ПК вышел из зала: место закрыто так же, как сверх тарифа, но причина другая, и
  // посадка вернётся только с мастером установки, а не с оплатой.
  const isKioskAbsent = dto.isKioskAbsent === true;
  const idleKioskAbsent = isKioskAbsent && !hasActiveSession;
  const idleOutsidePlan = isOutsidePlan && !hasActiveSession;
  // Место заведено, а ПК к нему не привязан: сервер зовёт это «Maintenance», но обслуживание никто
  // не включал, и чинится это привязкой, а не возвратом в зал.
  const isPcMissing = !hasDevice && !isConsole && !hasActiveSession && normalizedState === 'maintenance';
  const idleClosed = idleOutsidePlan || idleKioskAbsent || isPcMissing;
  const closedLabel = idleKioskAbsent ? t('op.floor.kioskAbsent')
    : idleOutsidePlan ? t('op.floor.outsidePlan')
      : t('op.floor.noPc');
  const lastFailedCommandType = dto.lastFailedCommandType ?? null;
  const tone = idleClosed ? 'service' : withFailedCommand(resolveTone(normalizedState, hasDevice, isDeviceOnline, hasActiveSession), lastFailedCommandType);
  // Заканчивающуюся сессию уже посчитали: ни остатка, ни «набежало» у неё нет, только ожидание ПК.
  const ending = isEndingSeat({ sessionState: dto.state });
  const endingLabel = t('op.map.panel.endingStatus');
  const remainingSeconds = ending ? null : dto.remainingSeconds ?? null;
  const remainingDeadlineMs = remainingSeconds === null
    ? null
    : loadedAtMs + remainingSeconds * 1000;
  const accruedCostMinorUnits = ending ? null : dto.accruedCostMinorUnits ?? null;
  const currencyCode = dto.currencyCode ?? null;
  // Open tabs (no countdown) show the live accruing cost where fixed sessions show time left.
  const isOpenTab = hasActiveSession && remainingSeconds === null && accruedCostMinorUnits !== null;
  // Prefer the real account name from the backend; fall back to the generic placeholder only
  // when the session has no named player (guest) or the seat is free.
  // У игрока со счётом имя в карточке может быть пустым — он всё равно не гость.
  const playerDisplayName = dto.playerDisplayName?.trim() || (dto.hasPlayerAccount ? t('op.helper.player.nameFallback') : null);
  const tariffName = dto.tariffName?.trim() || null;
  const sessionStartedAtUtc = dto.sessionStartedAtUtc ?? null;

  return {
    id: dto.seatId,
    zone: dto.zoneName,
    name: dto.seatName,
    tone,
    stateLabel: idleClosed ? closedLabel : ending ? endingLabel : seatStatusLabel(tone, t),
    // Идущая сессия без имени — гость без аккаунта: «Активный клиент» в шапке расчёта звал его так,
    // будто у него есть карточка клуба (приёмка 30.09.2026).
    player: playerDisplayName ?? (hasActiveSession || tone === 'ready' ? t('op.floor.player.guest') : t('op.floor.player.none')),
    remaining: idleClosed
      ? closedLabel
      : ending
        ? endingLabel
        : isOpenTab
        ? accruedCostText(accruedCostMinorUnits, currencyCode, t)
        : remainingText(remainingSeconds, normalizedState, tone, hasActiveSession, t),
    device: formatDeviceSummary({
      deviceName: dto.deviceName,
      isOnline: isDeviceOnline,
      isLocked: isDeviceLocked,
      agentVersion: dto.agentVersion,
      shellVersion: dto.shellVersion
    }),
    command: commandText(normalizedState, tone, hasActiveSession, isDeviceOnline),
    app: versionSummary(dto.agentVersion, dto.shellVersion),
    deviceId: dto.deviceId,
    deviceName: dto.deviceName,
    isDeviceOnline,
    isDeviceLocked,
    hasActiveSession,
    activeSessionId: dto.activeSessionId,
    sessionVersion: dto.sessionVersion,
    rawState: dto.state,
    remainingSeconds,
    remainingDeadlineMs,
    accruedCostMinorUnits,
    currencyCode,
    sortOrder: dto.sortOrder,
    playerDisplayName,
    tariffName,
    sessionStartedAtUtc,
    zoneId: dto.zoneId,
    assistanceRequestedAtUtc: dto.assistanceRequestedAtUtc ?? null,
    maintenanceSinceUtc: dto.maintenanceSinceUtc ?? null,
    sessionState: dto.state,
    sessionBillingMode: dto.sessionBillingMode ?? null,
    sessionPauseReason: dto.sessionPauseReason ?? null,
    healthIssue: dto.healthIssue ?? null,
    nextReservationAtUtc: dto.nextReservationAtUtc ?? null,
    nextReservationName: dto.nextReservationName ?? null,
    deviceNetworkAddress: dto.deviceNetworkAddress ?? null,
    isConsole,
    isOutsidePlan,
    isKioskAbsent,
    isPcMissing,
    lastFailedCommandType
  };
}

function accruedCostText(minorUnits: number | null, currencyCode: string | null, t: TFn): string {
  if (minorUnits === null) {
    return t('op.floor.remaining.playing');
  }

  return currencyCode
    ? `≈ ${formatMinorUnits(minorUnits, currencyCode)}`
    : `≈ ${formatLocaleNumber(minorToMajor(minorUnits), activeLocaleTag(), { maximumFractionDigits: 2, minimumFractionDigits: 0 })}`;
}

function applyDeviceStatusToSeat(seat: SeatSummary, status: DeviceStatusChangedDto, t: TFn): SeatSummary {
  const hasActiveSession = seat.hasActiveSession ?? seat.tone === 'active';
  const deviceFields = {
    device: formatDeviceSummary({
      deviceName: seat.deviceName ?? status.machineName,
      isOnline: status.isOnline,
      isLocked: status.isLocked,
      agentVersion: undefined,
      shellVersion: undefined
    }),
    deviceId: seat.deviceId ?? status.deviceId,
    deviceName: seat.deviceName ?? status.machineName,
    isDeviceOnline: status.isOnline,
    isDeviceLocked: status.isLocked
  };

  // Статус ПК приходит с каждым сердцебиением и знает только «на связи / заблокирован». Место на
  // обслуживании, свободное место сверх тарифа и ПК без киоска закрыты по другой причине — её знает
  // только снимок карты. Пересчёт по статусу превращал их в «Свободен (+)», и оператор сажал гостя
  // на закрытый ПК.
  const inMaintenance = Boolean(seat.maintenanceSinceUtc) || normalizeState(seat.rawState ?? '') === 'maintenance';
  const idleClosed = seat.isOutsidePlan === true || seat.isKioskAbsent === true;
  if (!hasActiveSession && (inMaintenance || idleClosed)) {
    return { ...seat, ...deviceFields };
  }

  const hasDevice = true;
  const nextRawState = hasActiveSession
    ? seat.rawState ?? seat.tone
    : status.isOnline
      ? status.isLocked ? SeatStateNames.Locked : SeatStateNames.Free
      : SeatStateNames.Offline;
  const normalizedState = normalizeState(nextRawState);
  const tone = withFailedCommand(resolveTone(normalizedState, hasDevice, status.isOnline, hasActiveSession), seat.lastFailedCommandType ?? null);

  return {
    ...seat,
    tone,
    stateLabel: isEndingSeat(seat) ? seat.stateLabel : seatStatusLabel(tone, t),
    remaining: hasActiveSession
      ? seat.remaining
      : remainingText(null, normalizedState, tone, hasActiveSession, t),
    ...deviceFields,
    command: commandText(normalizedState, tone, hasActiveSession, status.isOnline),
    app: seat.app,
    hasActiveSession,
    activeSessionId: seat.activeSessionId,
    sessionVersion: seat.sessionVersion,
    rawState: nextRawState,
    remainingSeconds: hasActiveSession ? seat.remainingSeconds : null,
    remainingDeadlineMs: hasActiveSession ? seat.remainingDeadlineMs : null
  };
}

/**
 * Держит ли место онлайн-сессия. Время вышло по таймеру, а сервер сессию ещё не закрыл (связи нет, карта на
 * снимке): место не занято, и офлайн-посадка на нём возможна. Пауза и счёт без конца место держат.
 */
export function isHeldByOnlineSession(
  seat: Pick<SeatSummary, 'activeSessionId' | 'sessionState' | 'remainingSeconds' | 'remainingDeadlineMs'>
): boolean {
  if (!seat.activeSessionId) return false;
  if (seat.sessionState === 'Paused') return true;
  if (seat.remainingDeadlineMs === null || seat.remainingDeadlineMs === undefined) return true;
  return seat.remainingSeconds === null || seat.remainingSeconds === undefined || seat.remainingSeconds > 0;
}

export function refreshSeatRemaining(seat: SeatSummary, t: TFn, nowMs: number): SeatSummary {
  // На паузе сервер держит остаток замершим — и карта не должна тикать его вниз между снимками.
  if (!seat.hasActiveSession || seat.sessionState === 'Paused' || seat.remainingDeadlineMs === null || seat.remainingDeadlineMs === undefined) {
    return seat;
  }

  // Не обрезаем в ноль: после дедлайна остаток уходит в минус — это «просрочка», по ней панель
  // показывает «вышло N назад». Форматтеры и таймбар сами трактуют <=0 как «Время вышло».
  const remainingSeconds = Math.ceil((seat.remainingDeadlineMs - nowMs) / 1000);
  const normalizedState = normalizeState(seat.rawState ?? '');
  const nextRemaining = remainingText(remainingSeconds, normalizedState, seat.tone, true, t);
  return nextRemaining === seat.remaining && remainingSeconds === seat.remainingSeconds
    ? seat
    : {
        ...seat,
        remaining: nextRemaining,
        remainingSeconds
      };
}

function matchesDeviceStatus(seat: SeatSummary, status: DeviceStatusChangedDto): boolean {
  // Место без ПК не оживает от совпадения имён: привязку покажет только перечитанная карта.
  if (seat.isPcMissing) {
    return false;
  }

  return equalsIgnoreCase(seat.id, status.seatId ?? '')
    || equalsIgnoreCase(seat.deviceId ?? '', status.deviceId)
    || equalsIgnoreCase(seat.name, status.machineName);
}

function isGamingPcStatus(status: DeviceStatusChangedDto): boolean {
  return !status.role || status.role.trim().toLowerCase() === 'gaming_pc';
}

function resolveTone(
  normalizedState: string,
  hasDevice: boolean,
  isOnline: boolean,
  _hasActiveSession: boolean
): SeatTone {
  // Обслуживание — намеренное отключение: спокойный серый «service», и побеждает связь
  // (ПК на обслуживании обычно выключен), поэтому проверяем до офлайна.
  if (normalizedState === 'maintenance' || normalizedState === 'service') {
    return 'service';
  }

  // ПК без связи (с сессией или без) — серый «нет связи»: деньги по сессии видны на плитке,
  // но контроля над ПК нет. Один бакет вместо прежних красного «сбоя» и серого «офлайна».
  if (hasDevice && !isOnline) {
    return 'offline';
  }

  switch (normalizedState) {
    case 'active':
    case 'paused':
      return 'active';
    case 'free':
    case 'locked':
      return 'ready';
    case 'requested':
    case 'ending':
      return 'pending';
    // Мёртвый heartbeat — серый «нет связи».
    case 'offline':
      return 'offline';
    default:
      return 'ready';
  }
}

// Свободный ПК на связи, у которого упала последняя команда администратора, — «Сбой команды»,
// а не «Свободно»: сервер называет упавшую команду (lastFailedCommandType), и панель места
// предлагает её повторить. Сердцебиение знает только связь и блокировку — сбой оно не снимает,
// снимает следующий снимок карты после успешной команды.
function withFailedCommand(tone: SeatTone, lastFailedCommandType: string | null): SeatTone {
  return tone === 'ready' && lastFailedCommandType !== null ? 'failed' : tone;
}

// Единая подпись состояния по тону — один словарь для плитки, панели и таблицы
// (раньше плитка подписывалась по сырому статусу, панель по тону → рассинхрон).
export function seatStatusLabel(tone: SeatTone, t: TFn): string {
  switch (tone) {
    case 'ready': return t('op.helper.tone.ready');
    case 'active': return t('op.helper.tone.active');
    case 'pending': return t('op.helper.tone.pending');
    case 'offline': return t('op.helper.tone.offline');
    case 'failed': return t('op.helper.tone.failed');
    case 'service': return t('op.helper.tone.service');
    default: return tone;
  }
}

function remainingText(
  seconds: number | null | undefined,
  normalizedState: string,
  tone: SeatTone,
  hasActiveSession: boolean,
  t: TFn
): string {
  if (seconds !== null && seconds !== undefined) {
    return formatTimeLeft(seconds, t);
  }

  if (hasActiveSession) {
    // Сессия без обратного отсчёта: открытый счёт «играет» или ПК без связи.
    return tone === 'offline' ? t('op.floor.remaining.pcOffline') : t('op.floor.remaining.playing');
  }

  if (tone === 'ready') {
    return normalizedState === 'free' ? t('op.floor.state.free') : t('op.floor.state.locked');
  }

  if (tone === 'pending') {
    return t('op.floor.remaining.pending');
  }

  if (tone === 'service') {
    return t('op.helper.tone.service');
  }

  if (tone === 'failed') {
    return t('op.floor.remaining.action');
  }

  if (tone === 'offline') {
    return t('op.floor.remaining.noHeartbeat');
  }

  return t('op.floor.remaining.action');
}

function commandText(
  normalizedState: string,
  tone: SeatTone,
  hasActiveSession: boolean,
  isOnline: boolean
): string {
  if (hasActiveSession && !isOnline) {
    return 'No route';
  }

  if (tone === 'active') {
    return 'Lease fresh';
  }

  if (tone === 'ready') {
    return 'Idle';
  }

  if (tone === 'pending') {
    return normalizedState === 'ending' ? 'Stop pending' : 'Unlock pending';
  }

  // Тон «failed» появляется только от упавшей команды (lastFailedCommandType, см. withFailedCommand):
  // сервер состояния «Failed» у места не присылает.
  if (tone === 'failed') {
    return 'Command failed';
  }

  if (tone === 'service') {
    return 'Technician';
  }

  if (tone === 'offline') {
    return 'No route';
  }

  return 'Payment check';
}

function formatDeviceSummary({
  deviceName,
  isOnline,
  isLocked,
  agentVersion,
  shellVersion
}: {
  deviceName?: string | null;
  isOnline: boolean;
  isLocked: boolean;
  agentVersion?: string | null;
  shellVersion?: string | null;
}): string {
  if (!deviceName) {
    return 'Device unassigned';
  }

  const versions = [versionPart('Agent', agentVersion), versionPart('Shell', shellVersion)].filter(Boolean);
  return [
    deviceName,
    isOnline ? 'Online' : 'Offline',
    isLocked ? 'locked' : 'unlocked',
    ...versions
  ].join(' · ');
}

function versionSummary(agentVersion?: string | null, shellVersion?: string | null): string {
  return [versionPart('Agent', agentVersion), versionPart('Shell', shellVersion)].filter(Boolean).join(' · ') || 'Shell';
}

function versionPart(label: string, version?: string | null): string {
  return version && version.trim().length > 0 ? `${label} ${version}` : '';
}

function formatTimeLeft(seconds: number, t: TFn): string {
  // Отсчёт дошёл до нуля (или ушёл за него) — сессия не «осталось 0 с», а время вышло.
  if (seconds <= 0) {
    return t('op.floor.duration.expired');
  }

  if (seconds < 60) {
    return t('op.floor.duration.sec', { count: seconds });
  }

  return t('op.floor.duration.left', { duration: formatDuration(seconds / 60, t, 'ceil') });
}

// Компактная длительность без слова «осталось» — для плитки, где время идёт «героем», а сам
// предлог «осталось» вынесен в отдельную мелкую подпись (иначе строка не влезает и режется).
// Вверх до минуты: «осталось» не обещает меньше, чем есть.
export function formatDurationCompact(seconds: number, t: TFn): string {
  if (seconds <= 0) {
    return t('op.floor.duration.expiredShort');
  }

  if (seconds < 60) {
    return t('op.floor.duration.secShort', { count: seconds });
  }

  return formatDuration(seconds / 60, t, 'ceil');
}

function normalizeState(value: string): string {
  return value.trim().toLowerCase();
}

function equalsIgnoreCase(left: string, right: string): boolean {
  return left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;
}
