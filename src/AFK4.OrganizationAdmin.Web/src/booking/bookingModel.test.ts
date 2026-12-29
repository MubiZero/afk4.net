import { describe, it, expect } from 'bun:test';
import type { SeatSummary } from '../operatorData';
import { aReservation } from '../test/reservationFixture';
import {
  mapReservationsToItems,
  mapSessionDtosToItems,
  computeAxis,
  buildSeatRows,
  unseatedOnlineRequests,
  bookingStateLabelKey,
  bookingDetailActions,
  isReservationStartable,
  respondCountdown,
  moveTargetSeats,
  sessionClashesWithWindow,
  type SessionDtoLike,
  type SessionItem
} from './bookingModel';

it('isReservationStartable: старт разрешён из подтверждённой и посаженной брони, как на сервере', () => {
  expect(isReservationStartable('confirmed')).toBe(true);
  expect(isReservationStartable('seated')).toBe(true);
  for (const state of ['pending', 'cancelled', 'no_show', 'rejected', 'completed', '']) {
    expect(isReservationStartable(state)).toBe(false);
  }
  expect(bookingDetailActions('seated').canStart).toBe(true);
  expect(bookingDetailActions('seated', false, true).canStart).toBe(false);
});

it('bookingDetailActions: pending confirms, confirmed starts, terminal states expose neither', () => {
  expect(bookingDetailActions('pending')).toEqual({ canConfirm: true, canStart: false, canSeat: true, canReject: true, canMarkNoShow: false });
  expect(bookingDetailActions('confirmed')).toEqual({ canConfirm: false, canStart: true, canSeat: true, canReject: false, canMarkNoShow: false });
  expect(bookingDetailActions('cancelled')).toEqual({ canConfirm: false, canStart: false, canSeat: false, canReject: false, canMarkNoShow: false });
});

// Посаженная бронь без запущенной сессии — это отмеченный приход: человек у стойки, машина ещё
// не запущена. Раньше такая бронь не предлагала ничего, и отметка прихода закрывала дверь к запуску.
it('bookingDetailActions: посаженная бронь ещё ждёт запуска сессии', () => {
  expect(bookingDetailActions('seated')).toEqual({ canConfirm: false, canStart: true, canSeat: false, canReject: false, canMarkNoShow: false });
  // А вот у брони с уже запущенной сессией запускать нечего — сервер откажет.
  expect(bookingDetailActions('seated', false, true).canStart).toBe(false);
  expect(bookingDetailActions('confirmed', false, true).canStart).toBe(false);
});

// Повторяет правило сервера (ReservationNoShow.WhyNot) и не смягчает его. Если бы неявку
// разрешили ставить заявке, на которую клуб сам не ответил, молчание стойки превратилось бы в
// прогул игрока — с ударом по его репутации в сети и удержанием предоплаты.
it('bookingDetailActions: неявка — только у начавшейся подтверждённой брони', () => {
  expect(bookingDetailActions('confirmed', true).canMarkNoShow).toBe(true);
  expect(bookingDetailActions('confirmed', false).canMarkNoShow).toBe(false);
  expect(bookingDetailActions('pending', true).canMarkNoShow).toBe(false);
  expect(bookingDetailActions('seated', true).canMarkNoShow).toBe(false);
  expect(bookingDetailActions('no_show', true).canMarkNoShow).toBe(false);
  expect(bookingDetailActions('cancelled', true).canMarkNoShow).toBe(false);
});

// Отказать можно только в заявке, которую ещё не приняли: подтверждённую бронь клуб отменяет, и
// это другой разговор с человеком, которому уже пообещали место.
it('bookingDetailActions: отказ доступен только у неотвеченной заявки', () => {
  expect(bookingDetailActions('pending').canReject).toBe(true);
  expect(bookingDetailActions('confirmed').canReject).toBe(false);
  expect(bookingDetailActions('rejected').canReject).toBe(false);
  expect(bookingDetailActions('no_show').canReject).toBe(false);
});

