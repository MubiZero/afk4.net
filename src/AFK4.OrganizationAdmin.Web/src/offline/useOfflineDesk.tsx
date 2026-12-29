import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TariffOptionDto } from '@afk4/contracts';
import { useI18n } from '@afk4/i18n';
import { usePolling } from '@afk4/ui/react';
import type { OperatorBackendContext } from '../operatorTypes';
import type { SeatSummary } from '../operatorData';
import { createAuthenticatedOperatorClients, tariffPriceForMinutes } from '../operatorHelpers';
import { HostBridgeRequestError } from '@afk4/host-bridge';
import { PlatformApiError } from '../platformApi';
import { offlineDeskClient, type OfflineDeskClient } from './offlineDeskClient';
import { OfflineSeatRefusedError } from './offlineFailure';
import { readCategoryDirectory } from '../posCategoryDirectory';
import { readOfflineDeskCache, writeOfflineDeskCache, type OfflineDeskCache, type OfflineProduct } from './offlineCache';
import { useToast } from '@afk4/ui/react';
import {
  chunkJournal,
  currentOfflineShift,
  extensionPrice,
  NO_SESSION,
  foldOfflineSessions,
  liveOfflineSessionsBySeat,
  splitJournalForUpload,
  tariffAppliesAt,
  type OfflineJournalRecord,
  type OfflineSaleLine,
  type OfflineSession
} from './offlineSessions';

/** Сколько живёт аренда «конец сессии»: ПК запирается сразу, срок лишь ограничивает её силу. */
const END_LEASE_MS = 5 * 60_000;
/** Ключ этого ПК отозван на сервере (OfflineLeaseKeyErrorCodeNames.Revoked): нужен новый. */
const KEY_REVOKED_CODE = 'offline_key_revoked';
/** Сервер отказал записи: у досылающего нет права. Запись остаётся в журнале для менеджера. */
const NOT_ALLOWED_CODE = 'offline_not_allowed';
/** Как часто, пока связь есть, обновлять тарифы и смену в кэше. */
const CACHE_REFRESH_MS = 5 * 60_000;

export interface OfflineDesk {
  /** Хост есть, право сажать гостей есть, кэш тарифов и смены тоже: офлайн-касса работает. */
  ready: boolean;
  /** Почему офлайн-касса не работает — для одной строки в карточке места. */
  unavailableReason: 'no-host' | 'no-cache' | 'no-shift' | 'shift-closed' | null;
  isOffline: boolean;
  sessionsBySeat: Map<string, OfflineSession>;
  pendingCount: number;
  /** Растёт после каждой досылки журнала, и с отказами тоже: экраны, прочитавшие смену или отклонённое до неё, перечитывают. */
  syncedCount: number;
  tariffsNow: TariffOptionDto[];
  seatGuest: (seat: SeatSummary, tariff: TariffOptionDto, minutes: number) => Promise<void>;
  extend: (session: OfflineSession, minutes: number) => Promise<void>;
  end: (session: OfflineSession) => Promise<void>;
  priceFor: (tariff: TariffOptionDto, minutes: number) => number;
  extensionPriceFor: (session: OfflineSession, minutes: number) => number;
  /** Товары и цены — как при последней связи; когда это было, говорит cachedAtMs. */
  products: OfflineProduct[];
  cachedAtMs: number | null;
  /** Открытая смена по журналу: null — сдали без связи, а новую ещё не открыли. */
  shiftId: string | null;
  currencyCode: string;
  canSell: boolean;
  canCloseShift: boolean;
  canOpenShift: boolean;
  sell: (lines: OfflineSaleLine[]) => Promise<void>;
  closeShift: (countedCashMinorUnits: number, note: string) => Promise<void>;
  openShift: (startingCashMinorUnits: number, note: string) => Promise<void>;
}

/** Что сотруднику можно в кассе без связи — те же права, что сервер проверит у журнала. */
export interface OfflineCashPermissions {
  sell: boolean;
  openShift: boolean;
  closeShift: boolean;
  closeOwnShift: boolean;
}

const NO_CASH_PERMISSIONS: OfflineCashPermissions = { sell: false, openShift: false, closeShift: false, closeOwnShift: false };

