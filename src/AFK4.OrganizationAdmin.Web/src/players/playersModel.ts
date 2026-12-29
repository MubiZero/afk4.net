// Players-feature model surface (зеркало паттерна src/booking/). Общие мапперы
// (projectPlayerClient/playerPackageLabel/PlayerClientItem) остаются в operatorHelpers,
// т.к. их используют POS/Брони/Карта — здесь только ре-экспорт, чтобы у фичи был
// единый импорт. Players-эксклюзивные чистые функции живут здесь.
import { formatMinorUnits, formatTime, type PlayerClientItem, type TFunc, cashReasonLabel } from '../operatorHelpers';
import type { LedgerEntryDto, PlayerPackageDto, ReservationDto, SessionTimelineItemDto } from '../operatorApiClients';
import type { LedgerEntryTypeName } from '@afk4/contracts';
import type { MessageKey } from '@afk4/i18n';
import { formatDateParts, formatDuration, formatMinuteOfDay } from '@afk4/formatting';

export { projectPlayerClient, playerPackageLabel, type PlayerClientItem } from '../operatorHelpers';

export function fixturePlayers(currencyCode: string, t: TFunc): PlayerClientItem[] {
  const example = t('op.helper.player.fixture.example');
  return [
    { name: 'Madina S.', isActive: true, status: 'active', balanceMinorUnits: 46000, debtMinorUnits: 0, last: example, tone: 'active', detail: t('op.helper.player.fixture.localCard'), phoneNumber: '+992 90 555 22 11', source: 'fixture', createdAtUtc: null, lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false },
    { name: 'Amir K.', isActive: true, status: 'active', balanceMinorUnits: 12000, debtMinorUnits: 0, last: example, tone: 'active', detail: formatMinorUnits(12000, currencyCode), phoneNumber: '', source: 'fixture', createdAtUtc: null, lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false },
    { name: 'Olim K.', isActive: true, status: 'debt', balanceMinorUnits: 0, debtMinorUnits: 3500, last: example, tone: 'debt', detail: t('op.helper.player.fixture.debtDetail'), phoneNumber: '', source: 'fixture', createdAtUtc: null, lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false }
  ];
}

// Maps the stable status key from projectPlayerClient/fixturePlayers to a localized label.
export function playerStatusLabel(status: string, t: TFunc): string {
  switch (status) {
    case 'active':
      return t('op.players.status.active');
    case 'debt':
      return t('common.debt');
    case 'inactive':
      return t('op.players.status.inactive');
    default:
      return status;
  }
}

// Карта entryType → существующий каталожный ключ ledger.type.* (ru/en/tg уже заполнены).
// Таблица полная по типу: тип, который сервер завёл, а стойка не назвала, не соберётся.
const LEDGER_TYPE_KEYS: Record<LedgerEntryTypeName, MessageKey> = {
  top_up: 'ledger.type.top_up',
  gameplay_charge: 'ledger.type.gameplay_charge',
  package_purchase: 'ledger.type.package_purchase',
  package_consumption: 'ledger.type.package_consumption',
  bonus_grant: 'ledger.type.bonus_grant',
  bonus_consumption: 'ledger.type.bonus_consumption',
  refund: 'ledger.type.refund',
  manual_correction: 'ledger.type.manual_correction',
  postpaid_debt: 'ledger.type.postpaid_debt',
  debt_payment: 'ledger.type.debt_payment',
  wallet_payment: 'ledger.type.wallet_payment',
  reversal: 'ledger.type.reversal',
  cashback: 'ledger.type.cashback',
  // Эти строки стойка называла «Операция», хотя в общем каталоге они давно есть: кассир видел в
  // истории клиента безымянные движения денег там, где игрок в приложении читал их по имени.
  referral_bonus: 'ledger.type.referral_bonus',
  birthday_bonus: 'ledger.type.birthday_bonus',
  reservation_hold: 'ledger.type.reservation_hold',
  reservation_no_show_fee: 'ledger.type.reservation_no_show_fee',
  tournament_entry_fee: 'ledger.type.tournament_entry_fee',
  tournament_entry_refund: 'ledger.type.tournament_entry_refund',
  tournament_prize: 'ledger.type.tournament_prize',
  tip: 'ledger.type.tip',
  opening_balance: 'ledger.type.opening_balance'
};