const seat = (id: string, zone: string, name: string): SeatSummary => ({
  id, zone, name, tone: 'ready', command: '', remaining: '', status: '', deviceName: name,
  activeSessionId: null, remainingSeconds: null
} as unknown as SeatSummary);

const HOUR = 3_600_000;
const day = Date.UTC(2026, 5, 17, 0, 0, 0); // локальная полночь в тесте трактуется как старт оси-входа

it('bookingStateLabelKey: каждое известное состояние → свой i18n-ключ, неизвестное → unknown', () => {
  expect(bookingStateLabelKey('confirmed')).toBe('op.booking.state.confirmed');
  expect(bookingStateLabelKey('pending')).toBe('op.booking.state.pending');
  expect(bookingStateLabelKey('seated')).toBe('op.booking.state.seated');
  expect(bookingStateLabelKey('cancelled')).toBe('op.booking.state.cancelled');
  expect(bookingStateLabelKey('no_show')).toBe('op.booking.state.noShow');
  expect(bookingStateLabelKey('expired')).toBe('op.booking.state.unknown');
  expect(bookingStateLabelKey('')).toBe('op.booking.state.unknown');
});

it('mapReservationsToItems: парсит поля и считает endMs из длительности', () => {
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', version: 9, state: 'pending', source: 'online', startsAtUtc: '2026-06-17T14:00:00Z',
      durationMinutes: 60, customerName: 'Марат', phoneNumber: '+992', playerAccountId: 'player-1',
      seatId: 'a1', seatName: 'PC-01', zoneName: 'Зал A', startedSessionId: 'session-1' })
  ], 'Гость');
  expect(items).toHaveLength(1);
  expect(items[0].customerName).toBe('Марат');
  expect(items[0].endMs - items[0].startMs).toBe(60 * 60_000);
  expect(items[0].tone).toBe('online');
  expect(items[0].version).toBe(9);
  expect(items[0].playerAccountId).toBe('player-1');
  expect(items[0].startedSessionId).toBe('session-1');
});

// «Не приехал» — исход терминальный, как отмена, и в полосе он такой же приглушённый. Без этого
// новое состояние падало бы в общий хвост и рисовалось как ожидающая заявка: полоса показывала бы
// администратору работу, которой нет.
it('mapReservationsToItems: неявка выглядит закрытой заявкой, а не ожидающей', () => {
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', version: 2, state: 'no_show', source: 'online', startsAtUtc: '2026-06-17T14:00:00Z',
      durationMinutes: 60, customerName: 'Марат', phoneNumber: '+992', playerAccountId: 'player-1',
      seatId: 'a1', seatName: 'PC-01', zoneName: 'Зал A', startedSessionId: null })
  ], 'Гость');
  expect(items[0].tone).toBe('cancelled');
});

it('mapReservationsToItems: читает reservationGroupId (пусто если нет)', () => {
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'g1', startsAtUtc: '2026-06-17T14:00:00Z', durationMinutes: 60, reservationGroupId: 'grp-7' }),
    aReservation({ reservationId: 's1', startsAtUtc: '2026-06-17T14:00:00Z', durationMinutes: 60 })
  ], 'Гость');
  expect(items[0].reservationGroupId).toBe('grp-7');
  expect(items[1].reservationGroupId).toBe('');
});

it('mapReservationsToItems: пустое имя → гость', () => {
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', startsAtUtc: '2026-06-17T14:00:00Z', durationMinutes: 30 })
  ], 'Гость');
  expect(items[0].customerName).toBe('Гость');
});

it('computeAxis: всегда полные сутки 00:00–24:00, независимо от броней', () => {
  const empty = computeAxis([], day, day + 12 * HOUR);
  expect(empty.startMs).toBe(day);
  expect(empty.endMs).toBe(day + 24 * HOUR);
  expect(empty.spanMs).toBe(24 * HOUR);

  // С бронями ось не меняется — те же сутки.
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', startsAtUtc: new Date(day + 14 * HOUR).toISOString(), durationMinutes: 30 })
  ], 'Гость');
  const withItems = computeAxis(items, day, day + 10 * HOUR);
  expect(withItems.startMs).toBe(day);
  expect(withItems.endMs).toBe(day + 24 * HOUR);
});

