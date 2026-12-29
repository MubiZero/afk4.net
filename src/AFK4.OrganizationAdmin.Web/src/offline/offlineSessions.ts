import type { TariffOptionDto } from '@afk4/contracts';
import { priceForMinutes } from '@afk4/money';

/** Номер сессии у записей кассы, которые не о сессии: продажа и смена. */
export const NO_SESSION = '00000000-0000-0000-0000-000000000000';

/** Товар, проданный без связи: имя и цена — из кэша, по ним взяли деньги. */
export interface OfflineSaleLine {
  productId: string;
  name: string;
  quantity: number;
  unitPriceMinorUnits: number;
}

/**
 * Запись журнала кассы без интернета. Поля сервера (OfflineJournalRecordDto) плюс то, что нужно Панели,
 * пока связи нет: адрес ПК, номер аренды и её конец.
 */
export interface OfflineJournalRecord {
  id: string;
  kind: 'session_started' | 'session_extended' | 'session_ended' | 'sale' | 'shift_closed' | 'shift_opened';
  sessionId: string;
  occurredAtUtc: string;
  shiftId: string;
  seatId?: string;
  deviceId?: string;
  deviceAddress?: string;
  tariffRuleVersionId?: string;
  tariffName?: string;
  /**
   * Цена часа и шаг округления тарифа на момент посадки. Продление считается по ним, а не по текущему кэшу
   * тарифов: тариф мог обновиться или пропасть, и продление стоило бы ноль.
   */
  pricePerHourMinorUnits?: number;
  roundingIncrementMinutes?: number;
  /** Филиал, в котором записали: журнал лежит на ПК один на все филиалы, а на сервер уходит в свой. */
  branchId?: string;
  minutes?: number;
  chargeMinorUnits?: number;
  currencyCode?: string;
  sequence?: number;
  leaseExpiresAtUtc?: string;
  lines?: OfflineSaleLine[];
  /** Наличные в ящике: посчитанные при закрытии смены или размен при открытии. */
  cashMinorUnits?: number;
  note?: string;
}

/** Гость, посаженный без связи: то, что Панель знает о нём по журналу. */
export interface OfflineSession {
  sessionId: string;
  seatId: string;
  deviceId: string;
  deviceAddress: string;
  /** Смена, в которой посадили: ею помечается «конец», когда открытой смены уже нет. */
  shiftId: string;
  tariffRuleVersionId: string;
  tariffName: string;
  pricePerHourMinorUnits: number;
  roundingIncrementMinutes: number;
  currencyCode: string;
  startedAtUtc: string;
  endsAtUtc: string;
  sequence: number;
  paidMinorUnits: number;
  ended: boolean;
  /** Цены нет ни в записи (старая), ни в кэше тарифов: продлевать по нулю нельзя. */
  priceUnknown: boolean;
}

/**
 * Офлайн-сессии по журналу. Журнал — единственный источник: перезапуск Панели без связи не теряет
 * ни посаженных гостей, ни взятых денег.
 */
export function foldOfflineSessions(records: OfflineJournalRecord[], tariffs: TariffOptionDto[]): Map<string, OfflineSession> {
  const bySession = new Map<string, OfflineSession>();
  for (const record of records) {
    const current = bySession.get(record.sessionId);
    if (record.kind === 'session_started' && record.seatId && record.deviceId && record.deviceAddress) {
      const tariff = tariffs.find((option) => option.tariffRuleVersionId === record.tariffRuleVersionId);
      const pricePerHour = record.pricePerHourMinorUnits ?? tariff?.pricePerHourMinorUnits;
      bySession.set(record.sessionId, {
        sessionId: record.sessionId,
        seatId: record.seatId,
        deviceId: record.deviceId,
        deviceAddress: record.deviceAddress,
        shiftId: record.shiftId,
        tariffRuleVersionId: record.tariffRuleVersionId ?? '',
        tariffName: record.tariffName ?? tariff?.name ?? '',
        pricePerHourMinorUnits: pricePerHour ?? 0,
        roundingIncrementMinutes: record.roundingIncrementMinutes ?? tariff?.roundingIncrementMinutes ?? 1,
        currencyCode: record.currencyCode ?? 'TJS',
        startedAtUtc: record.occurredAtUtc,
        endsAtUtc: record.leaseExpiresAtUtc ?? record.occurredAtUtc,
        sequence: record.sequence ?? 1,
        paidMinorUnits: record.chargeMinorUnits ?? 0,
        ended: false,
        priceUnknown: pricePerHour === undefined
      });
    } else if (current && record.kind === 'session_extended') {
      current.endsAtUtc = record.leaseExpiresAtUtc ?? current.endsAtUtc;
      current.sequence = record.sequence ?? current.sequence;
      current.paidMinorUnits += record.chargeMinorUnits ?? 0;
    } else if (current && record.kind === 'session_ended') {
      current.sequence = record.sequence ?? current.sequence;
      current.ended = true;
    }
  }

  return bySession;
}

/**
 * Открытая смена без связи: та, что была открыта при обрыве, пока журнал её не закрыл, — или открытая
 * по журналу следующая. В неё ложатся деньги новых записей.
 */