export function ledgerTypeLabel(entryType: string, t: TFunc): string {
  return Object.hasOwn(LEDGER_TYPE_KEYS, entryType)
    ? t(LEDGER_TYPE_KEYS[entryType as LedgerEntryTypeName])
    : t('op.players.ledger.type.fallback');
}

export interface LedgerEntryView {
  id: string;
  timeLabel: string;
  typeLabel: string;
  description: string;
  reason: string;
  accountType: string;
  quantitySeconds: number;
  amountMinorUnits: number;
  currencyCode: string;
  isCredit: boolean;   // знак суммы: >=0 = кредит (зелёный), <0 = дебет (красный)
  isReversal: boolean; // запись реверсирует другую (reversesLedgerEntryId != null)
  refundableMinorUnits: number; // сколько ещё можно вернуть; 0 — кнопки «Вернуть» нет
}

function humanReason(entry: LedgerEntryDto, t: TFunc): string {
  const birthday = entry.entryType === 'birthday_bonus' ? /^birthday (\d{4})$/.exec(entry.reason ?? '') : null;
  if (birthday) return t('op.players.ledger.birthdayYear', { year: birthday[1] });
  // Причина, повторяющая тип записи («tip»), ничего не добавляет к названию строки.
  return entry.reason === entry.entryType ? '' : cashReasonLabel(entry.reason, t);
}

export function projectLedgerEntry(entry: LedgerEntryDto, t: TFunc): LedgerEntryView {
  const minorUnits = entry.amount?.minorUnits ?? 0;
  return {
    id: entry.ledgerEntryId,
    timeLabel: formatTime(entry.createdAtUtc),
    typeLabel: ledgerTypeLabel(entry.entryType, t),
    // У подарка на день рождения сервер пишет машинные описание и причину («birthday_bonus ·
    // birthday 2026»): тип записи уже назван словами, а год — переводим.
    description: entry.description === entry.entryType ? '' : cashReasonLabel(entry.description, t),
    reason: humanReason(entry, t),
    accountType: entry.accountType,
    quantitySeconds: entry.quantitySeconds ?? 0,
    amountMinorUnits: minorUnits,
    currencyCode: entry.amount?.currencyCode ?? '',
    isCredit: minorUnits >= 0,
    isReversal: entry.reversesLedgerEntryId != null,
    refundableMinorUnits: entry.refundableMinorUnits ?? Math.abs(minorUnits)
  };
}

export interface PlayerPackageView {
  id: string;
  name: string;
  remainingIncludedMinutes: number;
  remainingBonusMinutes: number;
  totalRemainingMinutes: number;
  expiryLabel: string | null; // локализованная дата срока; null = бессрочно
  isExpired: boolean;
  isRefunded: boolean; // возвращён: срок такого пакета — день возврата
  hoursLabel: string | null; // «22:00–08:00»; null = круглые сутки
  outsideNow: boolean; // часы есть, и сейчас не они
}

/** Часы действия пакета по времени клуба, «22:00–08:00»; null — действует круглые сутки. */
export function packageHoursLabel(pkg: { appliesFromMinuteOfDay?: number | null; appliesToMinuteOfDay?: number | null }): string | null {
  const from = pkg.appliesFromMinuteOfDay;
  const to = pkg.appliesToMinuteOfDay;
  return from == null || to == null || from === to ? null : `${formatMinuteOfDay(from)}–${formatMinuteOfDay(to)}`;
}

export function projectPlayerPackage(pkg: PlayerPackageDto, t: TFunc, locale: string): PlayerPackageView {
  const includedMinutes = Math.floor((pkg.remainingIncludedSeconds ?? 0) / 60);
  const bonusMinutes = Math.floor((pkg.remainingBonusSeconds ?? 0) / 60);
  const expiresAt = pkg.expiresAtUtc ? new Date(pkg.expiresAtUtc) : null;
  const validExpiry = expiresAt !== null && !Number.isNaN(expiresAt.getTime());
  return {
    id: pkg.playerPackageId,
    name: pkg.name || t('op.players.profile.packageFallback'),
    remainingIncludedMinutes: includedMinutes,
    remainingBonusMinutes: bonusMinutes,
    totalRemainingMinutes: includedMinutes + bonusMinutes,
    expiryLabel: validExpiry ? formatDateParts(expiresAt!, locale, { day: '2-digit', month: 'short', year: 'numeric' }) : null,
    isExpired: validExpiry ? expiresAt!.getTime() < Date.now() : false,
    isRefunded: pkg.refunded === true,
    hoursLabel: packageHoursLabel(pkg),
    outsideNow: pkg.appliesNow === false
  };
}