/**
 * Команда не дошла до ПК или ПК её отказал: он остался как был. Всё остальное (хост не дождался ответа,
 * оборвалась связь посреди) значит «неизвестно»: агент мог уже выполнить команду.
 */
function commandNotApplied(failure: unknown): boolean {
  return failure instanceof OfflineSeatRefusedError
    || (failure instanceof HostBridgeRequestError && failure.code === 'offline_pc_unreachable');
}

/**
 * Зарегистрировать ключ этого ПК на сервере. Управляющий отозвал ключ: сервер больше его не примет, а без
 * нового стойка осталась бы без офлайн-аренд навсегда, потому что локальный файл ключа сам не меняется. Тогда
 * выпускаем новый ключ и регистрируем его.
 */
export async function registerDeskKey(
  client: Pick<OfflineDeskClient, 'key' | 'rotateKey'>,
  register: (request: { keyId: string; publicKeyPem: string }) => Promise<unknown>
): Promise<void> {
  let key = await client.key();
  try {
    await register({ keyId: key.keyId, publicKeyPem: key.publicKeyPem });
  } catch (failure) {
    if (!(failure instanceof PlatformApiError) || failure.code !== KEY_REVOKED_CODE) throw failure;
    key = await client.rotateKey();
    await register({ keyId: key.keyId, publicKeyPem: key.publicKeyPem });
  }
}

const OfflineDeskContext = createContext<OfflineDesk | null>(null);

export function OfflineDeskProvider({ value, children }: { value: OfflineDesk; children: ReactNode }) {
  return <OfflineDeskContext.Provider value={value}>{children}</OfflineDeskContext.Provider>;
}

export function useOfflineDeskContext(): OfflineDesk | null {
  return useContext(OfflineDeskContext);
}

/**
 * Офлайн у стойки (docs/roadmap/offline-front-desk.md). Без связи — посадить гостя за наличные, продлить,
 * закончить: ПК открывает подписанная ключом этого ПК аренда, деньги ложатся в журнал на диске. Там же
 * продажа товара за наличные и пересменка. Пока связь есть — кэш тарифов, товаров и смены, ключ на
 * сервере; когда связь вернулась — журнал уходит на сервер.
 */