export function currentOfflineShift(
  cached: { shiftId: string | null; shiftOpenedByStaffUserId?: string | null },
  records: OfflineJournalRecord[],
  staffUserId: string | null
): { shiftId: string | null; openedByMe: boolean } {
  let shiftId = cached.shiftId;
  let openedByMe = shiftId !== null && cached.shiftOpenedByStaffUserId === staffUserId;
  for (const record of records) {
    if (record.kind === 'shift_closed' && record.shiftId === shiftId) {
      shiftId = null;
      openedByMe = false;
    } else if (record.kind === 'shift_opened') {
      shiftId = record.shiftId;
      openedByMe = true;
    }
  }
  return { shiftId, openedByMe };
}

/** Идущие офлайн-сессии по месту: закончили кнопкой или вышло время — места они больше не держат. */
export function liveOfflineSessionsBySeat(sessions: Map<string, OfflineSession>, nowMs: number): Map<string, OfflineSession> {
  const bySeat = new Map<string, OfflineSession>();
  for (const session of sessions.values()) {
    if (!session.ended && Date.parse(session.endsAtUtc) > nowMs) bySeat.set(session.seatId, session);
  }
  return bySeat;
}

/**
 * Цена продления по правилам сервера (TariffBilling.ComputeForExtension): минимум тарифа уже оплачен на
 * старте, остаётся шаг округления вверх.
 */
export function extensionPrice(session: Pick<OfflineSession, 'pricePerHourMinorUnits' | 'roundingIncrementMinutes'>, minutes: number): number {
  if (!(minutes > 0)) return 0;
  const step = session.roundingIncrementMinutes;
  const billable = step > 1 ? Math.ceil(minutes / step) * step : minutes;
  return priceForMinutes(session.pricePerHourMinorUnits, billable);
}

/**
 * Действует ли тариф в этот момент — то же правило, что TariffSchedule.AppliesAt на сервере. Время —
 * часы этого ПК администратора: он стоит в самом клубе, а пояс филиала без связи не узнать.
 * Неделя с понедельника; окно через полночь принадлежит дню, в который началось.
 */
export function tariffAppliesAt(
  tariff: Pick<TariffOptionDto, 'appliesOnDaysMask' | 'appliesFromMinuteOfDay' | 'appliesToMinuteOfDay'>,
  at: Date
): boolean {
  const day = (at.getDay() + 6) % 7;
  const previousDay = (day + 6) % 7;
  const mask = tariff.appliesOnDaysMask ?? 0;
  const matches = (bit: number) => mask === 0 || (mask & (1 << bit)) !== 0;
  const minute = at.getHours() * 60 + at.getMinutes();
  const from = tariff.appliesFromMinuteOfDay;
  const to = tariff.appliesToMinuteOfDay;
  if (from == null || to == null || from === to) return matches(day);
  if (from < to) return matches(day) && minute >= from && minute < to;
  return (minute >= from && matches(day)) || (minute < to && matches(previousDay));
}

/** Сервер принимает за раз не больше стольких записей (OfflineJournalIngest.MaxRecordsPerUpload). */
export const MAX_RECORDS_PER_UPLOAD = 500;

/** Журнал порциями по порядку: накопилось больше потолка сервера — весь разом получил бы вечный 400. */
export function chunkJournal<T>(records: T[], size: number = MAX_RECORDS_PER_UPLOAD): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < records.length; index += size) chunks.push(records.slice(index, index + size));
  return chunks;
}

/** Права кассы того, кто досылает журнал: те же, что сервер проверит по каждой записи. */
export interface JournalSenderRights {
  sell: boolean;
  openShift: boolean;
  closeShift: boolean;
  closeOwnShift: boolean;
}

/**
 * Что из журнала можно слать этому сотруднику. Запись, на которую у него нет права, сервер откажет
 * (`offline_not_allowed`) окончательно, а Панель убирает из журнала всё, на что пришёл окончательный
 * ответ, — деньги ушли бы к владельцу только в виде отказа. Поэтому такая запись остаётся в журнале до
 * менеджера, а вместе с ней то, что без неё не применится: записи той же сессии и всё после записи
 * смены (иначе сервер откажет им как «неизвестной цели» или «смена уже открыта»).
 * `refusedIds` — записи, на которые сервер уже ответил `offline_not_allowed`.
 */
export function splitJournalForUpload(
  records: OfflineJournalRecord[],
  rights: JournalSenderRights,
  refusedIds: ReadonlySet<string>
): { send: OfflineJournalRecord[]; held: OfflineJournalRecord[] } {
  const send: OfflineJournalRecord[] = [];
  const held: OfflineJournalRecord[] = [];
  const blockedSessions = new Set<string>();
  let blockedAfterShift = false;
  for (const record of records) {
    const isSessionRecord = record.kind === 'session_started' || record.kind === 'session_extended' || record.kind === 'session_ended';
    const isShiftRecord = record.kind === 'shift_opened' || record.kind === 'shift_closed';
    const allowed =
      !refusedIds.has(record.id)
      && (record.kind !== 'sale' || rights.sell)
      && (record.kind !== 'shift_opened' || rights.openShift)
      && (record.kind !== 'shift_closed' || rights.closeShift || rights.closeOwnShift);
    const dependsOnHeld = blockedAfterShift || (isSessionRecord && blockedSessions.has(record.sessionId));
    if (allowed && !dependsOnHeld) {
      send.push(record);
      continue;
    }

    held.push(record);
    if (isSessionRecord) blockedSessions.add(record.sessionId);
    if (isShiftRecord && !allowed) blockedAfterShift = true;
  }

  return { send, held };
}