// Честные сегменты по реальным полям, на СТАБИЛЬНЫХ id (label локализуется на render —
// id не зависит от языка, что чинит латентный баг с фильтром по локализованной строке).
export type ClientSegmentId = 'all' | 'debt' | 'inactive';

export interface ClientSegment {
  id: ClientSegmentId;
  label: string;
  count: number;
}

export function matchesSegment(client: PlayerClientItem, id: ClientSegmentId): boolean {
  switch (id) {
    case 'all':
      return true;
    case 'debt':
      return client.debtMinorUnits > 0;
    case 'inactive':
      return !client.isActive;
    default:
      return false;
  }
}

export type ClientSegmentCounts = Record<ClientSegmentId, number>;

// counts — то, что насчитал сервер по всем клиентам; без них (учебный режим, пока итоги в пути)
// считаем по загруженному списку.
export function buildClientSegments(clients: PlayerClientItem[], t: TFunc, counts?: ClientSegmentCounts): ClientSegment[] {
  const ids: ClientSegmentId[] = ['all', 'debt', 'inactive'];
  const labels: Record<ClientSegmentId, MessageKey> = {
    all: 'common.all',
    debt: 'op.players.segments.debt',
    inactive: 'op.players.segments.inactive'
  };
  return ids.map((id) => ({
    id,
    label: t(labels[id]),
    count: counts?.[id] ?? clients.filter((c) => matchesSegment(c, id)).length
  }));
}

// Строка списка после денежной операции: баланс и долг — из свежей сводки кошелька, а вместе с
// ними и отметка «долг». Без этого список, шапка и окна, что берут баланс из строки («Посадить за
// ПК»), показывали старую сумму, пока карточка уже показывала новую.
export function withWallet(client: PlayerClientItem, balanceMinorUnits: number, debtMinorUnits: number): PlayerClientItem {
  if (client.balanceMinorUnits === balanceMinorUnits && client.debtMinorUnits === debtMinorUnits) return client;
  return {
    ...client,
    balanceMinorUnits,
    debtMinorUnits,
    status: !client.isActive ? 'inactive' : debtMinorUnits > 0 ? 'debt' : 'active',
    tone: !client.isActive ? 'regular' : debtMinorUnits > 0 ? 'debt' : 'active'
  };
}

// Денежная картина базы для шапки раздела: сколько лежит на балансах и сколько должны, по
// загруженному списку. Число клиентов сюда не входит — его показывает фильтр «Все» под шапкой.
export interface ClientOverview {
  balanceMinorUnits: number;
  debtMinorUnits: number;
}

export function buildClientOverview(clients: PlayerClientItem[]): ClientOverview {
  return clients.reduce<ClientOverview>((acc, c) => ({
    balanceMinorUnits: acc.balanceMinorUnits + Math.max(0, c.balanceMinorUnits),
    debtMinorUnits: acc.debtMinorUnits + Math.max(0, c.debtMinorUnits)
  }), { balanceMinorUnits: 0, debtMinorUnits: 0 });
}

// ── Кросс-контекст профиля: «играет сейчас» + «ближайшая бронь» ──────────────────
// Сессия «занимает место», если совпадает аккаунт, она не завершена и в активном состоянии.
const BLOCKING_SESSION_STATES = ['active', 'paused', 'ending'];
// «Живые» брони (не отменены/не отыграны). Сервер уже отсортировал по времени старта,
// поэтому первая подходящая — ближайшая.
const UPCOMING_RESERVATION_STATES = ['pending', 'confirmed'];

export interface ClientLiveContext {
  session: { seatName: string; untilLabel: string | null } | null; // untilLabel null = открытый счёт
  nextBooking: { timeLabel: string; seatName: string | null } | null;
}