it('computeAxis: часовые засечки на все сутки, шагом в час', () => {
  const axis = computeAxis([], day, day + 12 * HOUR);
  expect(axis.ticks.length).toBeGreaterThanOrEqual(23);
  for (const tick of axis.ticks) {
    expect(tick.ms).toBeGreaterThanOrEqual(axis.startMs);
    expect(tick.ms).toBeLessThanOrEqual(axis.endMs);
  }
  for (let i = 1; i < axis.ticks.length; i += 1) {
    expect(axis.ticks[i].ms - axis.ticks[i - 1].ms).toBe(HOUR);
  }
});

it('buildSeatRows: блок ложится на свою строку, %-позиция в [0,100]', () => {
  const seats = [seat('a1', 'Зал A', 'PC-01'), seat('a2', 'Зал A', 'PC-02')];
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', state: 'confirmed', source: 'operator',
      startsAtUtc: new Date(day + 14 * HOUR).toISOString(), durationMinutes: 60, seatId: 'a1', seatName: 'PC-01', zoneName: 'Зал A' })
  ], 'Гость');
  const axis = computeAxis(items, day, day + 10 * HOUR);
  const { groups, unplaced } = buildSeatRows(seats, items, axis);
  expect(unplaced).toHaveLength(0);
  const rowA1 = groups[0].rows.find((r) => r.seat.id === 'a1')!;
  expect(rowA1.blocks).toHaveLength(1);
  expect(rowA1.blocks[0].leftPct).toBeGreaterThanOrEqual(0);
  expect(rowA1.blocks[0].leftPct + rowA1.blocks[0].widthPct).toBeLessThanOrEqual(100.0001);
});

it('buildSeatRows: бронь с неизвестным местом → unplaced', () => {
  const seats = [seat('a1', 'Зал A', 'PC-01')];
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', state: 'pending', source: 'operator',
      startsAtUtc: new Date(day + 14 * HOUR).toISOString(), durationMinutes: 60, seatId: 'ZZZ' })
  ], 'Гость');
  const axis = computeAxis(items, day, day + 10 * HOUR);
  const { unplaced } = buildSeatRows(seats, items, axis);
  expect(unplaced).toHaveLength(1);
});

it('buildSeatRows: отменённые на грид не попадают', () => {
  const seats = [seat('a1', 'Зал A', 'PC-01')];
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', state: 'cancelled', source: 'operator',
      startsAtUtc: new Date(day + 14 * HOUR).toISOString(), durationMinutes: 60, seatId: 'a1' })
  ], 'Гость');
  const axis = computeAxis(items, day, day + 10 * HOUR);
  const { groups } = buildSeatRows(seats, items, axis);
  expect(groups[0].rows[0].blocks).toHaveLength(0);
});

const sessionDto = (seatId: string, over: Partial<SessionDtoLike>): SessionDtoLike => ({
  sessionId: `s-${seatId}`, seatId, state: 'active', playerDisplayName: null, tariffName: null,
  startedAtUtc: new Date(day + 9 * HOUR).toISOString(), endsAtUtc: null, endedAtUtc: null, ...over
});

it('mapSessionDtosToItems: открытый таб (без конца) → open, endMs=null', () => {
  const sessions = mapSessionDtosToItems([
    sessionDto('a1', { playerDisplayName: 'Юсуф' })
  ]);
  expect(sessions).toHaveLength(1);
  expect(sessions[0].open).toBe(true);
  expect(sessions[0].endMs).toBeNull();
  expect(sessions[0].startMs).toBe(day + 9 * HOUR);
  expect(sessions[0].playerName).toBe('Юсуф');
});