export function useOfflineDesk({
  backend,
  isOffline,
  canSeat,
  cash = NO_CASH_PERMISSIONS,
  client = offlineDeskClient
}: {
  backend: OperatorBackendContext | null;
  isOffline: boolean;
  canSeat: boolean;
  cash?: OfflineCashPermissions;
  client?: OfflineDeskClient;
}): OfflineDesk {
  const { t } = useI18n();
  const toast = useToast();
  const hostAvailable = client.available() && canSeat && backend !== null;
  const branchId = backend?.branchId ?? null;
  const [records, setRecords] = useState<OfflineJournalRecord[]>([]);
  const [cache, setCache] = useState<OfflineDeskCache | null>(() => (branchId ? readOfflineDeskCache(branchId) : null));
  const [, setTick] = useState(0);
  // Журнал досылается — кэш перечитывается: смена, закрытая или открытая без связи, теперь на сервере.
  const [cacheNonce, setCacheNonce] = useState(0);
  const [syncedCount, setSyncedCount] = useState(0);
  const syncing = useRef(false);
  const registeredFor = useRef<string | null>(null);
  const refreshCache = useRef<(() => Promise<void>) | null>(null);

  const clients = useMemo(
    () => (backend ? createAuthenticatedOperatorClients(backend.config, backend.session) : null),
    [backend]
  );

  const reload = useCallback(async () => {
    if (!hostAvailable) return;
    try {
      // Журнал на диске один на все филиалы этого ПК; записи без филиала (старые) считаем этого.
      const all = await client.read();
      setRecords(all.filter((record) => !record.branchId || record.branchId === branchId));
    } catch {
      // Журнал не прочитать — офлайн-сессий на карте не покажем, но и денег не потеряем: они на диске.
    }
  }, [branchId, client, hostAvailable]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { setCache(branchId ? readOfflineDeskCache(branchId) : null); }, [branchId]);

  // Карточка места считает «осталось» сама, но место освобождается по времени — раз в полминуты
  // перечитываем, какие офлайн-сессии ещё идут.
  usePolling(() => setTick((value) => value + 1), 30_000);

  // Пока связь есть: тарифы и открытая смена — в кэш, ключ этого ПК — на сервер.
  useEffect(() => {
    if (!hostAvailable || isOffline || !clients || !branchId) return undefined;
    let disposed = false;
    const refresh = async () => {
      try {
        const [tariffs, shift, catalog, categories] = await Promise.all([
          clients.settings.getTariffOptions(branchId),
          clients.shifts.getCurrentShift(branchId),
          clients.pos.getCatalog(branchId),
          clients.settings.listProductCategories(branchId)
        ]);
        if (disposed) return;
        const directory = readCategoryDirectory(Array.isArray(categories) ? categories : []);
        // В кэш — только то, что продаётся сейчас: скрытую категорию сервер не продал бы и при связи.
        const products = (Array.isArray(catalog) ? catalog : [])
          .filter((product) => product.isActive && directory.get(product.categoryId)?.isActive !== false)
          .map((product) => ({
            productId: product.productId, name: product.name, priceMinorUnits: product.price.minorUnits, currencyCode: product.price.currencyCode
          }));
        const next: OfflineDeskCache = {
          tariffs,
          products,
          shiftId: shift?.shiftId ?? null,
          shiftOpenedByStaffUserId: shift?.openedByStaffUserId ?? null,
          currencyCode: shift?.startingCash.currencyCode ?? products[0]?.currencyCode ?? tariffs[0]?.currencyCode,
          cachedAtMs: Date.now()
        };
        writeOfflineDeskCache(branchId, next);
        setCache(next);
      } catch {
        // Не удалось обновить — остаётся прежний кэш.
      }

      if (registeredFor.current !== branchId) {
        try {
          await registerDeskKey(client, (request) => clients.offlineDesk.registerKey(branchId, request));
          registeredFor.current = branchId;
        } catch {
          // Повторим со следующим обновлением.
        }
      }
    };
    void refresh();
    refreshCache.current = refresh;
    return () => { disposed = true; refreshCache.current = null; };
  }, [branchId, cacheNonce, client, clients, hostAvailable, isOffline]);

  usePolling(() => refreshCache.current?.(), CACHE_REFRESH_MS);

  // Связь вернулась — журнал на сервер порциями не больше потолка сервера. Убираем из журнала только то, на что
  // пришёл окончательный ответ; отказ «нет права» окончательным не считаем: запись остаётся менеджеру.
  const staffUserId = backend?.session.staffUserId ?? null;
  // Записи, которые сервер отказал для этого сотрудника: повторять их досылку бессмысленно, пока не придёт другой.
  const refusedIds = useRef<{ staffUserId: string | null; ids: Set<string> }>({ staffUserId: null, ids: new Set() });
  const { sell: canSellRight, openShift: openShiftRight, closeShift: closeShiftRight, closeOwnShift: closeOwnShiftRight } = cash;
  useEffect(() => {
    if (!hostAvailable || isOffline || !clients || !branchId || records.length === 0 || syncing.current) return;
    if (refusedIds.current.staffUserId !== staffUserId) refusedIds.current = { staffUserId, ids: new Set() };
    const { send, held } = splitJournalForUpload(
      records,
      { sell: canSellRight, openShift: openShiftRight, closeShift: closeShiftRight, closeOwnShift: closeOwnShiftRight },
      refusedIds.current.ids
    );
    if (send.length === 0) return;
    syncing.current = true;
    void (async () => {
      let applied = 0;
      let rejected = 0;
      let rejectedShifts = 0;
      let waiting = held.length;
      let progressed = false;
      try {
        for (const chunk of chunkJournal(send)) {
          const response = await clients.offlineDesk.uploadJournal(branchId, { records: chunk.map(toServerRecord) });
          const refused = response.results.filter((result) => result.status === 'rejected' && result.code === NOT_ALLOWED_CODE);
          for (const result of refused) refusedIds.current.ids.add(result.id);
          const final = response.results.filter((result) => !refused.includes(result));
          await client.acknowledge(final.map((result) => result.id));
          // В «Кассе» видны только записи с деньгами; отказ по смене или «конец сессии» там искать незачем.
          for (const result of final.filter((item) => item.status === 'rejected')) {
            const kind = chunk.find((record) => record.id === result.id)?.kind;
            if (kind === 'sale' || kind === 'session_started' || kind === 'session_extended') rejected += 1;
            else if (kind === 'shift_opened' || kind === 'shift_closed') rejectedShifts += 1;
          }
          applied += final.length - final.filter((result) => result.status === 'rejected').length;
          waiting += refused.length;
          progressed = true;
        }
      } catch {
        // Не дошло — журнал на месте, попробуем со следующим изменением.
      } finally {
        if (applied > 0) toast.success(t('op.offline.synced', { count: applied }));
        if (rejected > 0) toast.error(t('op.offline.syncRejected', { count: rejected }));
        if (rejectedShifts > 0) toast.error(t('op.offline.syncShiftRejected'));
        if (waiting > 0) toast.error(t('op.offline.syncNotAllowed', { count: waiting }));
        if (progressed) setSyncedCount((value) => value + 1);
        syncing.current = false;
      }
      // Перечитываем журнал и кэш только если что-то ушло: иначе сбой сети крутил бы досылку по кругу.
      if (progressed) {
        await reload();
        setCacheNonce((value) => value + 1);
      }
    })();
  }, [branchId, canSellRight, client, clients, closeOwnShiftRight, closeShiftRight, hostAvailable, isOffline, openShiftRight, records, reload, staffUserId, t, toast]);

  const tariffs = cache?.tariffs ?? [];
  const shift = useMemo(
    () => currentOfflineShift({ shiftId: cache?.shiftId ?? null, shiftOpenedByStaffUserId: cache?.shiftOpenedByStaffUserId }, records, staffUserId),
    [cache, records, staffUserId]
  );
  const shiftId = shift.shiftId;
  // Валюта смены известна только из кэша (смена или тарифы). Без него 'TJS' по умолчанию открыл бы смену в
  // валюте, которой в этом клубе может не быть, и сервер отказал бы ей вместе со всеми деньгами.
  const knownCurrency = cache?.currencyCode ?? tariffs[0]?.currencyCode ?? null;
  const currencyCode = knownCurrency ?? 'TJS';
  const sessions = useMemo(() => foldOfflineSessions(records, tariffs), [records, tariffs]);
  const sessionsBySeat = liveOfflineSessionsBySeat(sessions, Date.now());
  const tariffsNow = useMemo(() => tariffs.filter((tariff) => tariffAppliesAt(tariff, new Date())), [tariffs]);

  const unavailableReason: OfflineDesk['unavailableReason'] = !hostAvailable
    ? 'no-host'
    : !cache || cache.tariffs.length === 0
      ? 'no-cache'
      : !shiftId
        // Смену закрыли уже без связи — это не «не открыта, когда пропала связь».
        ? records.some((record) => record.kind === 'shift_closed') ? 'shift-closed' : 'no-shift'
        : null;

  const send = useCallback(async (address: string, lease: Parameters<OfflineDeskClient['sendLease']>[1]) => {
    const response = await client.sendLease(address, lease);
    if (!response.accepted) throw new OfflineSeatRefusedError(response.reasonCode ?? null);
  }, [client]);

  const append = useCallback(async (record: OfflineJournalRecord) => {
    const stamped = branchId ? { ...record, branchId } : record;
    await client.append(stamped);
    setRecords((current) => [...current, stamped]);
  }, [branchId, client]);

  /** Убрать запись, которую только что положили: команда ПК не прошла, и записанное не случилось. */
  const discard = useCallback(async (id: string) => {
    try {
      await client.acknowledge([id]);
    } catch {
      return;
    }
    setRecords((current) => current.filter((record) => record.id !== id));
  }, [client]);

  const seatGuest = useCallback(async (seat: SeatSummary, tariff: TariffOptionDto, minutes: number) => {
    if (!backend || !shiftId || !seat.deviceId || !seat.deviceNetworkAddress) throw new Error('not-ready');
    const sessionId = crypto.randomUUID();
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + minutes * 60_000);
    const lease = {
      sessionId, organizationId: backend.session.organizationId, branchId: backend.branchId, seatId: seat.id,
      deviceId: seat.deviceId, state: 'Active', sequence: 1, issuedAtUtc: issuedAt.toISOString(), expiresAtUtc: expiresAt.toISOString()
    };
    const lockBack = () => client.sendLease(seat.deviceNetworkAddress!, {
      ...lease, state: 'Ended', sequence: 2, expiresAtUtc: new Date(Date.now() + END_LEASE_MS).toISOString()
    });
    try {
      await send(seat.deviceNetworkAddress, lease);
    } catch (failure) {
      // Хост не дождался ответа, а агент мог уже открыть ПК: без записи о деньгах это бесплатная игра.
      // Запираем обратно; не вышло и это — ПК, скорее всего, и правда недоступен.
      if (!commandNotApplied(failure)) {
        try { await lockBack(); } catch { /* ПК недоступен: кассир увидит ошибку и проверит его. */ }
      }
      throw failure;
    }
    try {
      await append({
        id: crypto.randomUUID(), kind: 'session_started', sessionId, occurredAtUtc: issuedAt.toISOString(), shiftId,
        seatId: seat.id, deviceId: seat.deviceId, deviceAddress: seat.deviceNetworkAddress, tariffRuleVersionId: tariff.tariffRuleVersionId,
        tariffName: tariff.name, minutes, chargeMinorUnits: tariffPriceForMinutes(tariff, minutes), currencyCode: tariff.currencyCode,
        pricePerHourMinorUnits: tariff.pricePerHourMinorUnits, roundingIncrementMinutes: tariff.roundingIncrementMinutes,
        sequence: 1, leaseExpiresAtUtc: lease.expiresAtUtc
      });
    } catch (error) {
      // ПК открыт, а запись о деньгах не легла — запираем обратно: открытый ПК без записи — бесплатная игра.
      await lockBack();
      throw error;
    }
  }, [append, backend, client, send, shiftId]);

  const extend = useCallback(async (session: OfflineSession, minutes: number) => {
    if (!backend || !shiftId) throw new Error('not-ready');
    // Тариф со старой записи не нашёлся (журнал до этой версии): цену не знаем, и продление по нулю было бы подарком.
    if (session.priceUnknown) throw new Error('price-unknown');
    const now = new Date();
    const base = Math.max(Date.parse(session.endsAtUtc), now.getTime());
    const expiresAt = new Date(base + minutes * 60_000).toISOString();
    const sequence = session.sequence + 1;
    // Сначала запись, потом команда ПК. Наоборот, не легшая запись оставляла ПК продлённым бесплатно, а повтор
    // падал по stale_lease. Журнал не отстаёт от ПК: ПК отказал — запись убираем, ответа не дождались — оставляем
    // (ПК мог продлиться, и деньги за это время взяты).
    const record: OfflineJournalRecord = {
      id: crypto.randomUUID(), kind: 'session_extended', sessionId: session.sessionId, occurredAtUtc: now.toISOString(), shiftId,
      minutes, chargeMinorUnits: extensionPrice(session, minutes), currencyCode: session.currencyCode, sequence, leaseExpiresAtUtc: expiresAt
    };
    await append(record);
    try {
      await send(session.deviceAddress, {
        sessionId: session.sessionId, organizationId: backend.session.organizationId, branchId: backend.branchId, seatId: session.seatId,
        deviceId: session.deviceId, state: 'Active', sequence, issuedAtUtc: now.toISOString(), expiresAtUtc: expiresAt
      });
    } catch (failure) {
      if (commandNotApplied(failure)) await discard(record.id);
      throw failure;
    }
  }, [append, backend, discard, send, shiftId]);

  const end = useCallback(async (session: OfflineSession) => {
    // Денег «конец» не берёт и смены не требует: гость уходит и между сменами.
    if (!backend) throw new Error('not-ready');
    const now = new Date();
    const sequence = session.sequence + 1;
    await send(session.deviceAddress, {
      sessionId: session.sessionId, organizationId: backend.session.organizationId, branchId: backend.branchId, seatId: session.seatId,
      deviceId: session.deviceId, state: 'Ended', sequence, issuedAtUtc: now.toISOString(),
      expiresAtUtc: new Date(now.getTime() + END_LEASE_MS).toISOString()
    });
    await append({
      id: crypto.randomUUID(), kind: 'session_ended', sessionId: session.sessionId, occurredAtUtc: now.toISOString(), shiftId: shiftId ?? session.shiftId,
      sequence, leaseExpiresAtUtc: now.toISOString()
    });
  }, [append, backend, send, shiftId]);

  const sell = useCallback(async (lines: OfflineSaleLine[]) => {
    if (!shiftId || lines.length === 0) throw new Error('not-ready');
    await append({
      id: crypto.randomUUID(), kind: 'sale', sessionId: NO_SESSION, occurredAtUtc: new Date().toISOString(), shiftId,
      chargeMinorUnits: lines.reduce((sum, line) => sum + line.unitPriceMinorUnits * line.quantity, 0), currencyCode, lines
    });
  }, [append, currencyCode, shiftId]);

  const closeShift = useCallback(async (countedCashMinorUnits: number, note: string) => {
    if (!shiftId) throw new Error('not-ready');
    await append({
      id: crypto.randomUUID(), kind: 'shift_closed', sessionId: NO_SESSION, occurredAtUtc: new Date().toISOString(), shiftId,
      cashMinorUnits: countedCashMinorUnits, note
    });
  }, [append, shiftId]);

  const openShift = useCallback(async (startingCashMinorUnits: number, note: string) => {
    if (shiftId) throw new Error('shift-open');
    if (knownCurrency === null) throw new Error('not-ready');
    await append({
      id: crypto.randomUUID(), kind: 'shift_opened', sessionId: NO_SESSION, occurredAtUtc: new Date().toISOString(),
      shiftId: crypto.randomUUID(), currencyCode: knownCurrency, cashMinorUnits: startingCashMinorUnits, note
    });
  }, [append, knownCurrency, shiftId]);

  return {
    ready: unavailableReason === null,
    unavailableReason,
    isOffline,
    sessionsBySeat,
    pendingCount: records.length,
    syncedCount,
    tariffsNow,
    seatGuest,
    extend,
    end,
    priceFor: tariffPriceForMinutes,
    extensionPriceFor: extensionPrice,
    products: cache?.products ?? [],
    cachedAtMs: cache?.cachedAtMs ?? null,
    shiftId,
    currencyCode,
    canSell: hostAvailable && cash.sell,
    canCloseShift: hostAvailable && (cash.closeShift || (cash.closeOwnShift && shift.openedByMe)),
    canOpenShift: hostAvailable && cash.openShift && knownCurrency !== null,
    sell,
    closeShift,
    openShift
  };
}