export function buildClientContext(
  sessions: SessionTimelineItemDto[],
  reservations: ReservationDto[],
  playerAccountId: string
): ClientLiveContext {
  const activeSession = sessions.find((session) =>
    session.playerAccountId === playerAccountId &&
    session.endedAtUtc == null &&
    BLOCKING_SESSION_STATES.includes(session.state)
  ) ?? null;

  // Брони уже отфильтрованы сервером по playerAccountId, но перепроверяем на клиенте: если бэкенд
  // когда-нибудь проигнорирует параметр, в профиль не должна просочиться чужая бронь.
  const nextBooking = reservations.find((reservation) =>
    reservation.playerAccountId === playerAccountId &&
    UPCOMING_RESERVATION_STATES.includes(reservation.state)
  ) ?? null;

  return {
    session: activeSession === null ? null : {
      seatName: activeSession.seatName,
      untilLabel: activeSession.endsAtUtc ? formatTime(activeSession.endsAtUtc) : null
    },
    nextBooking: nextBooking === null ? null : {
      timeLabel: formatTime(nextBooking.startsAtUtc),
      seatName: nextBooking.seatName || null
    }
  };
}

// «Один проход» вариант buildClientContext для таблицы: sessions/reservations грузятся ОДИН
// раз для всего списка (а не рефетчатся на клиента), затем раскладываются по playerAccountId.
// Фикстурные клиенты (без playerAccountId) не имеют серверного контекста — пропускаем их.
export function buildClientContextMap(
  sessions: SessionTimelineItemDto[],
  reservations: ReservationDto[],
  clients: PlayerClientItem[]
): Map<string, ClientLiveContext> {
  const contextByPlayerId = new Map<string, ClientLiveContext>();
  for (const client of clients) {
    if (!client.playerAccountId) continue;
    contextByPlayerId.set(client.playerAccountId, buildClientContext(sessions, reservations, client.playerAccountId));
  }
  return contextByPlayerId;
}

// ── Таблица клиентов: тег «Новый», относительный визит, банк времени пакета ──────

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Клиент — «Новый», если зарегистрирован младше порога (по умолчанию неделя). nowMs передаётся
// аргументом (а не Date.now() внутри), чтобы функция была детерминируемой в тестах.
export function isNewClient(createdAtUtc: string | null, nowMs: number, thresholdDays = 7): boolean {
  if (!createdAtUtc) return false;
  const createdMs = new Date(createdAtUtc).getTime();
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs < thresholdDays * MS_PER_DAY;
}

// Компактная метка последнего визита для узкой колонки таблицы: N мин/N ч назад, вчера, N дн., N нед.,
// «—». «Сейчас» здесь нет намеренно: так пишет таблица только тому, у кого идёт сессия (есть живой
// контекст), а по одной отметке «заходил сегодня» не отличить игрока за ПК от ушедшего два часа
// назад — приёмка 30.09.2026 показала «сейчас» у ушедшего в 11:32. «N дн.»/«N нед.» — намеренно
// плюрал-инвариантная форма (не ICU-plural): сокращённо «1 дн.»/«5 дн.» звучат нормально, а полная
// фраза «5 дней» не влезает в колонку.
export function relativeVisitLabel(lastActivityAtUtc: string | null, nowMs: number, t: TFunc): string {
  if (!lastActivityAtUtc) return '—';
  const lastMs = new Date(lastActivityAtUtc).getTime();
  if (Number.isNaN(lastMs)) return '—';

  const elapsedMs = Math.max(0, nowMs - lastMs);
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return t('op.players.visit.minutesAgo', { n: Math.max(1, minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('op.players.visit.hoursAgo', { n: hours });

  const days = Math.floor(elapsedMs / MS_PER_DAY);
  if (days === 1) return t('op.players.visit.yesterday');
  if (days < 7) return t('op.players.visit.daysAgo', { n: days });
  return t('op.players.visit.weeksAgo', { n: Math.ceil(days / 7) });
}

// «Банк времени» под именем клиента в таблице — название активного пакета + остаток минут.
// null, если у клиента нет активного пакета (не рендерить пустую строку).
export function activePackageLabel(name: string | null, minutes: number, t: TFunc): string | null {
  if (!name) return null;
  return t('op.players.package.timeBank', { name, duration: formatDuration(minutes, t) });
}