it('mapSessionDtosToItems: завершённая (endedAtUtc) → ограниченная фактическим концом', () => {
  const ended = day + 5 * HOUR;
  const sessions = mapSessionDtosToItems([
    sessionDto('a1', { state: 'ended', startedAtUtc: new Date(day + 4 * HOUR).toISOString(), endedAtUtc: new Date(ended).toISOString() })
  ]);
  expect(sessions[0].open).toBe(false);
  expect(sessions[0].endMs).toBe(ended);
});

it('mapSessionDtosToItems: активная фикс (endsAtUtc) → ограниченная плановым дедлайном', () => {
  const deadline = day + 11 * HOUR;
  const sessions = mapSessionDtosToItems([
    sessionDto('a1', { endsAtUtc: new Date(deadline).toISOString() })
  ]);
  expect(sessions[0].open).toBe(false);
  expect(sessions[0].endMs).toBe(deadline);
});

it('mapSessionDtosToItems: битый старт → пропуск', () => {
  const sessions = mapSessionDtosToItems([
    sessionDto('a1', { startedAtUtc: 'не дата' })
  ]);
  expect(sessions).toHaveLength(0);
});

it('buildSeatRows: сессия ложится на строку своего места', () => {
  const seats = [seat('a1', 'Зал A', 'PC-01'), seat('a2', 'Зал A', 'PC-02')];
  const axis = computeAxis([], day, day + 10 * HOUR);
  const sessions = mapSessionDtosToItems([sessionDto('a1', {})]);
  const { groups } = buildSeatRows(seats, [], axis, sessions);
  const rowA1 = groups[0].rows.find((r) => r.seat.id === 'a1')!;
  const rowA2 = groups[0].rows.find((r) => r.seat.id === 'a2')!;
  expect(rowA1.sessions).toHaveLength(1);
  expect(rowA1.sessions[0].open).toBe(true);
  // открытая тянется до правого края оси
  expect(rowA1.sessions[0].leftPct + rowA1.sessions[0].widthPct).toBeCloseTo(100, 5);
  expect(rowA2.sessions).toHaveLength(0);
});

// Бронь 23:00–00:30 вчерашнего вечера занимает сегодня полчаса, а не полтора; кончившееся вчера
// сегодня не рисуется вовсе.
it('buildSeatRows: начатое вчера обрезается по оси, кончившееся вчера не рисуется', () => {
  const seats = [seat('a1', 'Зал A', 'PC-01')];
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', state: 'confirmed', source: 'operator',
      startsAtUtc: new Date(day - HOUR).toISOString(), durationMinutes: 90, seatId: 'a1' })
  ], 'Гость');
  const sessions = mapSessionDtosToItems([
    sessionDto('a1', { state: 'ended', startedAtUtc: new Date(day - 3 * HOUR).toISOString(), endedAtUtc: new Date(day - HOUR).toISOString() }),
    sessionDto('a1', { sessionId: 'night', startedAtUtc: new Date(day - 3 * HOUR).toISOString(), endsAtUtc: new Date(day + 9 * HOUR).toISOString() })
  ]);
  const { groups } = buildSeatRows(seats, items, computeAxis(items, day, day), sessions, day);
  const row = groups[0].rows[0];
  expect(row.blocks[0].leftPct).toBe(0);
  expect(row.blocks[0].widthPct).toBeCloseTo((0.5 / 24) * 100, 5);
  expect(row.sessions.map((s) => s.item.sessionId)).toEqual(['night']);
  expect(row.sessions[0].widthPct).toBeCloseTo((9 / 24) * 100, 5);
});

it('mapReservationsToItems: без комментария в комментарий не подставляется телефон', () => {
  const [item] = mapReservationsToItems([
    aReservation({ startsAtUtc: new Date(day).toISOString(), note: '', phoneNumber: '+992900000001' })
  ], 'Гость');
  expect(item.note).toBe('');
});