/** На сервер — только его поля: адрес ПК и аренда нужны лишь Панели, пока нет связи. */
function toServerRecord(record: OfflineJournalRecord) {
  return {
    id: record.id, kind: record.kind, sessionId: record.sessionId, occurredAtUtc: record.occurredAtUtc, shiftId: record.shiftId,
    seatId: record.seatId ?? null, deviceId: record.deviceId ?? null, tariffRuleVersionId: record.tariffRuleVersionId ?? null,
    minutes: record.minutes ?? 0, chargeMinorUnits: record.chargeMinorUnits ?? 0, currencyCode: record.currencyCode ?? null,
    lines: record.lines?.map(({ productId, quantity, unitPriceMinorUnits }) => ({ productId, quantity, unitPriceMinorUnits })) ?? null,
    cashMinorUnits: record.cashMinorUnits ?? 0, note: record.note ?? null
  };
}

/**
 * Карта без связи: места, где по журналу сидит гость, — заняты, со своим «осталось». Сервер о них ещё не
 * знает, поэтому без наложения карта показала бы их свободными, и кассир посадил бы второго гостя.
 */
export function withOfflineSessions(seats: SeatSummary[], sessionsBySeat: Map<string, OfflineSession>, guestLabel: string, sessionLabel: string): SeatSummary[] {
  if (sessionsBySeat.size === 0) return seats;
  return seats.map((seat) => {
    const session = sessionsBySeat.get(seat.id);
    if (!session) return seat;
    const deadline = Date.parse(session.endsAtUtc);
    return {
      ...seat,
      tone: 'active',
      stateLabel: sessionLabel,
      player: guestLabel,
      hasActiveSession: true,
      activeSessionId: session.sessionId,
      sessionState: 'Active',
      sessionBillingMode: 'prepaid_cash',
      remainingSeconds: Math.max(0, Math.round((deadline - Date.now()) / 1000)),
      remainingDeadlineMs: deadline,
      sessionStartedAtUtc: session.startedAtUtc,
      tariffName: session.tariffName,
      isOfflineSession: true
    };
  });
}