it('unseatedOnlineRequests: только online+pending без места', () => {
  const items = mapReservationsToItems([
    aReservation({ reservationId: 'r1', state: 'pending', source: 'online', startsAtUtc: new Date(day).toISOString(), durationMinutes: 30 }),
    aReservation({ reservationId: 'r2', state: 'pending', source: 'online', startsAtUtc: new Date(day).toISOString(), durationMinutes: 30, seatId: 'a1' }),
    aReservation({ reservationId: 'r3', state: 'confirmed', source: 'online', startsAtUtc: new Date(day).toISOString(), durationMinutes: 30 })
  ], 'Гость');
  const lane = unseatedOnlineRequests(items);
  expect(lane.map((i) => i.reservationId)).toEqual(['r1']);
});

describe('respondCountdown', () => {
  const now = Date.parse('2026-08-20T18:00:00Z');
  const pending = (respondByMs: number | null) => ({ state: 'pending', respondByMs });

  it('меньше часа — минуты и секунды', () => {
    expect(respondCountdown(pending(now + 4 * 60_000 + 12_000), now)).toEqual({ label: '04:12', overdue: false });
    expect(respondCountdown(pending(now + 9_000), now)).toEqual({ label: '00:09', overdue: false });
  });

  it('длинный срок не путается с минутами: часы отдельным разрядом', () => {
    expect(respondCountdown(pending(now + 3_600_000 + 4 * 60_000 + 12_000), now))
      .toEqual({ label: '1:04:12', overdue: false });
  });

  it('срок вышел, а заявка ещё здесь — так и говорим', () => {
    expect(respondCountdown(pending(now - 1_000), now)).toEqual({ label: '00:00', overdue: true });
    expect(respondCountdown(pending(now), now)).toEqual({ label: '00:00', overdue: true });
  });

  it('у заявки без срока и у любой не ждущей ответа брони отсчёта нет', () => {
    expect(respondCountdown(pending(null), now)).toBeNull();
    // Подтверждённая бронь: respondByUtc уже ничего не значит, отсчёт рядом с ней врал бы.
    expect(respondCountdown({ state: 'confirmed', respondByMs: now + 60_000 }, now)).toBeNull();
    expect(respondCountdown({ state: 'seated', respondByMs: now + 60_000 }, now)).toBeNull();
  });
});

describe('mapReservationsToItems · срок ответа', () => {
  it('поднимает respondByUtc из ответа сервера и переживает его отсутствие', () => {
    const [withDeadline, without] = mapReservationsToItems([
      aReservation({ reservationId: 'r1', state: 'pending', startsAtUtc: '2026-08-20T18:00:00Z', respondByUtc: '2026-08-20T17:15:00Z' }),
      aReservation({ reservationId: 'r2', state: 'confirmed', startsAtUtc: '2026-08-20T18:00:00Z' })
    ], 'Гость');

    expect(withDeadline.respondByMs).toBe(Date.parse('2026-08-20T17:15:00Z'));
    expect(without.respondByMs).toBeNull();
  });
});

// Куда переносить бронь, решает сервер на окно самой брони. Живой зал важен, только когда это
// окно уже идёт: место без связи или на обслуживании сесть не даст, а завтра его, скорее всего,
// включат.
describe('moveTargetSeats', () => {
  const nowMs = Date.parse('2026-07-14T14:00:00Z');
  const place = (id: string, tone: SeatSummary['tone'], activeSessionId: string | null = null): SeatSummary => ({
    id, zone: 'Зал A', name: id, tone, stateLabel: '', player: '', remaining: '', device: '', command: '', app: '',
    activeSessionId
  });
  const hall = [place('own', 'ready'), place('busy-now', 'active', 's1'), place('ready-now', 'ready'), place('offline', 'offline')];

  it('для брони на завтра берёт свободные на завтра места, а не свободные сейчас', () => {
    const booking = { seatId: 'own', startMs: nowMs + 28 * 3_600_000 };
    const free = new Set(['own', 'busy-now', 'offline']);
    expect(moveTargetSeats(hall, free, booking, nowMs).map((s) => s.id)).toEqual(['busy-now', 'offline']);
  });

  it('для брони, которая уже идёт, оставляет только места, за которые можно сесть сейчас', () => {
    const booking = { seatId: 'own', startMs: nowMs - 60_000 };
    const free = new Set(['own', 'busy-now', 'ready-now', 'offline']);
    expect(moveTargetSeats(hall, free, booking, nowMs).map((s) => s.id)).toEqual(['ready-now']);
  });
});

// То же правило, что у сервера: бессрочная сессия держит место только в окне, которое уже
// началось, — иначе сегодняшний гость без конца сессии закрывал бы место для брони на завтра.
describe('sessionClashesWithWindow', () => {
  const nowMs = Date.parse('2026-07-14T14:00:00Z');
  const session = (startMs: number, endMs: number | null): SessionItem => ({
    sessionId: 's', seatId: 'a', startMs, endMs, open: endMs === null, ended: false, running: true, playerName: '', tariffName: null
  });

  it('бессрочная сессия не держит место завтра', () => {
    const tomorrow = nowMs + 28 * 3_600_000;
    expect(sessionClashesWithWindow(session(nowMs - 3_600_000, null), tomorrow, tomorrow + 3_600_000, nowMs)).toBe(false);
  });

  it('бессрочная сессия держит место в окне, которое уже началось', () => {
    expect(sessionClashesWithWindow(session(nowMs - 3_600_000, null), nowMs - 60_000, nowMs + 3_600_000, nowMs)).toBe(true);
  });

  it('сессия с концом держит место до конца', () => {
    const s = session(nowMs - 3_600_000, nowMs + 3_600_000);
    expect(sessionClashesWithWindow(s, nowMs + 1_800_000, nowMs + 5_400_000, nowMs)).toBe(true);
    expect(sessionClashesWithWindow(s, nowMs + 3_600_000, nowMs + 7_200_000, nowMs)).toBe(false);
  });
});

it('buildSeatRows: пока карта зала не загружена, бронь с местом не попадает в «Без места»', () => {
  const items = [{ reservationId: 'r', seatId: 'a1', startMs: 0, endMs: 1, state: 'confirmed', tone: 'confirmed', source: 'operator' }] as never;
  expect(buildSeatRows([], items, { startMs: 0, endMs: 10, ticks: [] } as never).unplaced).toHaveLength(0);
});

// Незакрытая сессия с прошедшим концом: на карте «Время вышло», а дорожка брони была пустой.
describe('незакрытая сессия после планового конца', () => {
  const seats = [{ id: 'a1', zone: 'A', name: 'PC-01' }] as never;
  const axis = computeAxis([], day, day);
  const overdue = (over: Partial<SessionDtoLike> = {}) => mapSessionDtosToItems([
    sessionDto('a1', { startedAtUtc: new Date(day - 4 * HOUR).toISOString(), endsAtUtc: new Date(day - HOUR).toISOString(), ...over })
  ]);
  const nowMs = day + 12 * HOUR;
  const block = (over: Partial<SessionDtoLike> = {}) => buildSeatRows(seats, [], axis, overdue(over), nowMs).groups[0].rows[0].sessions[0];

  it('вчерашний конец виден от 00:00 до сейчас и весь помечен просроченным', () => {
    expect(block()).toMatchObject({ leftPct: 0, widthPct: 50, overdueFromPct: 0 });
  });

  it('конец сегодня: хвост начинается с него', () => {
    expect(block({ endsAtUtc: new Date(day + 6 * HOUR).toISOString() }).overdueFromPct).toBe(50);
  });

  it('на паузе место занято, но «время вышло» не пишем', () => {
    expect(block({ state: 'paused' })).toMatchObject({ widthPct: 50, overdueFromPct: null });
  });

  it('закрытая сессия кончается там, где кончилась', () => {
    expect(block({ state: 'ended', endedAtUtc: new Date(day - HOUR).toISOString() })).toBeUndefined();
  });

  it('бронь на сейчас на таком месте пересекается', () => {
    expect(sessionClashesWithWindow(overdue()[0], nowMs - 60_000, nowMs + HOUR, nowMs)).toBe(true);
  });
});
