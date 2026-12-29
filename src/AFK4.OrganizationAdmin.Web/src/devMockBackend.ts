// DEV-ONLY mock backend for the browser UI preview. Lets the operator console render with
// representative data WITHOUT a real platform API, so the UI/UX (including the light/dark theme)
// can be reviewed in a plain `bun run dev` browser run. Imported only from devHostBridge, which is
// itself gated on import.meta.env.DEV — so this never ships in the production MSI bundle.
//
// Fixtures mirror the shapes the test suite already exercises. Unmapped endpoints fall back to an
// empty list, so secondary screens render their (themed) empty/error states rather than crashing.
import { permissionNames } from './operatorPermissions';
import { priceForMinutes } from '@afk4/money';
import { previewDeviceCommandResultEventName } from './operatorRealtime';
import { resolveInGameAccess } from './management/destinations/games/gamesModel';
import {
  AfterSessionActionNames,
  BillingErrorCodeNames,
  BillingModeNames,
  ClubPlanErrorCodeNames,
  DeviceCommandErrorCodeNames,
  DeviceCommandTypeNames,
  GameLibraryErrorCodeNames,
  InGameAccessNames,
  LauncherSignInNames,
  PaymentMethodNames,
  PlayerSettingNames,
  ProtectionProfileErrorCodeNames,
  ReservationErrorCodeNames,
  ReservationStateNames,
  SeatStateNames,
  SessionErrorCodeNames,
  SessionStateNames,
  StaffAuthErrorCodeNames,
  type BranchGameDto,
  type BranchReviewDto,
  type CatalogGameDto,
  type ReviewHideReasonName
} from '@afk4/contracts';

// Значения словаря, но строкой, а не литералом: превью меняет состояние мест, и тип по фикстуре
// («это место всегда Free») запретил бы сам переход.
const seatStates: Record<keyof typeof SeatStateNames, string> = SeatStateNames;

const ORG = '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
const BRANCH = 'acfc0212-967f-4d84-94be-9003387b09c2';
const FAR_FUTURE = '2099-01-01T00:00:00Z';

// `?nobranch` в адресе превью — вход сотрудника без единого назначения в филиал, чтобы глазами
// посмотреть экран «Нет активного филиала». «Проверить снова» тоже вернёт такую сессию.
const PREVIEW_WITHOUT_BRANCH = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobranch');
// `?overPlan` в адресе превью: клуб после неоплаты на бесплатном тарифе, двенадцать ПК при пределе
// десять — два «вне тарифа» на карте и выбор ПК в «Сеть → Подписка».
const PREVIEW_OVER_PLAN = typeof location !== 'undefined' && new URLSearchParams(location.search).has('overPlan');

export function createMockSession({ withoutBranch = false }: { withoutBranch?: boolean } = {}): Record<string, unknown> {
  if (withoutBranch) {
    // Сервер строит и филиалы, и права из назначений ролей (OpaqueStaffTokenService): нет
    // назначений — пусто и то, и другое.
    const { activeBranchId: _, ...session } = createMockSession();
    return { ...session, branchIds: [], roleNames: [], permissions: [] };
  }
  return {
    staffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    organizationId: ORG,
    displayName: 'Администратор смены',
    accessToken: 'preview-access-token',
    accessTokenExpiresAtUtc: FAR_FUTURE,
    refreshToken: 'preview-refresh-token',
    refreshTokenExpiresAtUtc: FAR_FUTURE,
    branchIds: [BRANCH],
    activeBranchId: BRANCH,
    // Все права — значит владелец: с ролью «оператор» полоса внизу писала «Оператор» человеку,
    // который управляет подпиской.
    roleNames: ['organization_owner'],
    permissions: Object.values(permissionNames)
  };
}

// Деньги учебного клуба — один набор на все экраны: Касса, «Сегодня», отчёты и чеки считаются из него,
// а продажа, посадка, пополнение и движение по ящику его пополняют. Раньше у каждого экрана были свои
// числа: проданная кола не попадала в кассу, и посетитель демо решал, что программа считает неверно.
const REPORT_STAFF = '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134';
const OPENING_CASH = 100000;
const SHIFT_OPEN_MINUTES_AGO = 240;

type CashOperation = { operationId: string; operationType: string; cashImpact: ReturnType<typeof money>; reason: string; createdAtUtc: string; createdByDisplayName: string };
type ShiftMoney = { time: number; goods: number; goodsCash: number; noShow: number; cash: number; nonCash: number; walletTopUps: number; operations: CashOperation[] };
type Tender = { paymentMethod: string; amount: { minorUnits: number } };

let previewShiftMoney: ShiftMoney | null = null;
function shiftMoney(): ShiftMoney {
  previewShiftMoney ??= {
    // Товары — сумма оплаченных чеков из posSales(), остальное наиграно временем.
    time: 82000, goods: 41000, goodsCash: 41000, noShow: 4000, cash: 90000, nonCash: 33000, walletTopUps: 15000,
    operations: [
      // Смену открыл один человек, инкассацию сделал другой — иначе колонка «Оператор» в превью
      // выглядит рабочей и на одинаковых именах, даже если она снова начнёт врать.
      cashOperation('co-04', 'cash_out', -80000, 'Инкассация в сейф', 30, 'Мадина К.'),
      cashOperation('co-03', 'cash_in', 50000, 'Доложен разменный фонд', 120, 'Зарина Н.'),
      cashOperation('co-02', 'refund', -12000, 'Возврат за отменённый заказ', 180, 'Мадина К.'),
      cashOperation('co-01', 'opening', OPENING_CASH, 'Открытие смены · разменный фонд', SHIFT_OPEN_MINUTES_AGO, 'Зарина Н.')
    ]
  };
  return previewShiftMoney;
}

function cashOperation(operationId: string, operationType: string, impactMinor: number, reason: string, minutesBack: number, createdByDisplayName: string): CashOperation {
  return { operationId, operationType, cashImpact: money(impactMinor), reason, createdAtUtc: minutesAgoUtc(minutesBack), createdByDisplayName };
}

/** Деньги, которые взяли у стойки: наличные ложатся в ящик, перевод — мимо него, баланс гостя уже учтён при пополнении. */
function takePayments(payments: Tender[], sign = 1): void {
  const state = shiftMoney();
  for (const part of payments) {
    if (part.paymentMethod === PaymentMethodNames.Cash) state.cash += sign * part.amount.minorUnits;
    else if (part.paymentMethod === PaymentMethodNames.CardManual) state.nonCash += sign * part.amount.minorUnits;
  }
}

const takeCash = (minorUnits: number) => takePayments([{ paymentMethod: PaymentMethodNames.Cash, amount: { minorUnits } }]);
const earnedTotal = () => { const state = shiftMoney(); return state.time + state.goods + state.noShow; };
const operationsTotal = () => shiftMoney().operations.reduce((sum, row) => sum + row.cashImpact.minorUnits, 0);
/** Сколько должно лежать в ящике. */
const expectedCash = () => operationsTotal() + shiftMoney().cash;

/** Местная дата «N дней назад» — та же, что подставляет в запрос отчётов сама Панель. */
function localDay(daysAgo: number): string {
  const date = new Date(Date.now() - daysAgo * 24 * 3600 * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Три прошлые смены с разными расхождениями (недостача / в ноль / излишек): их показывают и история
// Кассы, и отчёты. Ещё три дня до них — только выручка для графика за неделю.
const PAST_SHIFTS = [
  { shiftId: 'sh-prev-1', daysAgo: 1, total: 234000, difference: -5000 },
  { shiftId: 'sh-prev-2', daysAgo: 2, total: 198000, difference: 0 },
  { shiftId: 'sh-prev-3', daysAgo: 3, total: 275000, difference: 12000 }
];
const EARLIER_DAYS = [{ daysAgo: 4, total: 256000 }, { daysAgo: 5, total: 214500 }, { daysAgo: 6, total: 182000 }];

function pastShift(past: (typeof PAST_SHIFTS)[number]) {
  const day = localDay(past.daysAgo);
  const time = Math.round(past.total * 0.66);
  const cashSales = Math.round(past.total * 0.7);
  const expected = OPENING_CASH + cashSales;
  return {
    shiftId: past.shiftId, organizationId: ORG, branchId: BRANCH,
    openedByStaffUserId: REPORT_STAFF, closedByStaffUserId: REPORT_STAFF, state: 'closed',
    earned: { time: money(time), goods: money(past.total - time), noShow: money(0), tournaments: money(0), total: money(past.total) },
    inflow: { cash: money(cashSales), nonCash: money(Math.round(past.total * 0.2)), walletTopUps: money(Math.round(past.total * 0.1)), directTotal: money(past.total) },
    cash: { starting: money(OPENING_CASH), expected: money(expected), counted: money(expected + past.difference), difference: money(past.difference), cashSales: money(cashSales), topUps: money(0), debtPayments: money(0), cashIn: money(0), cashOut: money(0) },
    openedAtUtc: `${day}T08:00:00Z`, closedAtUtc: `${day}T22:00:00Z`
  };
}

/** Выручка по дням, от старых к сегодняшнему. */
function revenueDays() {
  const state = shiftMoney();
  const past = [...EARLIER_DAYS, ...PAST_SHIFTS].sort((a, b) => b.daysAgo - a.daysAgo).map(({ daysAgo, total }) => {
    const gameplay = Math.round(total * 0.66);
    return { date: localDay(daysAgo), gameplay, pos: total - gameplay, total };
  });
  // Неявка — в игре, а не в баре: иначе источники не складываются в итог.
  return [...past, { date: localDay(0), gameplay: state.time + state.noShow, pos: state.goods, total: earnedTotal() }];
}

/** Период из запроса; без него — последняя неделя. */
function reportRange(search: URLSearchParams) {
  const fromDate = search.get('fromDate') ?? localDay(6);
  const toDate = search.get('toDate') ?? localDay(0);
  const days = revenueDays().filter((day) => day.date >= fromDate && day.date <= toDate);
  return {
    days,
    total: days.reduce((sum, day) => sum + day.total, 0),
    gameplay: days.reduce((sum, day) => sum + day.gameplay, 0),
    pos: days.reduce((sum, day) => sum + day.pos, 0),
    period: { fromDate, toDate, timeZone: 'Asia/Dushanbe', fromUtc: `${fromDate}T00:00:00Z`, toUtc: `${toDate}T23:59:59Z` }
  };
}

function reportSummary(search: URLSearchParams) {
  const range = reportRange(search);
  const lastShift = pastShift(PAST_SHIFTS[0]);
  const lastShiftDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(lastShift.openedAtUtc));
  return {
    period: range.period,
    attentionTotalCount: 1,
    attentionItems: [{ kind: 'shift_discrepancy', title: 'Расхождение в кассе', detail: `Смена ${lastShiftDay}`, targetId: lastShift.shiftId, amount: lastShift.cash.difference }],
    figures: { netRevenue: money(range.total), gameplayRevenue: money(range.gameplay), posNetSales: money(range.pos), gameplaySeconds: 412 * 3600, tournamentRevenue: money(0) },
    trend: range.days.map((day) => ({ date: day.date, netRevenue: money(day.total) })),
    activeShift: { shiftId: 'sh1', openedByStaffUserId: REPORT_STAFF, openedAtUtc: minutesAgoUtc(SHIFT_OPEN_MINUTES_AGO), expectedCash: money(expectedCash()), isProvisional: true }
  };
}
function reportRevenue(search: URLSearchParams) {
  const range = reportRange(search);
  const total = range.total;
  const refunds = 6000;
  const previous = Math.round(total * 0.93);
  return {
    period: range.period,
    grossRevenue: money(total + refunds), refunds: money(refunds), netRevenue: money(total),
    gameplayRevenue: money(range.gameplay), gameplaySeconds: 412 * 3600, posNetSales: money(range.pos), tournamentRevenue: money(0),
    comparison: { previousNetRevenue: money(previous), differenceMinorUnits: total - previous, changePercent: previous === 0 ? 0 : Math.round(((total - previous) / previous) * 1000) / 10 },
    sources: [{ source: 'gameplay', revenue: money(range.gameplay) }, { source: 'pos', revenue: money(range.pos) }],
    paymentMethods: [
      { key: 'cash', label: 'Наличные', revenue: money(Math.round(total * 0.46)) },
      { key: 'wallet', label: 'Баланс гостя', revenue: money(Math.round(total * 0.39)) },
      { key: 'card', label: 'Карта', revenue: money(total - Math.round(total * 0.46) - Math.round(total * 0.39)) }
    ],
    operators: [
      { key: REPORT_STAFF, label: 'Шерзод', revenue: money(Math.round(total * 0.57)) },
      { key: 'staff-2', label: 'Фаридун', revenue: money(total - Math.round(total * 0.57)) }
    ]
  };
}
function reportShiftsCash(search: URLSearchParams) {
  const range = reportRange(search);
  const state = shiftMoney();
  const inRange = (utc: string) => utc.slice(0, 10) >= range.period.fromDate && utc.slice(0, 10) <= range.period.toDate;
  const openShift = {
    shiftId: 'sh1', organizationId: ORG, branchId: BRANCH, openedByStaffUserId: REPORT_STAFF, closedByStaffUserId: null,
    state: 'open', startingCash: money(OPENING_CASH), cashMovementsTotal: money(operationsTotal() - OPENING_CASH),
    posCashPaymentsTotal: money(state.goodsCash), posRefundsTotal: money(0), billingCashImpactTotal: money(state.cash - state.goodsCash),
    expectedCash: money(expectedCash()), countedCash: null, difference: null,
    openedAtUtc: minutesAgoUtc(SHIFT_OPEN_MINUTES_AGO), closedAtUtc: null
  };
  const pastRows = PAST_SHIFTS.map(pastShift).filter((shift) => inRange(shift.openedAtUtc)).map((shift) => ({
    shiftId: shift.shiftId, organizationId: ORG, branchId: BRANCH, openedByStaffUserId: REPORT_STAFF, closedByStaffUserId: REPORT_STAFF,
    state: 'closed', startingCash: shift.cash.starting, cashMovementsTotal: money(0), posCashPaymentsTotal: shift.earned.goods,
    posRefundsTotal: money(0), billingCashImpactTotal: money(shift.inflow.cash.minorUnits - shift.earned.goods.minorUnits),
    expectedCash: shift.cash.expected, countedCash: shift.cash.counted, difference: shift.cash.difference,
    openedAtUtc: shift.openedAtUtc, closedAtUtc: shift.closedAtUtc
  }));
  const open = range.period.toDate >= localDay(0);
  const operations = open ? state.operations.filter((row) => row.operationType !== 'opening') : [];
  const movements = cashTotals(operations);
  return {
    period: range.period,
    shifts: open ? [openShift, ...pastRows] : pastRows,
    cashOperations: operations.map((row) => ({ ...row, organizationId: ORG, branchId: BRANCH, shiftId: 'sh1', createdByStaffUserId: REPORT_STAFF, sourceType: 'cash_movement' })),
    cashInTotal: money(movements.cashIn), cashOutTotal: money(movements.cashOut), netCashTotal: money(movements.cashIn - movements.cashOut)
  };
}

function cashTotals(rows: CashOperation[]) {
  const sum = (sign: number) => rows.reduce((total, row) => total + Math.max(0, sign * row.cashImpact.minorUnits), 0);
  return { cashIn: sum(1), cashOut: sum(-1) };
}

function reportGameplayTime() {
  const row = (id: string, seatId: string, hours: number, revenue: number, kind: string, startedHoursAgo: number, packageHours = 0) => ({
    sessionId: id, organizationId: ORG, branchId: BRANCH, seatId, deviceId: `d-${seatId}`, createdByStaffUserId: REPORT_STAFF,
    playerKind: kind, playerAccountId: kind === 'guest' ? null : 'pl-2', state: 'Ended',
    durationSeconds: hours * 3600, packageSeconds: packageHours * 3600, bonusSeconds: 0, gameplayRevenue: money(revenue),
    startedAtUtc: minutesAgoUtc(startedHoursAgo * 60), endedAtUtc: minutesAgoUtc((startedHoursAgo - hours) * 60), endsAtUtc: null
  });
  const rows = [
    row('gs-1', 'a1', 3, 30000, 'account', 5),
    row('gs-2', 'a3', 2, 20000, 'guest', 9),
    row('gs-3', 'b1', 5, 0, 'account', 26, 5),
    row('gs-4', 'a2', 1, 10000, 'guest', 30)
  ];
  return {
    rows, limit: 200,
    totalDurationSeconds: rows.reduce((sum, item) => sum + item.durationSeconds, 0),
    totalPackageSeconds: rows.reduce((sum, item) => sum + item.packageSeconds, 0),
    totalBonusSeconds: 0,
    gameplayRevenueTotal: money(rows.reduce((sum, item) => sum + item.gameplayRevenue.minorUnits, 0))
  };
}

function reportOperatorActions() {
  const SECOND_STAFF = '9c2f6e1a-4b7d-4e3a-8f21-5d6c7b8a9e01';
  const row = (actorStaffUserId: string | null, actorDisplayName: string, action: string, outcome: string, count: number, lastMinutesAgo: number) => ({
    actorStaffUserId, actorDisplayName, action, outcome, count,
    firstAtUtc: minutesAgoUtc(lastMinutesAgo + 8 * 60), lastAtUtc: minutesAgoUtc(lastMinutesAgo)
  });
  const rows = [
    row(REPORT_STAFF, 'Шерзод', 'sessions.start', 'Succeeded', 24, 12),
    row(REPORT_STAFF, 'Шерзод', 'sessions.extend', 'Succeeded', 11, 30),
    row(REPORT_STAFF, 'Шерзод', 'pos.sales.create', 'Succeeded', 38, 5),
    row(SECOND_STAFF, 'Нилуфар', 'sessions.end', 'Succeeded', 9, 45),
    row(SECOND_STAFF, 'Нилуфар', 'pos.sales.refund', 'Succeeded', 2, 140),
    row(SECOND_STAFF, 'Нилуфар', 'pos.sales.void', 'Denied', 1, 200)
  ];
  return { rows, limit: 500, totalActionCount: rows.reduce((sum, item) => sum + item.count, 0) };
}

/** День рождения сегодня — чтобы в демо было видно «Сегодня день рождения». */
function birthdayToday(year: number): string {
  const today = new Date();
  return `${year}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function jsonError(status: number, code: string, error: string, currentVersion: number | null = null): Response {
  return new Response(JSON.stringify({ error, code, currentVersion }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function noContent(): Response {
  return new Response(null, { status: 204 });
}

const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });

// Идентификаторы ПК — GUID, как на сервере: вкладка «Устройства» сверяет их перед переименованием и
// удалением, а «d1» принимала за мусор.
function deviceGuid(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

function floorMap() {
  return {
    branchId: BRANCH,
    branchName: 'AFK4 Dushanbe',
    seats: [
      // Зал A — рабочий зал: смесь живых сессий, свободных и одного «ПК офлайн» (сессия идёт, связь потеряна).
      { seatId: 'a1', seatName: 'PC-01', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 10, state: seatStates.Active, deviceId: deviceGuid(1), deviceName: 'PC-01', isDeviceOnline: true, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: 's1', remainingSeconds: 2580, playerDisplayName: 'Амир К.', tariffName: 'Стандарт', sessionStartedAtUtc: minutesAgoUtc(75) },
      { seatId: 'a2', seatName: 'PC-02', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 20, state: seatStates.Free, deviceId: deviceGuid(2), deviceName: 'PC-02', isDeviceOnline: true, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null },
      { seatId: 'a3', seatName: 'PC-03', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 30, state: seatStates.Active, deviceId: deviceGuid(3), deviceName: 'PC-03', isDeviceOnline: true, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: 's3', remainingSeconds: null, accruedCostMinorUnits: 5400, currencyCode: 'TJS', playerDisplayName: 'Юсуф А.', tariffName: 'Почасовой', sessionStartedAtUtc: minutesAgoUtc(110) },
      { seatId: 'a4', seatName: 'PC-04', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 40, state: seatStates.Active, deviceId: deviceGuid(4), deviceName: 'PC-04', isDeviceOnline: false, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T09:50:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: 's4', remainingSeconds: 1200 },
      { seatId: 'a5', seatName: 'PC-05', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 50, state: seatStates.Locked, deviceId: deviceGuid(7), deviceName: 'PC-05', isDeviceOnline: true, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null },
      { seatId: 'a6', seatName: 'PC-06', zoneId: 'z-a', zoneName: 'Зал A', sortOrder: 60, state: seatStates.Free, deviceId: deviceGuid(8), deviceName: 'PC-06', isKioskAbsent: true, isDeviceOnline: true, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null },
      // VIP — поменьше, с одним местом на обслуживании.
      { seatId: 'b1', seatName: 'VIP-01', zoneId: 'z-vip', zoneName: 'VIP', sortOrder: 10, state: seatStates.Active, deviceId: deviceGuid(5), deviceName: 'VIP-01', isDeviceOnline: true, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: 's5', remainingSeconds: 5400, playerDisplayName: 'Мадина С.', tariffName: 'VIP час', sessionStartedAtUtc: minutesAgoUtc(50) },
      { seatId: 'b2', seatName: 'VIP-02', zoneId: 'z-vip', zoneName: 'VIP', sortOrder: 20, state: seatStates.Maintenance, deviceId: deviceGuid(6), deviceName: 'VIP-02', isDeviceOnline: false, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T08:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null, maintenanceSinceUtc: minutesAgoUtc(90) },
      { seatId: 'b3', seatName: 'VIP-03', zoneId: 'z-vip', zoneName: 'VIP', sortOrder: 30, state: seatStates.Free, deviceId: deviceGuid(9), deviceName: 'VIP-03', isDeviceOnline: true, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null },
      // Зал B — две проблемы (ошибка команды + нет связи) и одна сессия.
      { seatId: 'c1', seatName: 'PC-07', zoneId: 'z-b', zoneName: 'Зал B', sortOrder: 10, state: seatStates.Free, deviceId: deviceGuid(10), deviceName: 'PC-07', isDeviceOnline: true, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null, lastFailedCommandType: 'reboot' },
      { seatId: 'c2', seatName: 'PC-08', zoneId: 'z-b', zoneName: 'Зал B', sortOrder: 20, state: seatStates.Offline, deviceId: deviceGuid(11), deviceName: 'PC-08', isDeviceOnline: false, isDeviceLocked: true, lastHeartbeatAtUtc: '2026-05-21T07:30:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: null, remainingSeconds: null },
      { seatId: 'c3', seatName: 'PC-09', zoneId: 'z-b', zoneName: 'Зал B', sortOrder: 30, state: seatStates.Active, deviceId: deviceGuid(12), deviceName: 'PC-09', isDeviceOnline: true, isDeviceLocked: false, lastHeartbeatAtUtc: '2026-05-21T10:00:00Z', agentVersion: '0.4', shellVersion: '0.4', activeSessionId: 's9', remainingSeconds: 900, assistanceRequestedAtUtc: minutesAgoUtc(3) }
    ]
  };
}

// Browser preview is intentionally stateful for the small set of actions that
// reviewers exercise locally. It is reset by a full page reload because the
// module is re-evaluated; production data never reaches this store.
let previewFloorMap: ReturnType<typeof floorMap> | null = null;
let previewSessionSequence = 1;

// Что сервер отвечает, когда действие просят над сессией, которой на карте уже нет.
const endedSessionCodes = {
  end: SessionErrorCodeNames.NotEndable,
  extend: SessionErrorCodeNames.NotExtendable,
  transfer: SessionErrorCodeNames.NotTransferable,
  checkout: SessionErrorCodeNames.NotCheckoutable,
  pause: SessionErrorCodeNames.NotPausable,
  resume: SessionErrorCodeNames.NotResumable
};
let previewReservations: ReturnType<typeof reservations> | null = null;
const previewReservationStarts = new Map<string, { identity: string; response: unknown }>();

function currentPreviewFloorMap(): ReturnType<typeof floorMap> {
  if (previewFloorMap === null) {
    previewFloorMap = structuredClone(floorMap());
  }
  return previewFloorMap;
}

function currentPreviewReservations(): ReturnType<typeof reservations> {
  if (previewReservations === null) {
    previewReservations = structuredClone(reservations());
  }
  return previewReservations;
}

function previewLayoutZones() {
  const zones = new Map<string, { zoneId: string; name: string; sortOrder: number; seats: Array<Record<string, unknown>> }>();
  for (const seat of currentPreviewFloorMap().seats) {
    const zone = zones.get(seat.zoneId) ?? {
      zoneId: seat.zoneId,
      name: seat.zoneName,
      sortOrder: zones.size + 1,
      seats: []
    };
    zone.seats.push({ seatId: seat.seatId, name: seat.seatName, sortOrder: seat.sortOrder });
    zones.set(seat.zoneId, zone);
  }
  return [...zones.values()];
}

// Сотрудники филиала в форме StaffUserDto. Раньше здесь лежали `login` и `roles` вместо `userName`
// и `roleNames`, и экран «Сотрудники» в превью показывал заглушки вместо имён и ролей.
const previewStaffRows: Array<Record<string, unknown>> = [
  { staffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', organizationId: ORG, userName: 'operator-preview', displayName: 'Администратор смены', isActive: true, roleNames: ['organization_owner', 'branch_manager'], createdAtUtc: '2026-05-01T08:00:00Z' },
  { staffUserId: '7a4d2c1e-0b3f-4e6a-9c8d-2f1e0a9b8c71', organizationId: ORG, userName: 'marina', displayName: 'Марина Сидорова', isActive: true, roleNames: ['operator'], createdAtUtc: '2026-06-02T08:00:00Z' }
];
// Сотрудники сети вне этого филиала — для «Из сети»: один работает в другом филиале, у второго
// назначений не осталось.
const previewStaffCandidates: Array<Record<string, unknown>> = [
  { staffUserId: '9c1b3e5d-7f2a-4b6c-8d0e-1a2b3c4d5e61', userName: 'dilnoza', displayName: 'Дильноза Каримова', isActive: true, branchNames: ['AFK4 Худжанд'] },
  { staffUserId: '9c1b3e5d-7f2a-4b6c-8d0e-1a2b3c4d5e62', userName: 'rustam', displayName: 'Рустам Назаров', isActive: true, branchNames: [] }
];
function previewStaff() {
  return previewStaffRows;
}

function dashboardSummary() {
  return {
    organizationId: ORG, branchId: BRANCH,
    fromUtc: '2026-05-21T00:00:00Z', toUtc: '2026-05-21T23:59:59Z', generatedAtUtc: '2026-05-21T12:00:00Z',
    shift: { shiftId: 'sh1', state: 'open', openedAtUtc: minutesAgoUtc(SHIFT_OPEN_MINUTES_AGO), openedByStaffUserId: REPORT_STAFF, expectedCash: money(expectedCash()) },
    revenue: { posNetSales: money(shiftMoney().goods), gameplayRevenue: money(shiftMoney().time + shiftMoney().noShow), totalRevenue: money(earnedTotal()), tournamentRevenue: money(0), posCheckCount: sales().filter((sale) => sale.state === 'paid').length, newPlayerCount: 4 },
    utilization: { totalSeats: 6, activeSessions: 3, endingSessions: 1, onlineDevices: 4, offlineDevices: 2, sessionStarts: 12, utilizationPercent: 50 },
    alertPressure: { pendingCommands: 1, failedCommands: 1, offlineDevices: 2, endingSessions: 1, totalAlerts: 5 },
    reservations: { activeReservations: 2, availableSlots: 3, source: 'floor-map-availability' },
    focusQueue: [
      { tone: 'blocking', target: 'PC-04', title: 'lock Failed', detail: 'Agent did not confirm lock.', seatId: 'a4', deviceId: deviceGuid(4), createdAtUtc: '2026-05-21T10:00:00Z', sourceType: 'device-command' },
      { tone: 'warning', target: 'PC-03', title: 'Сессия заканчивается', detail: 'Осталось 4 минуты.', seatId: 'a3', deviceId: deviceGuid(3), createdAtUtc: '2026-05-21T10:05:00Z', sourceType: 'session' }
    ],
    recentPayments: [
      { paymentId: 'p1', posSaleId: 'ps1', shiftId: 'sh1', createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', paymentKind: 'payment', paymentMethod: 'cash', amount: money(1200), createdAtUtc: '2026-05-21T09:01:00Z' }
    ]
  };
}

function currentShift() {
  return {
    shiftId: 'sh1', organizationId: ORG, branchId: BRANCH,
    openedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', closedByStaffUserId: null, state: 'open',
    startingCash: money(OPENING_CASH), countedCash: null, expectedCash: money(expectedCash()), difference: money(0),
    openingNote: 'Дневная смена', closingNote: '', openedAtUtc: minutesAgoUtc(SHIFT_OPEN_MINUTES_AGO), closedAtUtc: null
  };
}

/** Из чего сложилось ожидаемое в ящике: строки обязаны сходиться с ним, как на сервере. */
function drawerParts() {
  const moved = (type: string) => Math.abs(shiftMoney().operations.filter((row) => row.operationType === type).reduce((sum, row) => sum + row.cashImpact.minorUnits, 0));
  const [cashIn, cashOut] = [moved('cash_in'), moved('cash_out')];
  return {
    cashSales: money(expectedCash() - OPENING_CASH - cashIn + cashOut), topUps: money(0), debtPayments: money(0),
    cashIn: money(cashIn), cashOut: money(cashOut)
  };
}

function currentShiftRevenue() {
  const state = shiftMoney();
  return {
    shiftId: 'sh1', organizationId: ORG, branchId: BRANCH,
    openedByStaffUserId: REPORT_STAFF, closedByStaffUserId: null, state: 'open',
    earned: { time: money(state.time), goods: money(state.goods), noShow: money(state.noShow), tournaments: money(0), total: money(earnedTotal()) },
    inflow: { cash: money(state.cash), nonCash: money(state.nonCash), walletTopUps: money(state.walletTopUps), directTotal: money(state.cash + state.nonCash) },
    cash: { starting: money(OPENING_CASH), expected: money(expectedCash()), counted: null, difference: null, ...drawerParts() },
    openedAtUtc: minutesAgoUtc(SHIFT_OPEN_MINUTES_AGO), closedAtUtc: null
  };
}

// История закрытых смен для вкладки «Смена».
function shiftHistory() {
  return { shifts: PAST_SHIFTS.map(pastShift), limit: 20 };
}

// Приходно-расходные операции кассового ящика (НЕ продажи): открытие · внесение · изъятие · возврат.
// Лента в «Смене» (последние 6) и «Журнале кассы» (полный список + поиск + сводка).
function cashOperationReport() {
  const rows = shiftMoney().operations;
  const totals = cashTotals(rows);
  return { cashInTotal: money(totals.cashIn), cashOutTotal: money(totals.cashOut), netCashTotal: money(totals.cashIn - totals.cashOut), rows };
}

// Продажи и детали чеков используют один набор: превью не показывает ложную нулевую деталь
// после выбора строки из отчёта.
type SaleLine = { productId: string; productName: string; quantity: number; unitPrice: ReturnType<typeof money>; lineTotal: ReturnType<typeof money> };
type PreviewSale = ReturnType<typeof saleRecord>;

function saleRecord(posSaleId: string, state: string, lines: SaleLine[], payments: Tender[], minutesBack: number, playerAccountId: string | null = null) {
  const createdAtUtc = minutesAgoUtc(minutesBack);
  const totalMinor = lines.reduce((sum, line) => sum + line.lineTotal.minorUnits, 0);
  const number = Number(posSaleId.slice(3));
  return {
    posSaleId, state, playerAccountId, total: money(totalMinor), lineCount: lines.length,
    itemQuantity: lines.reduce((sum, line) => sum + line.quantity, 0), createdAtUtc, lines, payments,
    latestReceipt: { receiptId: `rc-${posSaleId.slice(3)}`, receiptNumber: String(1042 + number), receiptType: state === 'refunded' ? 'refund' : 'sale', total: money(totalMinor), createdAtUtc }
  };
}

function posSales() {
  const sale = (posSaleId: string, state: string, totalMinor: number, lineCount: number, itemQuantity: number, minutesBack: number) => {
    const lines = Array.from({ length: lineCount }, (_, index) => {
      const quantity = index === 0 ? Math.max(1, itemQuantity - lineCount + 1) : 1;
      const lineTotalMinor = index === lineCount - 1
        ? totalMinor - Math.floor(totalMinor / lineCount) * index
        : Math.floor(totalMinor / lineCount);
      return {
        productId: index === 0 ? 'prod-cola' : `prod-${posSaleId}-${index}`,
        productName: index === 0 ? 'Cola 0.5' : `Товар ${index + 1}`,
        quantity,
        unitPrice: money(Math.round(lineTotalMinor / quantity)),
        lineTotal: money(lineTotalMinor)
      };
    });
    return saleRecord(posSaleId, state, lines, [{ paymentMethod: PaymentMethodNames.Cash, amount: money(totalMinor) }], minutesBack);
  };
  return [
    sale('ps-06', 'paid', 1200, 1, 1, 10),
    sale('ps-05', 'paid', 5600, 2, 3, 40),
    sale('ps-04', 'paid', 2500, 1, 1, 60),
    sale('ps-03', 'paid', 12000, 3, 4, 90),
    sale('ps-02', 'paid', 19700, 3, 5, 120),
    sale('ps-01', 'refunded', 3000, 1, 1, 150)
  ];
}

let previewSales: PreviewSale[] | null = null;
function sales(): PreviewSale[] {
  previewSales ??= posSales();
  return previewSales;
}
let nextPosSaleSeq = 7;
// Чек набран, но ещё не оплачен.
type SaleDraft = { lines: Array<{ productId: string; quantity: number }>; playerAccountId: string | null };
const previewSaleDrafts = new Map<string, SaleDraft>();
const soldQuantities = new Map<string, number>();

function saleLines(draft: Array<{ productId: string; quantity: number }>): SaleLine[] {
  const catalog = posCatalog();
  return draft.flatMap(({ productId, quantity }) => {
    const product = catalog.find((item) => item.productId === productId);
    return product ? [{ productId, productName: product.name, quantity, unitPrice: product.price, lineTotal: money(product.price.minorUnits * quantity) }] : [];
  });
}

/** Части оплаты чека: наличные отчёт смены считает отдельно, баланс гостя списывается и возвращается. */
function applySalePayments(sale: PreviewSale, sign: 1 | -1): void {
  takePayments(sale.payments, sign);
  for (const part of sale.payments) {
    if (part.paymentMethod === PaymentMethodNames.Cash) shiftMoney().goodsCash += sign * part.amount.minorUnits;
    else if (part.paymentMethod === PaymentMethodNames.Wallet && sale.playerAccountId) {
      postLedger(sale.playerAccountId, sign > 0 ? 'wallet_payment' : 'refund', 'wallet', -sign * part.amount.minorUnits,
        sign > 0 ? 'Оплата в баре' : 'Возврат по чеку', 'Касса');
    }
  }
}

/** Оплаченный чек: выручка, ящик, баланс гостя, остаток и список чеков меняются вместе. */
function recordSale(posSaleId: string, lines: SaleLine[], payments: Tender[], playerAccountId: string | null = null): PreviewSale {
  const record = saleRecord(posSaleId, 'paid', lines, payments, 0, playerAccountId);
  sales().unshift(record);
  shiftMoney().goods += record.total.minorUnits;
  applySalePayments(record, 1);
  for (const line of lines) soldQuantities.set(line.productId, (soldQuantities.get(line.productId) ?? 0) + line.quantity);
  return record;
}

/**
 * Время или пакет за счёт клиента, как на сервере: с баланса (не хватает: отказ) или в долг. Выручка
 * растёт сразу, ящик не двигается.
 */
function chargeClient(playerAccountId: string, amountMinor: number, entryType: string, onDebt: boolean, description: string): Response | null {
  const player = players().find((item) => item.playerAccountId === playerAccountId);
  if (player === undefined) return null;
  if (!onDebt && player.walletBalanceMinorUnits < amountMinor) {
    return jsonError(409, BillingErrorCodeNames.InsufficientFunds, 'Insufficient wallet balance.');
  }
  postLedger(playerAccountId, entryType, onDebt ? 'debt' : 'wallet', onDebt ? amountMinor : -amountMinor, description, 'Касса');
  shiftMoney().time += amountMinor;
  return null;
}

/** Старт или продление с баланса и в долг; прочие способы оплаты сюда не относятся. */
function chargeSession(request: Record<string, unknown>, minutes: number, extension = false): Response | null {
  const mode = request.billingMode;
  if (mode !== BillingModeNames.PrepaidWallet && mode !== BillingModeNames.PostpaidDebt) return null;
  const price = previewTariffPrice(request.tariffVersionId, minutes, extension);
  if (price === null || typeof request.playerAccountId !== 'string') return null;
  const onDebt = mode === BillingModeNames.PostpaidDebt;
  return chargeClient(request.playerAccountId, price, onDebt ? 'postpaid_debt' : 'gameplay_charge', onDebt, 'Списание за игру');
}

// Отчёт по продажам POS строится из тех же продаж, что и GET деталей.
function salesReport() {
  const rows = sales();
  const total = (state: string) => money(rows.filter((sale) => sale.state === state).reduce((sum, sale) => sum + sale.total.minorUnits, 0));
  return {
    grossSalesTotal: total('paid'),
    refundsTotal: total('refunded'),
    rows: rows.map(({ lines: _lines, playerAccountId: _playerAccountId, payments: _payments, latestReceipt: _latestReceipt, ...row }) => row)
  };
}

const previewMoneyActions: Array<Record<string, unknown>> = [{
  moneyActionRequestId: 'ma-preview-1', organizationId: ORG, branchId: BRANCH, shiftId: 'shift-preview',
  actionType: 'refund', requestedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
  amountMinorUnits: 12000, currencyCode: 'TJS', reason: 'Ошибочный чек клиента', state: 'pending',
  createdAtUtc: minutesAgoUtc(15), expiresAtUtc: new Date(Date.now() + 75 * 60_000).toISOString()
}];

// targetId: null явно — контракт (AuditRecordDto.cs) шлёт его всегда, пропавшего ключа реальный
// сервер не отдаёт; фикстура без него однажды маскировала разбор `undefined` как `null`. Коды
// действий и итоги — настоящие серверные (AuditActionNames, AuditOutcome): выдуманные
// «cash.shift.opened» / «success» показывали в демо журнал, которого в клубе не бывает.
const previewAuditRecords: Array<Record<string, unknown>> = [
  { auditRecordId: 'audit-preview-3', actorStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', actorDisplayName: 'Администратор смены', sourceApp: 'OrganizationAdmin', action: 'shifts.open', outcome: 'Succeeded', targetType: 'Shift', targetId: null, amountMinorUnits: 100000, createdAtUtc: minutesAgoUtc(240) },
  { auditRecordId: 'audit-preview-2', actorStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', actorDisplayName: 'Администратор смены', sourceApp: 'OrganizationAdmin', action: 'billing.money_action.rejected', outcome: 'Succeeded', targetType: 'MoneyAction', targetId: null, amountMinorUnits: 5600, decisionReason: 'Нет подтверждения клиента', createdAtUtc: minutesAgoUtc(1440) },
  { auditRecordId: 'audit-preview-1', actorStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', actorDisplayName: 'Администратор смены', sourceApp: 'OrganizationAdmin', action: 'billing.money_action.approved', outcome: 'Succeeded', targetType: 'MoneyAction', targetId: null, amountMinorUnits: 3000, createdAtUtc: minutesAgoUtc(2880) }
];

function previewAudit(searchParams: URLSearchParams) {
  const actor = searchParams.get('actorStaffUserId');
  const minAmount = Number(searchParams.get('minAmount'));
  const maxAmount = Number(searchParams.get('maxAmount'));
  const hasMin = searchParams.has('minAmount') && Number.isFinite(minAmount);
  const hasMax = searchParams.has('maxAmount') && Number.isFinite(maxAmount);
  const records = previewAuditRecords.filter((record) => {
    const amount = Number(record.amountMinorUnits ?? 0);
    return (!actor || record.actorStaffUserId === actor) && (!hasMin || amount >= minAmount) && (!hasMax || amount <= maxAmount);
  });
  return { records, limit: 50 };
}

// Очередь заказов из Player Shell (Заказы): игрок оформляет с места, касса лишь меняет статус.
// placed → ждёт принятия; accepted → ждёт выдачи. seatId — идентификатор места с карты зала,
// на чипе показывается seatName, как с настоящего сервера.
function shopOrders() {
  const line = (productId: string, name: string, unitMinor: number, quantity: number) =>
    ({ productId, name, unitPrice: money(unitMinor), quantity, lineTotal: money(unitMinor * quantity) });
  return [
    { id: 'so-1', branchId: BRANCH, seatId: 'a1', seatName: 'PC-01', playerAccountId: 'pl-2', playerDisplayName: 'Амир Каримов', status: 'placed', total: money(8600), lines: [line('prod-hotdog', 'Хот-дог', 2800, 1), line('prod-cola', 'Cola 0.5', 1200, 1), line('prod-chips', 'Чипсы Lays', 1400, 2), line('prod-energy', 'Энергетик Red Bull', 1800, 1)], placedAtUtc: minutesAgoUtc(5), acceptedAtUtc: null, deliveredAtUtc: null, cancelledAtUtc: null, version: 1 },
    { id: 'so-2', branchId: BRANCH, seatId: 'c3', seatName: 'PC-09', playerAccountId: 'pl-4', playerDisplayName: 'Юсуф Ахмедов', status: 'accepted', total: money(1200), lines: [line('prod-cola', 'Cola 0.5', 1200, 1)], placedAtUtc: minutesAgoUtc(15), acceptedAtUtc: minutesAgoUtc(10), deliveredAtUtc: null, cancelledAtUtc: null, version: 2 },
    { id: 'so-3', branchId: BRANCH, seatId: 'b1', seatName: 'VIP-01', playerAccountId: 'pl-3', playerDisplayName: 'Мадина Саидова', status: 'placed', total: money(3600), lines: [line('prod-energy', 'Энергетик Red Bull', 1800, 2)], placedAtUtc: minutesAgoUtc(2), acceptedAtUtc: null, deliveredAtUtc: null, cancelledAtUtc: null, version: 1 }
  ];
}

// Справочник категорий филиала. Имя категории живёт только здесь: у товара сервер отдаёт один
// `categoryId`, и превью без этого маршрута показывало бы заглушку вместо «Напитки · Еда».
function posCategories() {
  const c = (categoryId: string, name: string, sortOrder: number) =>
    ({ categoryId, organizationId: ORG, branchId: BRANCH, name, isActive: true, sortOrder, createdAtUtc: '2026-05-21T08:00:00Z' });
  return [c('cat-drinks', 'Напитки', 0), c('cat-snacks', 'Снеки', 1), c('cat-services', 'Услуги', 2)];
}

// Каталог POS: напитки / снеки / услуги, с парой позиций на нуле и низком остатке —
// чтобы превью показывало чипы категорий, метрику «Склад N низко» и реальные продажи.
function posCatalog() {
  const p = (productId: string, categoryId: string, name: string, sku: string, priceMinor: number, stockOnHand: number, trackStock = true) =>
    ({ productId, organizationId: ORG, branchId: BRANCH, categoryId, name, sku, price: money(priceMinor), trackStock, allowNegativeStock: false, isActive: true, stockOnHand: trackStock ? stockOnHand - (soldQuantities.get(productId) ?? 0) : stockOnHand, createdAtUtc: '2026-05-21T08:00:00Z' });
  return [
    p('prod-cola', 'cat-drinks', 'Cola 0.5', 'COLA-05', 1200, 12),
    p('prod-water', 'cat-drinks', 'Вода 0.5', 'WATER-05', 600, 30),
    p('prod-energy', 'cat-drinks', 'Энергетик Red Bull', 'ENERGY-RB', 1800, 8),
    p('prod-juice', 'cat-drinks', 'Сок апельсиновый', 'JUICE-OR', 1500, 0),
    p('prod-hotdog', 'cat-snacks', 'Хот-дог', 'HOTDOG', 2800, 6),
    p('prod-chips', 'cat-snacks', 'Чипсы Lays', 'CHIPS-LAYS', 1400, 2),
    p('prod-snickers', 'cat-snacks', 'Шоколад Snickers', 'SNICKERS', 1100, 15),
    p('prod-guesthour', 'cat-services', 'Гостевой час', 'GUEST-HOUR', 2500, 0, false),
    p('prod-headset', 'cat-services', 'Аренда наушников', 'HEADSET', 500, 0, false)
  ];
}

function stockMovementsFixture() {
  return [
    { stockMovementId: 'mv-1', productId: 'prod-cola', movementType: 'sale', quantityDelta: -1, unitCost: { currencyCode: 'TJS', minorUnits: 400 }, reason: 'чек #1042', createdByStaffUserId: 'staff-1', createdByDisplayName: 'Олег С.', createdAtUtc: todayAtUtc(13, 42) },
    { stockMovementId: 'mv-2', productId: 'prod-chips', movementType: 'adjustment', quantityDelta: -2, unitCost: { currencyCode: 'TJS', minorUnits: 600 }, reason: 'брак упаковки', createdByStaffUserId: 'staff-1', createdByDisplayName: 'Олег С.', createdAtUtc: todayAtUtc(13, 30) },
    { stockMovementId: 'mv-3', productId: 'prod-energy', movementType: 'purchase', quantityDelta: 24, unitCost: { currencyCode: 'TJS', minorUnits: 900 }, reason: 'Приёмка · Напитки Душанбе', createdByStaffUserId: 'staff-1', createdByDisplayName: 'Олег С.', createdAtUtc: todayAtUtc(10, 5) },
  ];
}

// Брони привязываем к «сегодня» (локальный день оператора): таймлайн строится вокруг текущей
// даты, поэтому фикстуры на статичную дату оставляли бы превью брони вечно пустым.
function todayAtUtc(hour: number, minute = 0): string {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

// Старт сессии «N минут назад» от текущего момента — чтобы в превью полоса сессии всегда начиналась
// до now-линии независимо от времени просмотра.
function minutesAgoUtc(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

// «N дней назад» от текущего момента — для createdAtUtc/lastActivityAtUtc клиентов в превью.
function daysAgoUtc(days: number): string {
  return minutesAgoUtc(days * 24 * 60);
}

function booking(
  id: string,
  startHour: number,
  durationMinutes: number,
  state: string,
  source: string,
  customerName: string,
  phoneNumber: string,
  seat: { id: string; name: string; zone: string } | null,
  note: string,
  groupId: string | null = null,
  playerAccountId: string | null = null,
  // Докуда клуб обещал ответить. Только у заявки, которая ждёт решения стойки.
  respondInMinutes: number | null = null
) {
  return {
    reservationId: id, organizationId: ORG, branchId: BRANCH, playerAccountId,
    reservationGroupId: groupId,
    seatId: seat?.id ?? '', seatName: seat?.name ?? '', zoneName: seat?.zone ?? '',
    customerName, phoneNumber,
    startsAtUtc: todayAtUtc(startHour), endsAtUtc: todayAtUtc(startHour, durationMinutes),
    durationMinutes, state, source, note,
    createdAtUtc: todayAtUtc(8), updatedAtUtc: todayAtUtc(8), cancelledAtUtc: null, cancelReason: '',
    version: 1, startedSessionId: null as string | null,
    respondByUtc: respondInMinutes === null ? null : minutesAgoUtc(-respondInMinutes),
    confirmedAtUtc: state === 'confirmed' || state === 'seated' ? todayAtUtc(8) : null
  };
}

// Набор на день: две онлайн-заявки без места (уходят в лейн «новых заявок») + размещённые брони
// разных статусов на дорожках мест, чтобы превью показывало все тона таймлайна и drawer.
// Защита ПК филиала в превью: флешки закрыты, сайты казино заблокированы, диск D скрыт.
let previewProtection = {
  organizationId: ORG,
  branchId: BRANCH,
  profile: {
    version: 3,
    blockRemovableStorage: true,
    blockBrowserDownloads: true,
    blockBrowserIncognito: false,
    disableRunDialog: true,
    hiddenDrives: ['D'],
    urlBlocklist: ['*.casino.example', 'betting.example'],
    blockedWindows: [{ titleContains: 'Командная строка', className: null }],
    clearAfterSession: ['steam', 'browsers', 'launchers', 'messengers'],
    afterSessionAction: AfterSessionActionNames.None as string,
    keepLauncherSignIns: [LauncherSignInNames.Steam] as string[],
    playerSettings: Object.values(PlayerSettingNames) as string[]
  },
  updatedAtUtc: '2026-09-20T12:00:00Z' as string | null
};

let previewBookingSettings = {
  organizationId: ORG, branchId: BRANCH,
  acceptanceMode: 'auto', respondWithinMinutes: 15,
  requirePrepaymentFromNewGuests: true, maxActiveReservationsForNewGuests: 1,
  regularAfterVisits: 3, holdSeatAfterStartMinutes: 20, keepPrepaymentOnNoShow: false,
  updatedAtUtc: null as string | null
};

function reservations() {
  const pc01 = { id: 'a1', name: 'PC-01', zone: 'Зал A' };
  const pc02 = { id: 'a2', name: 'PC-02', zone: 'Зал A' };
  const pc06 = { id: 'a6', name: 'PC-06', zone: 'Зал A' };
  const vip03 = { id: 'b3', name: 'VIP-03', zone: 'VIP' };
  return [
    booking('r1', 10, 90, 'seated', 'operator', 'Дилноза Х.', '+992900000001', pc06, 'посажена на место'),
    booking('r2', 12, 120, 'confirmed', 'online', 'Азиз П.', '+992900000002', pc02, 'онлайн-заявка, подтверждена'),
    booking('r3', 14, 60, 'pending', 'online', 'Камрон Р.', '+992900000003', null, 'онлайн-заявка', null, null, 9),
    booking('r4', 16, 90, 'pending', 'online', 'Сабина М.', '+992900000004', null, 'онлайн-заявка, ждёт места', null, null, 1),
    booking('r5', 18, 60, 'confirmed', 'operator', 'Фаррух Н.', '+992900000005', vip03, 'бронь администратора'),
    booking('r6', 20, 60, 'pending', 'operator', 'Шерзод Б.', '+992900000006', pc01, 'предварительная бронь'),
    // Бронь конкретного клиента (pl-1) — чтобы профиль показывал полосу «ближайшая бронь».
    booking('rp1', 19, 60, 'confirmed', 'operator', 'Фариза Назарова', '+992 93 100 20 30', vip03, 'бронь клиента', null, 'pl-1'),
    // Массовая бронь: две брони на разных ПК с общим reservationGroupId (для превью связи группы).
    booking('g1', 15, 60, 'confirmed', 'operator', 'Турнир «Алиф»', '+992900000007', pc02, 'массовая бронь · 2 ПК', 'grp-demo'),
    booking('g2', 15, 60, 'confirmed', 'operator', 'Турнир «Алиф»', '+992900000007', pc06, 'массовая бронь · 2 ПК', 'grp-demo')
  ];
}

// Сессии для таймлайна: две завершённые сегодня (история, закрытые полосы) + активные с floor-map
// (открытый таб без конца и две ограниченные дедлайном). minutesAgoUtc(-N) = «сейчас + N мин».
function sessionsTimeline() {
  return [
    { sessionId: 'h1', seatId: 'a1', seatName: 'PC-01', zoneId: 'z-a', zoneName: 'Зал A', state: 'ended', playerAccountId: null, playerDisplayName: 'Дилноза Х.', tariffName: 'Стандарт', startedAtUtc: todayAtUtc(4, 0), endsAtUtc: null, endedAtUtc: todayAtUtc(5, 0) },
    { sessionId: 'h2', seatId: 'c1', seatName: 'PC-07', zoneId: 'z-b', zoneName: 'Зал B', state: 'ended', playerAccountId: null, playerDisplayName: 'Рустам К.', tariffName: 'Почасовой', startedAtUtc: todayAtUtc(6, 30), endsAtUtc: null, endedAtUtc: todayAtUtc(8, 0) },
    { sessionId: 's3', seatId: 'a3', seatName: 'PC-03', zoneId: 'z-a', zoneName: 'Зал A', state: 'active', playerAccountId: null, playerDisplayName: 'Юсуф А.', tariffName: 'Почасовой', startedAtUtc: minutesAgoUtc(110), endsAtUtc: null, endedAtUtc: null },
    // pl-1 (Фариза) играет сейчас на PC-01 с дедлайном → полоса «играет · до HH:MM» на её профиле.
    { sessionId: 's1', seatId: 'a1', seatName: 'PC-01', zoneId: 'z-a', zoneName: 'Зал A', state: 'active', playerAccountId: 'pl-1', playerDisplayName: 'Фариза Назарова', tariffName: 'Стандарт', startedAtUtc: minutesAgoUtc(75), endsAtUtc: minutesAgoUtc(-43), endedAtUtc: null },
    // pl-3 (Мадина) — открытый счёт на VIP-01.
    { sessionId: 's5', seatId: 'b1', seatName: 'VIP-01', zoneId: 'z-vip', zoneName: 'VIP', state: 'active', playerAccountId: 'pl-3', playerDisplayName: 'Мадина Саидова', tariffName: 'VIP час', startedAtUtc: minutesAgoUtc(50), endsAtUtc: minutesAgoUtc(-90), endedAtUtc: null }
  ];
}

// Деталь устройства для «Статус ПК»: machineName опускаем — описатель подставит имя места,
// версии/состояние реальные, чтобы кнопка «Статус» показывала осмысленный отчёт в превью.
function deviceDetail() {
  return {
    organizationId: ORG, branchId: BRANCH,
    deviceId: 'preview-device', agentVersion: '0.4', shellVersion: '0.4',
    isOnline: true, isLocked: true,
    enrolledAtUtc: '2026-05-21T08:30:00Z', lastHeartbeatAtUtc: '2026-05-21T10:00:00Z',
    activeCredentialCount: 1, installedAppCount: 2, recentCommands: [],
    // Отчёт о защите на версию позади филиала: карточка показывает и пункты, и «ещё не применил».
    protectionReport: {
      version: previewProtection.profile.version - 1,
      appliedAtUtc: '2026-09-25T09:40:00Z',
      items: [
        { item: 'kiosk-baseline', status: 'applied', detail: null },
        { item: 'removable-storage', status: 'applied', detail: null },
        { item: 'browser-downloads', status: 'failed', detail: 'Access to the registry key is denied.' },
        { item: 'hidden-drives', status: 'explorer-only', detail: null }
      ]
    },
    branchProtectionVersion: previewProtection.profile.version
  };
}

// Список устройств — те же двенадцать ПК, что на карте: раньше здесь лежала одна строка, и вкладка
// «Устройства» показывала клуб из одного ПК. Убрать ПК — значит оставить место без устройства.
const OFFLINE_FOR_MINUTES: Record<string, number> = { 'PC-04': 12, 'PC-08': 150, 'VIP-02': 240 };
function previewDevices() {
  return currentPreviewFloorMap().seats
    .filter((seat) => Boolean(seat.deviceId))
    .map((seat) => ({
      deviceId: seat.deviceId, machineName: seat.deviceName, zoneName: seat.zoneName,
      seatName: seat.seatName, seatId: seat.seatId, isOnline: seat.isDeviceOnline, isLocked: seat.isDeviceLocked,
      enrollmentState: 'approved', agentVersion: seat.agentVersion, installedAppCount: 2, pendingCommandCount: 0,
      failedCommandCount: seat.lastFailedCommandType ? 1 : 0,
      lastHeartbeatAtUtc: minutesAgoUtc(seat.isDeviceOnline ? 0 : (OFFLINE_FOR_MINUTES[seat.seatName] ?? 30))
    }));
}

function diagnostics() {
  return {
    organizationId: ORG, branchId: BRANCH, generatedAtUtc: '2026-05-21T10:00:00Z',
    deviceSummary: { totalDevices: 10, onlineDevices: 8, lockedDevices: 5, staleDevices: 0, staleThresholdSeconds: 120, newestHeartbeatAtUtc: '2026-05-21T10:00:00Z' },
    commandSummary: { pendingCommands: 0, failedCommands: 0, recentFailures: [] },
    updateSummary: { activeRollouts: 0, installingDevices: 0, failedDevices: 0, rollbackDevices: 0, recentFailures: [] },
    staleDevices: []
  };
}

// Реалистичный счёт для окна завершения сессии: наигранное время + снеки + депозит игрока,
// чтобы в превью была видна вся касса (вкладки/купюры/сдача), а не пустое «оплата не требуется».
function checkoutQuote() {
  return {
    sessionId: 's-preview',
    timeCharge: money(5000),
    posTotal: money(500),
    grandTotal: money(5500),
    billableSeconds: 3720,
    playerAccountId: null,
    walletBalance: money(3000),
    playedSeconds: 3700,
    prepaidCharged: null,
    prepaidRefund: null
  };
}

// Цена тарифа учебного клуба за N минут — те же правила, что у сервера (TariffBilling): минимум
// тарифа, потом шаг округления вверх. Превью обязано считать так же, иначе гостю назовут одну
// сумму, а «сервер» возьмёт другую, и расхождение увидит только живой клуб.
function previewTariffPrice(tariffVersionId: unknown, minutes: number, extension = false): number | null {
  const tariff = tariffOptions().find((item) => item.tariffVersionId === tariffVersionId);
  if (tariff === undefined || !(minutes > 0)) return null;
  let billable = Math.max(minutes, extension ? 0 : tariff.minimumBillableMinutes);
  if (tariff.roundingIncrementMinutes > 1) billable = Math.ceil(billable / tariff.roundingIncrementMinutes) * tariff.roundingIncrementMinutes;
  return priceForMinutes(tariff.pricePerHourMinorUnits, billable);
}

// Тариф, по которому идёт гостевая сессия учебного клуба, и как она оплачена.
const previewSessionTariffs = new Map<string, { tariffVersionId: string; billingMode: string }>();

// Расчёт сессии: время и заказ с места (аренда наушников) уходят в выручку, оплата — в ящик.
function checkoutResult(init?: RequestInit) {
  const req = readJsonBody(init);
  const payments = Array.isArray(req.payments) ? req.payments as Tender[] : [];
  if (payments.length > 0) {
    shiftMoney().time += 5000;
    const lines = saleLines([{ productId: 'prod-headset', quantity: 1 }]);
    let goodsDue = lines.reduce((sum, line) => sum + line.lineTotal.minorUnits, 0);
    const goodsParts: Tender[] = [];
    const timeParts: Tender[] = [];
    for (const part of payments) {
      const toGoods = Math.min(goodsDue, part.amount.minorUnits);
      goodsDue -= toGoods;
      if (toGoods > 0) goodsParts.push({ ...part, amount: { ...part.amount, minorUnits: toGoods } });
      if (part.amount.minorUnits > toGoods) timeParts.push({ ...part, amount: { ...part.amount, minorUnits: part.amount.minorUnits - toGoods } });
    }
    recordSale(`ps-${String(nextPosSaleSeq++).padStart(2, '0')}`, lines, goodsParts);
    takePayments(timeParts);
  }
  return {
    idempotencyKey: (req.idempotencyKey as string) ?? 'session-checkout-preview',
    sessionId: 's-preview',
    timeCharge: money(5000),
    posTotal: money(500),
    grandTotal: money(5500),
    payments,
    receipt: {},
    session: { sessionId: 's-preview', state: seatStates.Ending },
    deviceCommands: []
  };
}

// Тарифы для окна запуска сессии и для «Управление → Тарифы»: тот же эндпоинт, тот же контракт
// (TariffOptionDto.cs — оба поля ниже обязательные, сервер их всегда шлёт), поэтому фикстура несёт
// их тоже — без tariffId и минут «Управление → Тарифы» рисовало 0/0 в списке при 15/5 в открытой
// форме той же строки (список и форма подставляли разный резерв на отсутствующее поле).
function tariffOptions() {
  return [
    { tariffId: 't-hourly', tariffVersionId: 'tv-hourly', tariffRuleVersionId: 'rule-hourly', versionNumber: 1, name: 'Почасовой', pricePerHourMinorUnits: 4800, minimumBillableMinutes: 15, roundingIncrementMinutes: 5, effectiveFromUtc: minutesAgoUtc(60 * 24 * 30), currencyCode: 'TJS' },
    { tariffId: 't-vip', tariffVersionId: 'tv-vip', tariffRuleVersionId: 'rule-vip', versionNumber: 1, name: 'VIP час', pricePerHourMinorUnits: 9000, minimumBillableMinutes: 30, roundingIncrementMinutes: 10, effectiveFromUtc: minutesAgoUtc(60 * 24 * 30), currencyCode: 'TJS' },
    { tariffId: 't-night', tariffVersionId: 'tv-night', tariffRuleVersionId: 'rule-night', versionNumber: 1, name: 'Ночной', pricePerHourMinorUnits: 3000, minimumBillableMinutes: 60, roundingIncrementMinutes: 15, effectiveFromUtc: minutesAgoUtc(60 * 24 * 30), currencyCode: 'TJS' }
  ];
}

// Пакеты на продажу: без них покупку пакета в Кассе и в карточке клиента в превью было не увидеть,
// хотя сама покупка (POST /packages/purchases) здесь давно отвечает.
function packageOptions() {
  return [
    { packageDefinitionId: '8b0e5d7a-1111-4c3e-9d2a-000000000001', name: 'Ночной 5ч', currencyCode: 'TJS', priceMinorUnits: 25000, includedSeconds: 5 * 3600, bonusSeconds: 30 * 60, expiresAfterDays: 30 },
    { packageDefinitionId: '8b0e5d7a-1111-4c3e-9d2a-000000000002', name: 'Дневной абонемент', currencyCode: 'TJS', priceMinorUnits: 12000, includedSeconds: 3 * 3600, bonusSeconds: 0, expiresAfterDays: 7 }
  ];
}

// Настройки приглашений: те же правила превью, что у лояльности рядом.
let mutableReferralSettings: Record<string, unknown> | null = null;

// Чаевые за открытую смену учебного клуба: два ПК оставили, один раз вернули.
let mockTipsEnabled = true;
let mockTipsPaidOut = 0;
const mockTips = [
  { ledgerEntryId: 'tip-1', amount: money(1000), seatLabel: 'ПК 07', createdAtUtc: minutesAgoUtc(40), reversed: false },
  { ledgerEntryId: 'tip-2', amount: money(2000), seatLabel: 'ПК 12', createdAtUtc: minutesAgoUtc(25), reversed: false },
  { ledgerEntryId: 'tip-3', amount: money(500), seatLabel: 'ПК 03', createdAtUtc: minutesAgoUtc(12), reversed: false }
];
// Тариф учебного клуба: бесплатный, 7 ПК, пробный период ещё не брали.
let mockPlan: Record<string, unknown> = PREVIEW_OVER_PLAN
  ? {
    planCode: 'free', kind: 'free', devices: 12, includedDevices: 10, billableDevices: 2,
    pricePerDevice: money(1000), estimatedMonthly: money(0), trialEndsAtUtc: null, trialAvailable: false,
    canSwitchToPerPc: false, promisedPaymentAvailable: false, promisedPaymentUntilUtc: null, overdue: money(2000),
    devicesOutsidePlan: 2, trialDays: 30, promisedPaymentDays: 7
  }
  : {
    planCode: 'free', kind: 'free', devices: 7, includedDevices: 10, billableDevices: 0,
    pricePerDevice: money(1000), estimatedMonthly: money(0), trialEndsAtUtc: null, trialAvailable: true,
    canSwitchToPerPc: true, promisedPaymentAvailable: false, promisedPaymentUntilUtc: null, overdue: null,
    devicesOutsidePlan: 0, trialDays: 30, promisedPaymentDays: 7
  };

// «Сеть → Реклама»: учебный клуб на бесплатном тарифе — одна реклама идёт, другая уже кончилась.
// Без картинок: демо ничего не качает из сети.
const mockComplainedAds = new Set<string>();
function mockClubAds() {
  const day = (daysAgo: number) => minutesAgoUtc(60 * 24 * daysAgo).slice(0, 10);
  return {
    adsEnabled: mockPlan.kind === 'free', from: day(29), to: day(0),
    ads: [
      {
        creativeId: 'ad-mock-1', advertiser: 'Сомон Телеком', category: 'telecom',
        title: 'Интернети бемаҳдуд барои як моҳ', body: 'Интернет барои бозӣ бе маҳдудияти трафик.',
        titleRu: 'Безлимит на месяц', bodyRu: 'Интернет для игр без ограничений по трафику.', imageUrl: null,
        startsAtUtc: minutesAgoUtc(60 * 24 * 10), endsAtUtc: minutesAgoUtc(-60 * 24 * 20), running: mockPlan.kind === 'free',
        impressions: 1240, shownSeconds: 11160, lastShownDay: day(0),
        seller: { legalName: 'ООО «Сомон Телеком»', taxId: '123456789', address: 'Душанбе, пр. Рудаки 1' },
        requiresCertification: false, offerUntilUtc: minutesAgoUtc(-60 * 24 * 20), complaintOpen: mockComplainedAds.has('ad-mock-1')
      },
      {
        creativeId: 'ad-mock-2', advertiser: 'Техномир', category: 'electronics',
        title: 'Тахфиф ба ноутбукҳо', body: 'То охири моҳ — 10%.', titleRu: 'Скидка на ноутбуки', bodyRu: 'До конца месяца — 10%.',
        imageUrl: null, startsAtUtc: minutesAgoUtc(60 * 24 * 40), endsAtUtc: minutesAgoUtc(60 * 24 * 12), running: false,
        impressions: 380, shownSeconds: 3420, lastShownDay: day(12), seller: null, requiresCertification: true, offerUntilUtc: null,
        complaintOpen: mockComplainedAds.has('ad-mock-2')
      }
    ]
  };
}

// Какие ПК работают на бесплатном тарифе: без выбора — первые десять по порядку карты.
let mockKeptDevices: string[] = [];
function mockPlanDevices() {
  const seats = currentPreviewFloorMap().seats.filter((seat) => Boolean(seat.deviceId));
  const kept = new Set(mockKeptDevices);
  const ordered = [...seats.filter((seat) => kept.has(seat.deviceId)), ...seats.filter((seat) => !kept.has(seat.deviceId))];
  const works = new Set(ordered.slice(0, 10).map((seat) => seat.deviceId));
  return {
    limit: 10,
    devices: seats.map((seat) => ({
      deviceId: seat.deviceId, name: seat.seatName, branchName: seat.zoneName, works: works.has(seat.deviceId), kept: kept.has(seat.deviceId)
    }))
  };
}
function mockSubscription() {
  return {
    organizationSubscriptionId: 'sub1', organizationId: ORG, planCode: mockPlan.planCode, status: mockPlan.kind === 'trial' ? 'trial' : 'active',
    currentPeriodStartUtc: minutesAgoUtc(60 * 24 * 5), currentPeriodEndUtc: minutesAgoUtc(-60 * 24 * 25), nextInvoiceUtc: null,
    amountMinorUnits: 0, currencyCode: 'TJS', billingInterval: 'monthly', cancelAtPeriodEnd: false,
    createdAtUtc: minutesAgoUtc(60 * 24 * 40), updatedAtUtc: minutesAgoUtc(60), paymentGraceUntilUtc: null,
    discountPercent: null, discountAmountMinorUnits: null, discountUntilUtc: null, discountReason: null
  };
}

function shiftTips() {
  const total = mockTips.filter((tip) => !tip.reversed).reduce((sum, tip) => sum + tip.amount.minorUnits, 0);
  return {
    shiftId: 'sh1', recipientStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', recipientName: 'Шерзод',
    total: money(total), paidOut: money(mockTipsPaidOut), tips: mockTips
  };
}
// Подарок на день рождения в превью: включён, чтобы демо показывало, как он настроен.
let mockBirthdayGiftSettings: Record<string, unknown> = { enabled: true, amountMinorUnits: 2000, recentVisitDays: 180 };

function referralSettings(): Record<string, unknown> {
  if (mutableReferralSettings === null) {
    mutableReferralSettings = {
      enabled: true,
      referrerBonusMinorUnits: 5000,
      inviteeBonusMinorUnits: 3000,
      minimumTopUpMinorUnits: 10000,
      claimWindowDays: 30,
      maxRewardedPerReferrer: 0
    };
  }
  return mutableReferralSettings;
}

// Настройки лояльности: мутируемые, чтобы «Сохранить» в превью реально держалось до перезагрузки.
// Значения реалистичные (не нули) — иначе экран выглядит пустым/сломанным. Money в minor units.
let mutableLoyaltySettings: Record<string, unknown> | null = null;
function loyaltySettings(): Record<string, unknown> {
  if (mutableLoyaltySettings === null) {
    mutableLoyaltySettings = {
      topUpEnabled: true,
      topUpPercentBasisPoints: 500,
      shopEnabled: true,
      shopPercentBasisPoints: 300,
      sessionEnabled: false,
      sessionPercentBasisPoints: 200,
      cashbackCapMinorUnits: 5000,
      minimumSourceMinorUnits: 2000
    };
  }
  return mutableLoyaltySettings;
}

// Конфиг Eskhata Merchant: мутируемый, чтобы «Сохранить» в превью держался. Секрет наружу не
// отдаём — только hashKeySet (как реальный эндпоинт). Значения реалистичные (не пустые).
let mutableEskhataConfig: Record<string, unknown> | null = null;
function eskhataConfig(): Record<string, unknown> {
  if (mutableEskhataConfig === null) {
    mutableEskhataConfig = {
      baseUrl: 'https://merchant-api.example.tld',
      companyId: 'company-demo-001',
      merchantId: 17,
      hashKeySet: true,
      status: 'configured'
    };
  }
  return mutableEskhataConfig;
}

function demoNews() {
  const item = (id: string, title: string, body: string, branchId: string | null, publishedHoursAgo: number, showOnPcs: boolean) => ({
    id, branchId, title, body, imageUrl: null, isPublished: true, showOnPcs,
    publishAtUtc: minutesAgoUtc(publishedHoursAgo * 60), expiresAtUtc: null,
    createdAtUtc: minutesAgoUtc(publishedHoursAgo * 60), updatedAtUtc: minutesAgoUtc(publishedHoursAgo * 60)
  });
  return [
    item('n-1', 'Турнир по CS2 в субботу', 'Сбор в 18:00, призовой фонд — 500 с. Запись у администратора.', BRANCH, 5, true),
    item('n-2', 'Ночной пакет подешевел', 'С 22:00 до 06:00 — 25 с. вместо 30 с.', null, 30, false)
  ];
}

// Route a platform request to a fixture. Returns null when nothing matches, so the caller can apply
// a safe default.
function route(pathname: string, method: string, search = ''): unknown | undefined {
  // Preview sign-in: any credentials succeed (no real backend behind the mock), mirroring what the
  // dev host-bridge stub used to fake over the WebView2 auth bridge before auth moved to plain HTTP.
  if (pathname.endsWith('/auth/staff/sign-in') && method === 'POST') return createMockSession({ withoutBranch: PREVIEW_WITHOUT_BRANCH });
  if (pathname.endsWith('/auth/staff/refresh') && method === 'POST') return createMockSession({ withoutBranch: PREVIEW_WITHOUT_BRANCH });
  if (pathname.endsWith('/loyalty-settings') && method === 'GET') return loyaltySettings();
  // Новости: где владелец может публиковать, и пара примеров, чтобы экран не стоял пустым.
  if (pathname.endsWith('/news/scope') && method === 'GET') {
    return { branches: previewOwnerBranches, canPublishToAllBranches: true };
  }
  if (pathname.endsWith('/news') && method === 'GET') return demoNews();
  if (pathname.endsWith('/referral-settings') && method === 'GET') return referralSettings();
  if (pathname.endsWith('/birthday-gift-settings') && method === 'GET') return mockBirthdayGiftSettings;
  if (pathname.endsWith('/tip-settings') && method === 'GET') return { enabled: mockTipsEnabled };
  if (pathname.endsWith('/plan') && method === 'GET') return mockPlan;
  if (pathname.endsWith('/reports/workspace/summary') && method === 'GET') return reportSummary(new URLSearchParams(search));
  if (pathname.endsWith('/reports/gameplay-time') && method === 'GET') return reportGameplayTime();
  if (pathname.endsWith('/reports/operator-actions') && method === 'GET') return reportOperatorActions();
  if (pathname.endsWith('/reports/workspace/revenue') && method === 'GET') return reportRevenue(new URLSearchParams(search));
  if (pathname.endsWith('/reports/workspace/shifts-cash') && method === 'GET') return reportShiftsCash(new URLSearchParams(search));
  if (pathname.endsWith('/platform-ads') && method === 'GET') return mockClubAds();
  if (pathname.endsWith('/subscription') && method === 'GET') return mockSubscription();
  if (pathname.endsWith('/invoices') && method === 'GET') return [];
  if (/\/shifts\/[^/]+\/tips$/.test(pathname) && method === 'GET') return shiftTips();
  if (pathname.endsWith('/payments/eskhata-config') && method === 'GET') return eskhataConfig();
  if (pathname.endsWith('/checkout/quote') && method === 'GET') return checkoutQuote();
  const extendQuote = pathname.match(/\/sessions\/([^/]+)\/extend\/quote$/);
  if (extendQuote && method === 'GET') {
    const paidTariff = previewSessionTariffs.get(extendQuote[1]);
    const minutes = Number(new URLSearchParams(search).get('additionalMinutes') ?? 0);
    const price = paidTariff === undefined ? null : previewTariffPrice(paidTariff.tariffVersionId, minutes, true);
    return { sessionId: extendQuote[1], additionalMinutes: minutes, charge: money(price ?? 0) };
  }
  if (pathname.endsWith('/tariffs/options')) return tariffOptions();
  if (pathname.endsWith('/packages/options')) return packageOptions();
  if (pathname.endsWith('/floor-map')) {
    const map = currentPreviewFloorMap();
    if (!PREVIEW_OVER_PLAN) return map;
    const works = new Set(mockPlanDevices().devices.filter((device) => device.works).map((device) => device.deviceId));
    return { ...map, seats: map.seats.map((seat) => ({ ...seat, isOutsidePlan: !works.has(seat.deviceId) })) };
  }
  if (pathname.endsWith('/layout/zones')) return previewLayoutZones();
  if (pathname.endsWith('/staff')) return previewStaff();
  if (pathname.endsWith('/staff/invites') && method === 'GET') return previewInvites;
  if (pathname.endsWith('/dashboard/summary')) return dashboardSummary();
  if (pathname.endsWith('/shifts/revenue/current')) return currentShiftRevenue();
  if (pathname.endsWith('/shifts/revenue')) return shiftHistory();
  if (/\/shifts\/[^/]+\/revenue$/.test(pathname)) {
    const past = PAST_SHIFTS.find((shift) => pathname.includes(`/shifts/${shift.shiftId}/`));
    return past ? pastShift(past) : currentShiftRevenue();
  }
  if (pathname.endsWith('/close-context')) return { toleranceMinorUnits: 1000, signers: [] };
  if (pathname.endsWith('/shifts/last-closed')) return { countedCash: money(OPENING_CASH) };
  if (pathname.endsWith('/shifts/current')) return currentShift();
  if (pathname.endsWith('/reports/cash-operations') && method === 'GET') return cashOperationReport();
  if ((pathname.endsWith('/reports/sales') || pathname.endsWith('/shifts/current/sales')) && method === 'GET') return salesReport();
  const saleMatch = pathname.match(/\/pos\/sales\/([^/]+)$/);
  if (saleMatch && method === 'GET') {
    const found = sales().find((sale) => sale.posSaleId === saleMatch[1]);
    if (found) return found;
    const draft = previewSaleDrafts.get(saleMatch[1]);
    return draft ? { ...saleRecord(saleMatch[1], 'created', saleLines(draft.lines), [], 0), latestReceipt: null } : {};
  }
  const receiptMatch = pathname.match(/\/receipts\/([^/]+)$/);
  if (receiptMatch && method === 'GET') {
    return sales().map((sale) => sale.latestReceipt).find((receipt) => receipt.receiptId === receiptMatch[1]) ?? {};
  }
  if (pathname.endsWith('/shop/orders') && method === 'GET') return shopOrders();
  const shopOrderMatch = pathname.match(/\/shop\/orders\/([^/]+)$/);
  if (shopOrderMatch && method === 'GET') return shopOrders().find((order) => order.id === shopOrderMatch[1]) ?? {};
  if (pathname.endsWith('/pos/catalog')) return posCatalog();
  if (pathname.endsWith('/pos/categories')) return posCategories();
  if (pathname.endsWith('/booking-settings') && method === 'GET') return previewBookingSettings;
  if (pathname.endsWith('/settings/protection') && method === 'GET') return previewProtection;
  if (pathname.endsWith('/reservations') && method === 'GET') return { reservations: reservations(), limit: 40 };
  if (pathname.endsWith('/sessions') && method === 'GET') return { sessions: sessionsTimeline() };
  if (pathname.endsWith('/inventory/stock-movements') && method === 'GET') return stockMovementsFixture();
  if (pathname.endsWith('/inventory/stock-movements') && method === 'POST') return { stockMovementId: 'mock-movement' };
  if (pathname.endsWith('/commands') && method === 'GET') return [];
  if (pathname.endsWith('/diagnostics') && method === 'GET') return diagnostics();
  // Карточка ПК — но не его опись железа: та отвечается ниже своим обработчиком. Раньше это правило
  // перехватывало и её, экран получал карточку вместо описи и ронял весь раздел «Управление».
  if (pathname.includes('/devices/') && !/\/hardware(\/accept)?$/.test(pathname) && method === 'GET') return deviceDetail();
  return undefined;
}

// Клиенты клуба для поиска: мутируемые (write-действия S3 меняют имя/активность), один неактивный.
type MockPlayer = {
  playerAccountId: string; displayName: string; phoneNumber: string; walletBalanceMinorUnits: number;
  debtBalanceMinorUnits: number; activePackageCount: number; isActive: boolean;
  createdAtUtc: string; lastActivityAtUtc: string | null;
  activePackageName: string | null; activePackageRemainingMinutes: number;
  platformPersonId?: string | null; birthDate?: string | null;
};
let mutablePlayers: MockPlayer[] | null = null;
function players(): MockPlayer[] {
  if (mutablePlayers === null) {
    mutablePlayers = [
      // Давний клиент, играет прямо сейчас — тег «Новый» не горит, визит «сейчас», есть банк времени.
      { playerAccountId: 'pl-1', displayName: 'Фариза Назарова', phoneNumber: '+992 93 100 20 30', walletBalanceMinorUnits: 45000, debtBalanceMinorUnits: 0, activePackageCount: 1, isActive: true, createdAtUtc: daysAgoUtc(400), lastActivityAtUtc: minutesAgoUtc(15), activePackageName: 'Ночной 5ч', activePackageRemainingMinutes: 150 },
      // Зарегистрирован 3 дня назад (< 7 — тег «Новый») и заходил вчера.
      { playerAccountId: 'pl-2', displayName: 'Азиз Пиров', phoneNumber: '+992 90 555 22 11', walletBalanceMinorUnits: 12000, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true, createdAtUtc: daysAgoUtc(3), lastActivityAtUtc: daysAgoUtc(1), activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: 'person-2', birthDate: birthdayToday(2004) },
      { playerAccountId: 'pl-3', displayName: 'Мадина Саидова', phoneNumber: '+992 98 700 11 22', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 3500, activePackageCount: 0, isActive: true, createdAtUtc: daysAgoUtc(200), lastActivityAtUtc: daysAgoUtc(3), activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: 'person-3', birthDate: '1999-03-14' },
      // Визит 10 дней назад — колонка показывает «недели», а не «дни».
      { playerAccountId: 'pl-4', displayName: 'Камрон Рахимов', phoneNumber: '+992 92 333 44 55', walletBalanceMinorUnits: 8000, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true, createdAtUtc: daysAgoUtc(150), lastActivityAtUtc: daysAgoUtc(10), activePackageName: null, activePackageRemainingMinutes: 0 },
      { playerAccountId: 'pl-5', displayName: 'Дилноза Холова', phoneNumber: '+992 91 222 33 44', walletBalanceMinorUnits: 26000, debtBalanceMinorUnits: 0, activePackageCount: 2, isActive: true, createdAtUtc: daysAgoUtc(60), lastActivityAtUtc: daysAgoUtc(2), activePackageName: 'Дневной абонемент', activePackageRemainingMinutes: 420 },
      // Неактивный, визитов не было — проверяет пустое состояние «—».
      { playerAccountId: 'pl-6', displayName: 'Бахром Сафаров', phoneNumber: '+992 93 444 55 66', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: false, createdAtUtc: daysAgoUtc(500), lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0 }
    ];
  }
  return mutablePlayers;
}

// Справочник клиентов как у сервера (SearchPlayersAsync): пустой запрос — «всех по имени», без
// права голоса у длины запроса; отбор «debt»/«inactive», сдвиг и потолок страницы. Раньше учебный
// бэкенд отдавал всех без страниц и отбора, а сервер на пустом запросе — []: демо и тесты были
// зелёные, а настоящий экран «Клиенты» пустой (приёмка 30.09.2026).
function matchingPlayers(query: string | null, includeInactive: boolean): MockPlayer[] {
  const q = (query ?? '').trim().toLowerCase();
  // Телефон ищут, только если набрано похожее на номер (≥3 цифр и без букв) — как PhoneQuery на сервере.
  const digits = /\p{L}/u.test(q) ? '' : q.replace(/\D/g, '');
  return players().filter((p) => {
    if (!includeInactive && !p.isActive) return false;
    if (!q) return true;
    return p.displayName.toLowerCase().includes(q)
      || (digits.length >= 3 && p.phoneNumber.replace(/\D/g, '').includes(digits));
  });
}

function filterPlayers(params: URLSearchParams): MockPlayer[] {
  const segment = params.get('segment');
  const includeInactive = params.get('includeInactive') === 'true' || segment === 'inactive';
  const limit = Math.min(Math.max(Number(params.get('limit') ?? 20) || 20, 1), 100);
  const offset = Math.max(Number(params.get('offset') ?? 0) || 0, 0);
  return matchingPlayers(params.get('query'), includeInactive)
    .filter((p) => segment === 'inactive' ? !p.isActive : segment === 'debt' ? p.debtBalanceMinorUnits > 0 : true)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru'))
    .slice(offset, offset + limit);
}

// Итоги по всем подходящим под запрос (а не по странице) — как GetPlayersSummaryAsync.
function playersSummary(query: string | null) {
  const all = matchingPlayers(query, true);
  return {
    totalCount: all.length,
    debtorCount: all.filter((p) => p.debtBalanceMinorUnits > 0).length,
    inactiveCount: all.filter((p) => !p.isActive).length,
    walletTotalMinorUnits: all.reduce((sum, p) => sum + Math.max(0, p.walletBalanceMinorUnits), 0),
    debtTotalMinorUnits: all.reduce((sum, p) => sum + Math.max(0, p.debtBalanceMinorUnits), 0)
  };
}

// Длинный детерминированный журнал операций первого клиента для превью пагинации/фильтра: 48 записей
// разных типов за вчерашний день. У остальных история своя и короткая.
function ledgerEntry(playerAccountId: string, ledgerEntryId: string, entryType: string, accountType: string, amountMinor: number, description: string, reason: string, createdAtUtc: string, reversesLedgerEntryId: string | null = null): Record<string, unknown> {
  return {
    ledgerEntryId, organizationId: ORG, branchId: BRANCH, playerAccountId, sessionId: null, playerPackageId: null,
    entryType, accountType, amount: money(amountMinor), quantitySeconds: 0, description, reason,
    reversesLedgerEntryId, createdByStaffUserId: REPORT_STAFF, createdAtUtc
  };
}

function ledgerLog(): Array<Record<string, unknown>> {
  const day = localDay(1);
  // Курируемый цикл типов, чтобы фильтр-чипы давали непустые наборы.
  const cycle: Array<{ type: string; account: string; amount: number; description: string; reason: string }> = [
    { type: 'top_up', account: 'wallet', amount: 50000, description: 'Пополнение кошелька', reason: 'Касса' },
    { type: 'gameplay_charge', account: 'wallet', amount: -12000, description: 'Списание за игру', reason: 'Сессия PC-03' },
    { type: 'package_purchase', account: 'wallet', amount: -25000, description: 'Покупка пакета «Ночной 5ч»', reason: 'Пакет' },
    { type: 'debt_payment', account: 'debt', amount: -3500, description: 'Погашение долга', reason: 'Касса' },
    { type: 'refund', account: 'wallet', amount: -5000, description: 'Возврат операции', reason: 'Ошибочное списание' },
    { type: 'manual_correction', account: 'wallet', amount: 2000, description: 'Ручная корректировка', reason: 'Сверка кассы' }
  ];
  return Array.from({ length: 48 }, (_, i) => {
    const spec = cycle[i % cycle.length];
    // Время убывает с ростом i: самые свежие записи — с меньшим i (час 23 → вниз).
    const totalMinutes = 23 * 60 - i * 17;
    const hh = String(Math.max(0, Math.floor(totalMinutes / 60))).padStart(2, '0');
    const mm = String(((totalMinutes % 60) + 60) % 60).padStart(2, '0');
    return ledgerEntry('pl-1', `le-${String(i + 1).padStart(3, '0')}`, spec.type, spec.account, spec.amount, spec.description, spec.reason,
      `${day}T${hh}:${mm}:00Z`, spec.type === 'refund' ? 'le-001' : null);
  }); // уже newest-first (i=0 — самая свежая)
}

/** История клиента, из которой складывается его баланс и долг из списка. */
function ledgerOf(player: MockPlayer): Array<Record<string, unknown>> {
  if (player.playerAccountId === 'pl-1') return ledgerLog();
  const id = player.playerAccountId;
  const entries: Array<Record<string, unknown>> = [];
  if (player.debtBalanceMinorUnits > 0) {
    entries.push(ledgerEntry(id, `le-${id}-debt`, 'gameplay_charge', 'debt', player.debtBalanceMinorUnits, 'Игра в долг', 'Сессия PC-07', daysAgoUtc(3)));
  }
  if (player.walletBalanceMinorUnits > 0) {
    entries.push(
      ledgerEntry(id, `le-${id}-play`, 'gameplay_charge', 'wallet', -4800, 'Списание за игру', 'Сессия PC-02', daysAgoUtc(1)),
      ledgerEntry(id, `le-${id}-top`, 'top_up', 'wallet', player.walletBalanceMinorUnits + 4800, 'Пополнение кошелька', 'Касса', daysAgoUtc(2))
    );
  }
  return entries;
}

// Мутируемое хранилище журнала для превью: write-действия добавляют сюда записи. Лениво собирается
// из историй всех клиентов.
let mutableLedger: Array<Record<string, unknown>> | null = null;
function ledger(): Array<Record<string, unknown>> {
  mutableLedger ??= players().flatMap(ledgerOf);
  return mutableLedger;
}
let nextLedgerSeq = 1000;

/** Запись в журнале и тот же сдвиг в строке клиента: список, карточка и история не расходятся. */
function postLedger(playerAccountId: string, entryType: string, accountType: string, amountMinor: number, description: string, reason: string, reverses: string | null = null): Record<string, unknown> {
  const entry = ledgerEntry(playerAccountId, `le-n${nextLedgerSeq++}`, entryType, accountType, amountMinor, description, reason, minutesAgoUtc(0), reverses);
  ledger().unshift(entry);
  const player = players().find((item) => item.playerAccountId === playerAccountId);
  if (player) {
    if (accountType === 'debt') player.debtBalanceMinorUnits = Math.max(0, player.debtBalanceMinorUnits + amountMinor);
    else player.walletBalanceMinorUnits += amountMinor;
  }
  return entry;
}

// Keyset-страница для /ledger: фильтр по entryType/accountType, курсор по индексу записи в журнале.
// Курсор = base64(`${index}`) — простой и детерминированный (на бэке курсор иной, но клиенту он
// непрозрачен, важна лишь корректность «следующей страницы»).
function ledgerPage(playerAccountId: string, searchParams: URLSearchParams): { items: Array<Record<string, unknown>>; nextCursor: string | null } {
  const entryType = searchParams.get('entryType');
  const accountType = searchParams.get('accountType');
  const before = searchParams.get('before');
  const limit = Math.min(Math.max(Number.parseInt(searchParams.get('limit') ?? '50', 10) || 50, 1), 100);

  let all = ledger().filter((e) => e.playerAccountId === playerAccountId);
  if (entryType) all = all.filter((e) => e.entryType === entryType);
  if (accountType) all = all.filter((e) => e.accountType === accountType);

  let start = 0;
  if (before) {
    try {
      const decoded = Number.parseInt(atob(before), 10);
      if (Number.isFinite(decoded)) start = decoded;
    } catch { start = 0; }
  }

  const items = all.slice(start, start + limit);
  const nextIndex = start + limit;
  const nextCursor = nextIndex < all.length ? btoa(String(nextIndex)) : null;
  return { items, nextCursor };
}

function walletSummary(playerAccountId: string) {
  const player = players().find((item) => item.playerAccountId === playerAccountId);
  return {
    playerAccountId,
    walletBalance: money(player?.walletBalanceMinorUnits ?? 0),
    heldBalance: money(playerAccountId === 'pl-1' ? 6000 : 0),
    debtBalance: money(player?.debtBalanceMinorUnits ?? 0),
    recentEntries: ledger().filter((e) => e.playerAccountId === playerAccountId).slice(0, 5)
  };
}

/** Клиент из адреса вида …/players/{id}/что-то. */
const playerIdIn = (pathname: string) => pathname.match(/\/players\/([^/]+)\//)?.[1] ?? '';

function playerPackages() {
  return [
    { playerPackageId: 'pp-1', name: 'Ночной 5ч', purchasedPrice: money(25000), includedSeconds: 18000, bonusSeconds: 1800, remainingIncludedSeconds: 9000, remainingBonusSeconds: 1800, purchasedAtUtc: minutesAgoUtc(1440), expiresAtUtc: minutesAgoUtc(1440 - 30 * 24 * 60) }
  ];
}

// Массовая бронь в превью: эхо успешного результата по seatId из тела (без конфликтов).
function groupReservationResult(init?: RequestInit): unknown {
  let req: Record<string, unknown> = {};
  try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
  const seatIds = Array.isArray(req.seatIds) ? (req.seatIds as string[]) : [];
  const startsAtUtc = typeof req.startsAtUtc === 'string' ? req.startsAtUtc : todayAtUtc(12);
  const groupId = 'grp-preview';
  const reservations = seatIds.map((seatId, i) => ({
    reservationId: `grp-${i}`, organizationId: ORG, branchId: BRANCH, reservationGroupId: groupId,
    playerAccountId: (req.playerAccountId as string | null) ?? null, seatId, seatName: '', zoneName: '',
    customerName: (req.customerName as string) ?? 'Группа', phoneNumber: (req.phoneNumber as string | null) ?? null,
    startsAtUtc, endsAtUtc: startsAtUtc, durationMinutes: (req.durationMinutes as number) ?? 60,
    state: 'confirmed', source: (req.source as string) ?? 'operator', note: (req.note as string) ?? '',
    createdAtUtc: startsAtUtc, updatedAtUtc: startsAtUtc, cancelledAtUtc: null, cancelReason: '',
    version: 1, startedSessionId: null
  }));
  return { reservationGroupId: groupId, reservations, conflicts: [] };
}

let previewHardwareAccepted = false;

const previewReviews: BranchReviewDto[] = [
  { reviewId: 'preview-review-1', playerAccountId: 'p1', authorName: 'Азиз К.', rating: 5, comment: 'Мощные ПК, тишина, администратор помог с Steam.', createdAtUtc: '2026-09-24T21:10:00Z', sessionId: 's1', seatName: 'PC-04' },
  { reviewId: 'preview-review-2', playerAccountId: 'p2', authorName: 'Мадина С.', rating: 4, comment: null, createdAtUtc: '2026-09-24T19:40:00Z', sessionId: 's2', seatName: 'VIP-01' },
  { reviewId: 'preview-review-3', playerAccountId: 'p3', authorName: 'Гость', rating: 2, comment: 'Мышь на PC-07 липкая, наушники шумят.', createdAtUtc: '2026-09-23T23:05:00Z', sessionId: 's3', seatName: 'PC-07' },
  { reviewId: 'preview-review-4', playerAccountId: 'p4', authorName: 'Фарход', rating: 5, comment: 'Лучший клуб в районе.', createdAtUtc: '2026-09-22T17:15:00Z', sessionId: 's4', seatName: 'PC-01', reply: 'Спасибо, Фарход! Ждём на турнир в субботу.', repliedAtUtc: '2026-09-23T10:00:00Z' }
];

const previewCatalogGames: CatalogGameDto[] = [
  { catalogGameId: 'preview-catalog-cs2', name: 'Counter-Strike 2', description: null, genre: 'Шутер', minAge: 16, launchKind: 'steam', launchTarget: '730', coverUrl: null, isPublished: true, updatedAtUtc: '2026-09-20T12:00:00Z', hasAntiCheat: true, inGameAccess: InGameAccessNames.Auto },
  { catalogGameId: 'preview-catalog-dota', name: 'Dota 2', description: null, genre: 'MOBA', minAge: 12, launchKind: 'steam', launchTarget: '570', coverUrl: null, isPublished: true, updatedAtUtc: '2026-09-20T12:00:00Z', hasAntiCheat: true, inGameAccess: InGameAccessNames.Auto },
  { catalogGameId: 'preview-catalog-valorant', name: 'Valorant', description: null, genre: 'Шутер', minAge: 16, launchKind: 'riot', launchTarget: 'valorant', coverUrl: null, isPublished: true, updatedAtUtc: '2026-09-20T12:00:00Z', hasAntiCheat: true, inGameAccess: InGameAccessNames.Auto },
  { catalogGameId: 'preview-catalog-generals', name: 'Command & Conquer: Generals', description: null, genre: 'Стратегия', minAge: 12, launchKind: 'exe', launchTarget: 'C:\\Games\\Generals\\generals.exe', coverUrl: null, isPublished: true, updatedAtUtc: '2026-09-20T12:00:00Z', hasAntiCheat: false, inGameAccess: InGameAccessNames.Auto }
];

function isPreviewInGameAccess(value: unknown): boolean {
  return value === undefined || (Object.values(InGameAccessNames) as unknown[]).includes(value);
}

// Как сервер: у игры из каталога античит каталожный, а auto берёт выбор каталога; режим решает одно правило.
function withPreviewAccess(game: BranchGameDto): BranchGameDto {
  const catalog = previewCatalogGames.find((item) => item.catalogGameId === game.catalogGameId);
  const hasAntiCheat = catalog ? (catalog.hasAntiCheat ?? false) : (game.hasAntiCheat ?? false);
  const chosen = game.inGameAccess ?? InGameAccessNames.Auto;
  const requested = chosen === InGameAccessNames.Auto && catalog ? (catalog.inGameAccess ?? InGameAccessNames.Auto) : chosen;
  return { ...game, hasAntiCheat, inGameAccess: chosen, effectiveInGameAccess: resolveInGameAccess(game.launchKind, hasAntiCheat, requested) };
}

let previewBranchGames: BranchGameDto[] = [
  { branchGameId: 'preview-game-1', catalogGameId: 'preview-catalog-dota', name: 'Dota 2', genre: 'MOBA', minAge: 12, coverUrl: null, launchKind: 'steam', launchTarget: '570', executablePath: null, arguments: null, availableWithoutSession: false, isEnabled: true, sortOrder: 0, hasAntiCheat: true, inGameAccess: InGameAccessNames.Auto, effectiveInGameAccess: InGameAccessNames.SteamOverlay },
  { branchGameId: 'preview-game-2', catalogGameId: null, name: 'Steam', genre: null, minAge: null, coverUrl: null, launchKind: 'exe', launchTarget: null, executablePath: 'C:\\Program Files (x86)\\Steam\\steam.exe', arguments: null, availableWithoutSession: true, isEnabled: true, sortOrder: 1, hasAntiCheat: false, inGameAccess: InGameAccessNames.Auto, effectiveInGameAccess: InGameAccessNames.ClubOverlay }
];

const previewOwnerBranches = [
  { branchId: BRANCH, name: 'Центр' },
  { branchId: '5b6f3c1e-8a2d-4f0b-9c7e-1d2a3b4c5d6e', name: 'Сино' }
];

let previewInstallCodes = [
  {
    installCodeId: 'preview-install-code-0',
    branchId: BRANCH,
    code: null as string | null,
    createdAtUtc: new Date(Date.now() - 3_600_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    maxDevices: 30,
    usedDevices: 12
  }
];

// Вход в превью. Любой номер входит по любому ПИН-коду, кроме двух, показывающих другие ветки:
// 93 000 00 00 — новый сотрудник (код первого входа 123456), 93 000 00 01 — номер нигде не заведён.
// ПИН-код 000000 показывает отказ, 999999 — запертый после промахов вход.
const PREVIEW_NEW_STAFF_PHONE = '992930000000';
const PREVIEW_UNKNOWN_PHONE = '992930000001';
const PREVIEW_FIRST_SIGN_IN_CODE = '123456';

function previewSignIn(pathname: string, method: string, init?: RequestInit): Response | null {
  if (method !== 'POST') return null;
  let req: Record<string, unknown> = {};
  try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
  const phone = typeof req.phoneNumber === 'string' ? req.phoneNumber : '';
  if (pathname.endsWith('/auth/staff/next-step')) {
    const step = phone === PREVIEW_NEW_STAFF_PHONE ? 'invite-code' : phone === PREVIEW_UNKNOWN_PHONE ? 'unknown' : 'pin';
    return json({ step });
  }
  if (pathname.endsWith('/staff/invites/check') || pathname.endsWith('/staff/invites/accept')) {
    if (req.code !== PREVIEW_FIRST_SIGN_IN_CODE) {
      return new Response(JSON.stringify({ error: 'invalid_code', remainingAttempts: 2 }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    return pathname.endsWith('/check')
      ? noContent()
      : json({ organizationId: ORG, userName: phone, signIn: createMockSession({ withoutBranch: PREVIEW_WITHOUT_BRANCH }) });
  }
  if (pathname.endsWith('/auth/staff/sign-in-by-phone') || pathname.endsWith('/auth/staff/sign-in-by-login')) {
    if (req.password === '000000') return new Response(null, { status: 401 });
    if (req.password === '999999') return jsonError(429, StaffAuthErrorCodeNames.TooManyPasswordAttempts, 'Too many failed password attempts.');
    return json(createMockSession({ withoutBranch: PREVIEW_WITHOUT_BRANCH }));
  }
  return null;
}

// «Ждут первого входа» в превью: один живой код и один истёкший.
let previewInvites = [
  {
    staffInviteId: 'preview-invite-1', userName: '992930000010', displayName: 'Фарход', phoneNumber: '+992930000010', email: null,
    roleNames: ['operator'], createdAtUtc: '2026-09-25T08:00:00Z', expiresAtUtc: '2026-09-26T08:00:00Z', attemptsLeft: 3, status: 'pending'
  },
  {
    staffInviteId: 'preview-invite-2', userName: '992930000011', displayName: 'Нигора', phoneNumber: '+992930000011', email: null,
    roleNames: ['shift_supervisor'], createdAtUtc: '2026-09-22T08:00:00Z', expiresAtUtc: '2026-09-23T08:00:00Z', attemptsLeft: 3, status: 'expired'
  }
];

// Команды ПК: сервер ставит их в очередь, агент исполняет, а результат приходит событием. В демо ПК
// отвечают сразу — команда меняет место на карте и сообщает «выполнена».
const previewCommandTypes = new Map<string, string>();
function applyPreviewDeviceCommand(seat: ReturnType<typeof floorMap>['seats'][number], type: string): void {
  switch (type) {
    case DeviceCommandTypeNames.Lock:
      Object.assign(seat, { isDeviceLocked: true });
      break;
    case DeviceCommandTypeNames.Unlock:
      Object.assign(seat, { isDeviceLocked: false });
      break;
    case DeviceCommandTypeNames.Wake:
      Object.assign(seat, { isDeviceOnline: true, lastHeartbeatAtUtc: new Date().toISOString(), ...(seat.state === seatStates.Offline ? { state: seatStates.Free } : {}) });
      break;
    case DeviceCommandTypeNames.Reboot:
      Object.assign(seat, { lastFailedCommandType: undefined });
      break;
    case DeviceCommandTypeNames.Shutdown:
      Object.assign(seat, { isDeviceOnline: false, state: seatStates.Offline });
      break;
    case DeviceCommandTypeNames.MaintenanceOn:
      Object.assign(seat, { state: seatStates.Maintenance, maintenanceSinceUtc: new Date().toISOString(), isDeviceLocked: false });
      break;
    case DeviceCommandTypeNames.MaintenanceOff:
      Object.assign(seat, { state: seatStates.Free, maintenanceSinceUtc: undefined, isDeviceOnline: true, isDeviceLocked: true, lastHeartbeatAtUtc: new Date().toISOString() });
      break;
    default:
      break;
  }
}

// Профиль клуба, бренд и настройки филиала: раньше GET отвечал пустым списком, и «Клуб» открывался
// формой с пустыми полями, а касса и «Новые ПК» не знали своих порогов.
let previewBranchProfile: Record<string, unknown> | null = null;
function branchProfile(): Record<string, unknown> {
  previewBranchProfile ??= {
    organizationId: ORG, branchId: BRANCH, name: 'AFK4 Dushanbe', city: 'Душанбе',
    description: 'Киберклуб в центре Душанбе: двенадцать игровых ПК в трёх залах, VIP-зал и бар у стойки.',
    address: 'ул. Рудаки, 25', phone: '+992 90 000 00 00', telegram: '@afk4dushanbe', website: 'afk4.net', instagram: '@afk4.dushanbe',
    logoUrl: null, logoMediaId: null, coverImageUrl: null, coverMediaId: null, photos: [],
    latitude: 38.5598, longitude: 68.787, timeZone: 'Asia/Dushanbe', locale: 'ru',
    workingHours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '10:00', closeTime: '22:00' })),
    createdAtUtc: daysAgoUtc(120)
  };
  return previewBranchProfile;
}
let previewBranding: Record<string, unknown> = { organizationId: ORG, name: 'AFK4 Dushanbe', logoUrl: null, accentColor: '#2cc592' };
let previewBranchSettings: Record<string, unknown> = { organizationId: ORG, branchId: BRANCH, requireManualDeviceApproval: false, preferredLocale: 'ru', shiftDiscrepancyToleranceMinorUnits: 500 };
let previewUpdateWindow: Record<string, unknown> = { organizationId: ORG, branchId: BRANCH, maintenanceWindowStart: '04:00', maintenanceWindowEnd: '06:00', timeZone: 'Asia/Dushanbe' };
let previewDcConfig: Record<string, unknown> = { cardSet: true, cardLast4: '4417', commentTemplate: 'AFK4 {code}', isActive: true };

function inDaysUtc(days: number, hour: number): string {
  const d = new Date(Date.now() + days * 24 * 3600 * 1000);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
// События клуба: одно опубликовано и с записавшимися, одно — черновик; создание, публикация и отмена
// держатся до перезагрузки.
let previewTournaments: Array<Record<string, unknown>> = [
  { tournamentId: 'tr-1', branchId: BRANCH, title: 'Кубок зала', description: 'Пять на пять, сетка на выбывание. Призы от клуба и пицца в перерывах.', discipline: 'Dota 2', startsAtUtc: inDaysUtc(2, 18), entryFee: money(5000), capacity: 10, state: 'published', registeredCount: 6, createdAtUtc: daysAgoUtc(4), updatedAtUtc: daysAgoUtc(3), cancelledAtUtc: null, cancelReason: '' },
  { tournamentId: 'tr-2', branchId: BRANCH, title: 'Ночь CS2', description: 'С 22:00 до утра: турнир на пять команд.', discipline: 'Counter-Strike 2', startsAtUtc: inDaysUtc(5, 22), entryFee: money(3000), capacity: 20, state: 'draft', registeredCount: 0, createdAtUtc: daysAgoUtc(1), updatedAtUtc: daysAgoUtc(1), cancelledAtUtc: null, cancelReason: '' }
];
// Письма с отчётами: один ежедневный уже настроен.
let previewReportSchedules: Array<Record<string, unknown>> = [
  { reportScheduleId: 'rs-1', organizationId: ORG, branchId: BRANCH, reportType: 'sales', frequency: 'daily', isActive: true, nextRunUtc: inDaysUtc(1, 6), lastRunUtc: inDaysUtc(0, 6), createdAtUtc: daysAgoUtc(30) }
];

function readJsonBody(init?: RequestInit): Record<string, unknown> {
  try { return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { return {}; }
}

// Ответы демо, у которых есть своя жизнь после первого запроса; null — не мой адрес.
function previewExtras(url: URL, method: string, init?: RequestInit): Response | null {
  const path = url.pathname;
  const deviceCommand = path.match(/\/devices\/([^/]+)\/commands(?:\/([^/]+)\/status)?$/);
  if (deviceCommand && method === 'POST' && deviceCommand[2] === undefined) {
    const request = readJsonBody(init) as { type?: string; payload?: Record<string, string> };
    const type = request.type ?? 'command';
    const seat = currentPreviewFloorMap().seats.find((item) => item.deviceId === deviceCommand[1]);
    if (!seat) return jsonError(404, 'device_not_found', 'Device was not found.');
    // Чужую игру не выключают, не перезагружают и не уводят в обслуживание (DeviceCommandPolicy.NeedsFreeDevice).
    const needsFreeDevice: string[] = [DeviceCommandTypeNames.Reboot, DeviceCommandTypeNames.Shutdown, DeviceCommandTypeNames.MaintenanceOn];
    if (needsFreeDevice.includes(type) && seat.activeSessionId) {
      return jsonError(409, DeviceCommandErrorCodeNames.ActiveSession, 'Device has an active, paused, or ending session.');
    }
    applyPreviewDeviceCommand(seat, type);
    const commandId = crypto.randomUUID();
    previewCommandTypes.set(commandId, type);
    // ПК отвечает через долю секунды: карта перечитается и покажет новое положение места.
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(previewDeviceCommandResultEventName, {
      detail: { organizationId: ORG, branchId: BRANCH, deviceId: deviceCommand[1], commandId, status: 'completed', message: '', observedAtUtc: new Date().toISOString(), outcome: 'succeeded' }
    })), 500);
    return json({ commandId, type, createdAtUtc: new Date().toISOString(), payload: request.payload ?? {} });
  }
  if (deviceCommand && deviceCommand[2] !== undefined && method === 'GET') {
    const type = previewCommandTypes.get(deviceCommand[2]) ?? 'command';
    const now = new Date().toISOString();
    return json({
      deviceId: deviceCommand[1], commandId: deviceCommand[2], type, status: 'completed',
      message: type === 'lock' ? 'Agent accepted lock' : type === 'unlock' ? 'Agent accepted unlock' : null,
      createdAtUtc: now, updatedAtUtc: now, outcome: 'succeeded'
    });
  }
  if (path.endsWith('/profile') && /\/branches\/[^/]+\/profile$/.test(path)) {
    if (method === 'GET') return json(branchProfile());
    if (method === 'PATCH') {
      const { organizationId: _organization, ...changes } = readJsonBody(init);
      previewBranchProfile = { ...branchProfile(), ...changes };
      return json(previewBranchProfile);
    }
  }
  if (path.endsWith('/branding') && /\/organizations\/[^/]+\/branding$/.test(path)) {
    if (method === 'GET') return json(previewBranding);
    if (method === 'PATCH') {
      previewBranding = { ...previewBranding, ...readJsonBody(init) };
      return json(previewBranding);
    }
  }
  if (/\/branches\/[^/]+\/settings$/.test(path)) {
    if (method === 'GET') return json(previewBranchSettings);
    if (method === 'PUT') {
      const { organizationId: _organization, ...changes } = readJsonBody(init);
      previewBranchSettings = { ...previewBranchSettings, ...changes };
      return json(previewBranchSettings);
    }
  }
  if (path.endsWith('/updates/preferences')) {
    if (method === 'GET') return json(previewUpdateWindow);
    if (method === 'PUT') {
      previewUpdateWindow = { ...previewUpdateWindow, ...readJsonBody(init) };
      return json(previewUpdateWindow);
    }
  }
  if (path.endsWith('/payments/dc-config')) {
    if (method === 'GET') return json(previewDcConfig);
    if (method === 'POST') {
      const request = readJsonBody(init) as { cardNumber?: string; commentTemplate?: string; isActive?: boolean };
      const digits = String(request.cardNumber ?? '').replace(/\D/g, '');
      previewDcConfig = {
        cardSet: digits.length > 0 || previewDcConfig.cardSet === true,
        cardLast4: digits.length >= 4 ? digits.slice(-4) : previewDcConfig.cardLast4,
        commentTemplate: request.commentTemplate ?? previewDcConfig.commentTemplate,
        isActive: request.isActive ?? previewDcConfig.isActive
      };
      return json(previewDcConfig);
    }
  }
  if (/\/branches\/[^/]+\/tournaments$/.test(path) && method === 'GET') return json(previewTournaments);
  if (/\/tournaments$/.test(path) && method === 'POST') {
    const request = readJsonBody(init);
    const created = {
      tournamentId: `tr-${previewTournaments.length + 1}`, branchId: BRANCH, title: String(request.title ?? ''), description: String(request.description ?? ''),
      discipline: String(request.discipline ?? ''), startsAtUtc: String(request.startsAtUtc ?? inDaysUtc(7, 18)),
      entryFee: money(Number(request.entryFeeMinorUnits ?? 0)), capacity: Number(request.capacity ?? 0), state: 'draft', registeredCount: 0,
      createdAtUtc: new Date().toISOString(), updatedAtUtc: new Date().toISOString(), cancelledAtUtc: null, cancelReason: ''
    };
    previewTournaments = [...previewTournaments, created];
    return json(created);
  }
  const tournamentAction = path.match(/\/tournaments\/([^/]+)(?:\/(publish|cancel))?$/);
  if (tournamentAction && (method === 'POST' || method === 'PATCH')) {
    const current = previewTournaments.find((item) => item.tournamentId === tournamentAction[1]);
    if (!current) return jsonError(404, 'tournament_not_found', 'Tournament was not found.');
    const request = readJsonBody(init);
    const updated: Record<string, unknown> = { ...current, updatedAtUtc: new Date().toISOString() };
    if (tournamentAction[2] === 'publish') updated.state = 'published';
    else if (tournamentAction[2] === 'cancel') Object.assign(updated, { state: 'cancelled', cancelledAtUtc: new Date().toISOString(), cancelReason: String(request.reason ?? '') });
    else {
      for (const key of ['title', 'description', 'discipline', 'startsAtUtc', 'capacity'] as const) {
        if (request[key] !== undefined && request[key] !== null) updated[key] = request[key];
      }
      if (typeof request.entryFeeMinorUnits === 'number') updated.entryFee = money(request.entryFeeMinorUnits);
    }
    previewTournaments = previewTournaments.map((item) => (item.tournamentId === current.tournamentId ? updated : item));
    return json(updated);
  }
  const schedules = path.match(/\/branches\/[^/]+\/report-schedules(?:\/([^/]+))?$/);
  if (schedules) {
    if (method === 'GET' && schedules[1] === undefined) return json(previewReportSchedules);
    if (method === 'POST' && schedules[1] === undefined) {
      const request = readJsonBody(init);
      const created = {
        reportScheduleId: `rs-${previewReportSchedules.length + 1}`, organizationId: ORG, branchId: BRANCH,
        reportType: String(request.reportType ?? ''), frequency: String(request.frequency ?? 'daily'), isActive: true,
        nextRunUtc: inDaysUtc(1, 6), lastRunUtc: null, createdAtUtc: new Date().toISOString()
      };
      previewReportSchedules = [...previewReportSchedules, created];
      return json(created);
    }
    if (method === 'PATCH' && schedules[1] !== undefined) {
      const changes = readJsonBody(init);
      previewReportSchedules = previewReportSchedules.map((item) => (item.reportScheduleId === schedules[1] ? { ...item, ...changes } : item));
      return json(previewReportSchedules.find((item) => item.reportScheduleId === schedules[1]) ?? {});
    }
    if (method === 'DELETE' && schedules[1] !== undefined) {
      previewReportSchedules = previewReportSchedules.filter((item) => item.reportScheduleId !== schedules[1]);
      return json({ message: 'deleted' });
    }
  }
  return null;
}

export async function devMockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const method = init?.method ?? 'GET';
  const revokeInvite = url.pathname.match(/\/staff\/invites\/([^/]+)$/);
  if (revokeInvite && method === 'DELETE') {
    previewInvites = previewInvites.filter((invite) => invite.staffInviteId !== revokeInvite[1]);
    return noContent();
  }
  const signIn = previewSignIn(url.pathname, method, init);
  if (signIn !== null) {
    return signIn;
  }
  if (url.pathname.endsWith('/players') && method === 'GET') {
    return json(filterPlayers(url.searchParams));
  }
  if (url.pathname.endsWith('/players/summary') && method === 'GET') {
    return json(playersSummary(url.searchParams.get('query')));
  }
  if (url.pathname.endsWith('/reservations/group') && method === 'POST') {
    return json(groupReservationResult(init));
  }
  const reservationStartMatch = url.pathname.match(/\/reservations\/([^/]+)\/start-session$/);
  if (reservationStartMatch !== null && method === 'POST') {
    let request: Record<string, unknown> = {};
    try { request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { request = {}; }
    const reservationId = decodeURIComponent(reservationStartMatch[1]);
    const reservation = currentPreviewReservations().find((item) => item.reservationId === reservationId);
    if (reservation === undefined) {
      return jsonError(404, ReservationErrorCodeNames.NotFound, 'Reservation was not found.');
    }

    const currentVersion = reservation.version;
    if (request.organizationId !== ORG) {
      return jsonError(400, 'organization_mismatch', 'Organization does not match the preview organization.', currentVersion);
    }

    const idempotencyKey = typeof request.idempotencyKey === 'string' ? request.idempotencyKey.trim() : '';
    if (idempotencyKey.length === 0) {
      return jsonError(400, 'idempotency_key_required', 'Idempotency key is required.', currentVersion);
    }

    const identity = JSON.stringify({
      reservationId,
      organizationId: request.organizationId,
      expectedVersion: request.expectedVersion,
      tariffRuleVersionId: request.tariffRuleVersionId,
      durationMode: request.durationMode ?? 'open',
      durationMinutes: request.durationMinutes ?? null,
      billingMode: request.billingMode ?? '',
      tariffVersionId: request.tariffVersionId ?? null,
      playerPackageId: request.playerPackageId ?? null,
      isComp: request.isComp ?? false,
      compReason: request.compReason ?? null
    });
    const scopedIdempotencyKey = `${reservationId}:${idempotencyKey}`;
    const replay = previewReservationStarts.get(scopedIdempotencyKey);
    if (replay !== undefined) {
      return replay.identity === identity
        ? json(structuredClone(replay.response))
        : jsonError(409, DeviceCommandErrorCodeNames.IdempotencyConflict, 'Idempotency key was used for another request.', currentVersion);
    }

    if (request.expectedVersion !== currentVersion) {
      return jsonError(409, 'version_conflict', 'Reservation changed since it was loaded.', currentVersion);
    }
    if (reservation.startedSessionId !== null || reservation.state === ReservationStateNames.Seated) {
      return jsonError(409, ReservationErrorCodeNames.AlreadyStarted, 'Reservation already started a session.', currentVersion);
    }
    if (reservation.state !== ReservationStateNames.Confirmed) {
      return jsonError(409, ReservationErrorCodeNames.ConfirmationRequired, 'Reservation must be confirmed.', currentVersion);
    }

    const seat = currentPreviewFloorMap().seats.find((item) => item.seatId === reservation.seatId);
    if (seat === undefined || seat.state !== seatStates.Free) {
      return jsonError(409, SessionErrorCodeNames.SeatUnavailable, 'Reserved seat is not ready.', currentVersion);
    }

    const isOpenTab = request.durationMode === 'open';
    const refused = chargeSession({ ...request, playerAccountId: reservation.playerAccountId }, isOpenTab ? 0 : Number(request.durationMinutes ?? 60));
    if (refused !== null) return refused;
    const sessionId = `preview-reservation-session-${previewSessionSequence++}`;
    seat.state = seatStates.Active;
    seat.activeSessionId = sessionId;
    seat.sessionStartedAtUtc = new Date().toISOString();
    seat.playerDisplayName = reservation.customerName;
    seat.tariffName = 'Почасовой';
    seat.remainingSeconds = isOpenTab ? null : Number(request.durationMinutes ?? 60) * 60;
    seat.accruedCostMinorUnits = isOpenTab ? 0 : undefined;
    seat.isDeviceLocked = false;

    reservation.state = ReservationStateNames.Seated;
    reservation.startedSessionId = sessionId;
    reservation.version += 1;
    reservation.updatedAtUtc = new Date().toISOString();
    const response = {
      reservation: structuredClone(reservation),
      session: {
        idempotencyKey,
        session: { sessionId, state: SessionStateNames.Active },
        deviceCommands: []
      }
    };
    previewReservationStarts.set(scopedIdempotencyKey, { identity, response: structuredClone(response) });
    return json(response);
  }
  if (url.pathname.endsWith('/sessions/start') && method === 'POST') {
    let request: Record<string, unknown> = {};
    try { request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { request = {}; }
    const seatId = typeof request.seatId === 'string' ? request.seatId : '';
    const seat = currentPreviewFloorMap().seats.find((item) => item.seatId === seatId);
    if (seat === undefined || seat.state !== seatStates.Free) {
      return new Response(JSON.stringify({ message: 'Preview seat is not ready.' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    }

    const isOpenTab = request.durationMode === 'open';
    // Как на сервере: гость платит наличными вперёд (prepaid_cash) — по тарифу, и названная сумма
    // должна совпасть с расчётом; открытый счёт с тарифом деньги берёт при расчёте.
    const billingMode = typeof request.billingMode === 'string' ? request.billingMode : '';
    const tariffVersionId = typeof request.tariffVersionId === 'string' ? request.tariffVersionId : null;
    const tariffName = tariffVersionId === null ? undefined : tariffOptions().find((item) => item.tariffVersionId === tariffVersionId)?.name;
    if (billingMode === BillingModeNames.PrepaidCash) {
      if (request.playerAccountId) {
        return jsonError(400, SessionErrorCodeNames.CashBillingGuestOnly, 'Cash billing is for a guest without an account.');
      }
      const price = previewTariffPrice(tariffVersionId, Number(request.durationMinutes ?? 0));
      if (price === null) {
        return jsonError(400, '', 'Tariff version id is required for tariff billing.');
      }
      if (typeof request.expectedChargeMinorUnits === 'number' && request.expectedChargeMinorUnits !== price) {
        return jsonError(409, SessionErrorCodeNames.PriceChanged, 'The price changed since it was quoted; quote it again.');
      }
      shiftMoney().time += price;
      takeCash(price);
    }
    const refused = chargeSession(request, Number(request.durationMode === 'open' ? 0 : request.durationMinutes ?? 0));
    if (refused !== null) return refused;
    const sessionId = `preview-session-${previewSessionSequence++}`;
    if (tariffVersionId !== null && (billingMode === BillingModeNames.PrepaidCash || (billingMode === '' && tariffName !== undefined))) {
      previewSessionTariffs.set(sessionId, { tariffVersionId, billingMode });
    }
    Object.assign(seat, { sessionBillingMode: billingMode === '' ? null : billingMode });
    seat.state = seatStates.Active;
    seat.activeSessionId = sessionId;
    seat.sessionStartedAtUtc = new Date().toISOString();
    seat.playerDisplayName = undefined;
    seat.tariffName = tariffName ?? 'Почасовой';
    seat.remainingSeconds = isOpenTab ? null : Number(request.durationMinutes ?? 60) * 60;
    seat.accruedCostMinorUnits = isOpenTab ? 0 : undefined;
    seat.isDeviceLocked = false;

    return json({
      idempotencyKey: typeof request.idempotencyKey === 'string' ? request.idempotencyKey : 'preview-session-start',
      session: { sessionId, state: SessionStateNames.Active },
      deviceCommands: []
    });
  }
  // Остальная жизнь сессии на карте: без неё в демо «Завершить», «+15 мин» и «Перенос» молча
  // соглашались и ничего не меняли. Сервер закрыл бы сессию после ответа ПК — здесь сразу.
  const sessionActionMatch = url.pathname.match(/\/sessions\/([^/]+)\/(end|extend|transfer|checkout|pause|resume)$/);
  if (sessionActionMatch && method === 'POST') {
    const [, sessionId, action] = sessionActionMatch;
    let request: Record<string, unknown> = {};
    try { request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { request = {}; }
    const seats = currentPreviewFloorMap().seats;
    const seat = seats.find((item) => item.activeSessionId === sessionId);
    if (seat === undefined) {
      // Расчёт сессии не с карты (например, из истории) превью всегда принимало — так и оставлено.
      if (action === 'checkout') return json(checkoutResult(init));
      return jsonError(409, endedSessionCodes[action as keyof typeof endedSessionCodes], 'The session has already ended.');
    }
    const acknowledged = (state: string) => json({
      idempotencyKey: typeof request.idempotencyKey === 'string' ? request.idempotencyKey : `preview-session-${action}`,
      session: { sessionId, state },
      deviceCommands: []
    });

    if (action === 'pause' || action === 'resume') {
      // Пауза запирает ПК и останавливает счётчик; снятие — отпирает. Время на паузе не тикает.
      const paused = action === 'pause';
      // Как на сервере: ставят на паузу только идущую сессию, снимают только стоящую на паузе.
      if (seat.state !== (paused ? seatStates.Active : seatStates.Paused)) {
        return jsonError(409, paused ? SessionErrorCodeNames.NotPausable : SessionErrorCodeNames.NotResumable, 'The session is not in the right state.');
      }
      Object.assign(seat, { state: paused ? seatStates.Paused : seatStates.Active, isDeviceLocked: paused });
      return acknowledged(paused ? SessionStateNames.Paused : SessionStateNames.Active);
    }
    if (action === 'extend') {
      // Гость, заплативший наличными, доплачивает по тарифу своей сессии; названная сумма должна
      // совпасть с расчётом (как на сервере — иначе price_changed).
      const paidTariff = previewSessionTariffs.get(sessionId);
      if (paidTariff?.billingMode === BillingModeNames.PrepaidCash && typeof request.expectedChargeMinorUnits === 'number') {
        const price = previewTariffPrice(paidTariff.tariffVersionId, Number(request.additionalMinutes ?? 0), true);
        if (price !== request.expectedChargeMinorUnits) {
          return jsonError(409, SessionErrorCodeNames.PriceChanged, 'The price changed since it was quoted; quote it again.');
        }
        shiftMoney().time += request.expectedChargeMinorUnits;
        takeCash(request.expectedChargeMinorUnits);
      }
      const refused = chargeSession(request, Number(request.additionalMinutes ?? 0), true);
      if (refused !== null) return refused;
      if (seat.remainingSeconds !== null) {
        seat.remainingSeconds += Number(request.additionalMinutes ?? 0) * 60;
      }
      return acknowledged(SessionStateNames.Active);
    }
    if (action === 'transfer') {
      const target = seats.find((item) => item.seatId === request.targetSeatId);
      if (target === undefined || target.state !== seatStates.Free) {
        return jsonError(409, SessionErrorCodeNames.SeatUnavailable, 'The target seat is not free.');
      }
      Object.assign(target, {
        state: seat.state,
        activeSessionId: seat.activeSessionId,
        remainingSeconds: seat.remainingSeconds,
        playerDisplayName: seat.playerDisplayName,
        tariffName: seat.tariffName,
        sessionStartedAtUtc: seat.sessionStartedAtUtc,
        accruedCostMinorUnits: seat.accruedCostMinorUnits,
        currencyCode: seat.currencyCode,
        sessionBillingMode: (seat as { sessionBillingMode?: string | null }).sessionBillingMode ?? null,
        isDeviceLocked: false
      });
    }
    Object.assign(seat, {
      state: seatStates.Free,
      activeSessionId: null,
      remainingSeconds: null,
      playerDisplayName: undefined,
      tariffName: undefined,
      sessionStartedAtUtc: undefined,
      accruedCostMinorUnits: undefined,
      sessionBillingMode: null,
      isDeviceLocked: true
    });
    return action === 'checkout' ? json(checkoutResult(init)) : acknowledged(action === 'transfer' ? SessionStateNames.Active : SessionStateNames.Ended);
  }
  // Защита ПК в превью: помнит сохранённое и растит версию, как сервер; чужая версия — 409.
  if (url.pathname.endsWith('/settings/protection') && method === 'PUT') {
    const request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> & { expectedVersion?: number };
    if (request.expectedVersion !== previewProtection.profile.version) {
      return jsonError(409, ProtectionProfileErrorCodeNames.VersionConflict, 'The protection profile was saved by someone else.');
    }
    // Как сервер: неизвестное действие после сессии, лаунчер или группа настроек — отказ, а не тишина.
    const known = (values: unknown, allowed: readonly string[]) => values == null || (Array.isArray(values) && values.every((value) => allowed.includes(String(value))));
    if ((request.afterSessionAction !== undefined && !(Object.values(AfterSessionActionNames) as string[]).includes(String(request.afterSessionAction)))
      || !known(request.keepLauncherSignIns, Object.values(LauncherSignInNames))
      || !known(request.playerSettings, Object.values(PlayerSettingNames))) {
      return jsonError(400, ProtectionProfileErrorCodeNames.InvalidSessionPolicy, 'Unknown after-session action, launcher or player setting.');
    }
    const { organizationId: _organization, expectedVersion: _expected, ...profile } = request;
    previewProtection = {
      ...previewProtection,
      profile: { ...previewProtection.profile, ...profile, version: previewProtection.profile.version + 1 },
      updatedAtUtc: new Date().toISOString()
    } as typeof previewProtection;
    return json(previewProtection);
  }
  if (url.pathname.endsWith('/booking-settings') && method === 'PUT') {
    const request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    previewBookingSettings = {
      ...previewBookingSettings,
      ...request,
      organizationId: ORG,
      branchId: BRANCH,
      updatedAtUtc: new Date().toISOString()
    } as typeof previewBookingSettings;
    return json(previewBookingSettings);
  }
  // Репутация в сети: четыре числа и ни слова о чужих клубах — как на сервере.
  if (url.pathname.endsWith('/players/reputation/lookup') && method === 'POST') {
    const request = JSON.parse(String(init?.body ?? '{}')) as { phoneNumber?: string };
    const digits = String(request.phoneNumber ?? '').replace(/\D/g, '');
    return json({
      networkVisits: digits.endsWith('3') ? 2 : 14,
      networkNoShows: digits.endsWith('3') ? 1 : 0,
      networkBanned: false,
      calculatedAtUtc: todayAtUtc(0)
    });
  }
  if (url.pathname.endsWith('/wallet-summary') && method === 'GET') {
    return json(walletSummary(playerIdIn(url.pathname)));
  }
  if (url.pathname.includes('/players/') && url.pathname.endsWith('/packages') && method === 'GET') {
    return json(playerPackages());
  }
  if (url.pathname.includes('/players/') && url.pathname.endsWith('/ledger') && method === 'GET') {
    return json(ledgerPage(playerIdIn(url.pathname), url.searchParams));
  }
  if (url.pathname.endsWith('/packages/purchases') && method === 'POST') {
    const offer = packageOptions().find((item) => item.packageDefinitionId === readJsonBody(init).packageDefinitionId);
    const refused = offer ? chargeClient(playerIdIn(url.pathname), offer.priceMinorUnits, 'package_purchase', false, `Покупка пакета «${offer.name}»`) : null;
    if (refused !== null) return refused;
    return json(playerPackages()[0]);
  }
  // Раньше общего списка ПК: «/plan/devices» тоже кончается на «/devices».
  if (url.pathname.endsWith('/plan/devices') && method === 'GET') return json(mockPlanDevices());
  if (url.pathname.endsWith('/devices') && method === 'GET') {
    return json(previewDevices());
  }
  const renameDeviceMatch = url.pathname.match(/\/devices\/([^/]+)\/rename$/);
  if (renameDeviceMatch && method === 'POST') {
    const request = JSON.parse(String(init?.body ?? '{}')) as { displayName?: string };
    const renamed = currentPreviewFloorMap().seats.find((seat) => seat.deviceId === renameDeviceMatch[1]);
    if (renamed && request.displayName?.trim()) renamed.deviceName = request.displayName.trim();
    return json(previewDevices().find((device) => device.deviceId === renameDeviceMatch[1]) ?? {});
  }
  const removeDeviceMatch = url.pathname.match(/\/devices\/([^/]+)\/remove$/);
  if (removeDeviceMatch && method === 'POST') {
    const removed = previewDevices().find((device) => device.deviceId === removeDeviceMatch[1]) ?? {};
    const emptied = currentPreviewFloorMap().seats.find((seat) => seat.deviceId === removeDeviceMatch[1]);
    if (emptied) Object.assign(emptied, { deviceId: null, deviceName: null, state: seatStates.Offline, isDeviceOnline: false, isDeviceLocked: true, isKioskAbsent: false });
    return json(removed);
  }
  // Пополнение и погашение долга — наличные у стойки: журнал, строка клиента и ящик меняются вместе.
  const counterPayment = url.pathname.match(/\/(wallet\/top-ups|debts\/payments)$/);
  if (counterPayment && method === 'POST') {
    const playerAccountId = playerIdIn(url.pathname);
    const request = readJsonBody(init) as { amount?: { minorUnits: number }; reason?: string };
    const amount = request.amount?.minorUnits ?? 0;
    if (amount > 0) {
      const debt = counterPayment[1] === 'debts/payments';
      if (debt) postLedger(playerAccountId, 'debt_payment', 'debt', -amount, 'Погашение долга', request.reason ?? '');
      else {
        postLedger(playerAccountId, 'top_up', 'wallet', amount, 'Пополнение кошелька', request.reason ?? '');
        shiftMoney().walletTopUps += amount;
      }
      takeCash(amount);
    }
    return json(walletSummary(playerAccountId));
  }
  const cashMovement = url.pathname.match(/\/shifts\/([^/]+)\/cash-movements$/);
  if (cashMovement && method === 'POST') {
    const request = readJsonBody(init) as { movementType?: string; amount?: { minorUnits: number }; reason?: string };
    const type = request.movementType ?? 'cash_in';
    const amount = Math.abs(request.amount?.minorUnits ?? 0);
    const row = cashOperation(`co-n${nextLedgerSeq++}`, type, type === 'cash_out' ? -amount : amount, request.reason ?? '', 0, 'Администратор смены');
    shiftMoney().operations.unshift(row);
    return json({ cashMovementId: row.operationId, organizationId: ORG, branchId: BRANCH, shiftId: cashMovement[1], createdByStaffUserId: REPORT_STAFF, movementType: type, amount: money(amount), reason: row.reason, createdAtUtc: row.createdAtUtc });
  }
  // Брони с фильтром по клиенту (профиль «Клиенты» спрашивает ближайшую бронь конкретного игрока).
  // Без фильтра (экран «Брони») возвращаем весь набор. Имитирует серверный playerAccountId-фильтр.
  if (url.pathname.endsWith('/reservations') && method === 'GET') {
    const playerAccountId = url.searchParams.get('playerAccountId');
    const all = currentPreviewReservations();
    const filtered = playerAccountId ? all.filter((r) => r.playerAccountId === playerAccountId) : all;
    return json({ reservations: filtered, limit: 40 });
  }
  if (url.pathname.endsWith('/money-actions') && method === 'GET') {
    return json({ requests: previewMoneyActions });
  }
  const moneyDecisionMatch = url.pathname.match(/\/money-actions\/([^/]+)\/(approve|reject)$/);
  if (moneyDecisionMatch && method === 'POST') {
    const requestIndex = previewMoneyActions.findIndex((request) => request.moneyActionRequestId === moneyDecisionMatch[1]);
    if (requestIndex < 0) return jsonError(404, 'money_action_not_found', 'Money action request was not found.');
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { body = {}; }
    const [request] = previewMoneyActions.splice(requestIndex, 1);
    const approved = moneyDecisionMatch[2] === 'approve';
    const auditRecord = {
      auditRecordId: `audit-preview-${Date.now()}`,
      actorStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', actorDisplayName: 'Администратор смены', sourceApp: 'OrganizationAdmin',
      action: approved ? 'billing.money_action.approved' : 'billing.money_action.rejected',
      outcome: 'Succeeded', targetType: 'MoneyAction',
      targetId: request.moneyActionRequestId, amountMinorUnits: request.amountMinorUnits,
      decisionReason: typeof body.decisionReason === 'string' ? body.decisionReason : null,
      createdAtUtc: new Date().toISOString()
    };
    previewAuditRecords.unshift(auditRecord);
    return json({ request: { ...request, state: approved ? 'approved' : 'rejected' }, auditRecord });
  }
  if (url.pathname.endsWith('/audit') && method === 'GET') {
    return json(previewAudit(url.searchParams));
  }
  const extra = previewExtras(url, method, init);
  if (extra !== null) {
    return extra;
  }
  const matched = route(url.pathname, method, url.search);
  if (matched !== undefined) {
    return json(matched);
  }
  if (url.pathname.endsWith('/ledger/manual-corrections') && method === 'POST') {
    const playerAccountId = playerIdIn(url.pathname);
    const request = readJsonBody(init) as { accountType?: string; amount?: { minorUnits: number }; reason?: string };
    const accountType = request.accountType ?? 'wallet';
    const amount = request.amount?.minorUnits ?? 0;
    postLedger(playerAccountId, 'manual_correction', accountType, amount, 'Ручная корректировка', request.reason ?? '');
    // Поправка баланса — это приём наличных: деньги ждут в кассе.
    if (accountType === 'wallet') takeCash(amount);
    return json(walletSummary(playerAccountId));
  }
  if (url.pathname.endsWith('/refunds') && url.pathname.includes('/ledger/') && method === 'POST') {
    const request = readJsonBody(init) as { ledgerEntryId?: string; amount?: { minorUnits: number }; reason?: string };
    return json(postLedger(playerIdIn(url.pathname), 'refund', 'wallet', -Math.abs(request.amount?.minorUnits ?? 0),
      'Возврат операции', request.reason ?? '', request.ledgerEntryId ?? null));
  }
  if (url.pathname.endsWith('/plan/per-pc') && method === 'POST') {
    mockPlan = { ...mockPlan, planCode: 'per_pc', kind: 'per_pc', trialAvailable: false, canSwitchToPerPc: false, devicesOutsidePlan: 0 };
    return json(mockPlan);
  }
  if (url.pathname.endsWith('/plan/promised-payment') && method === 'POST') {
    mockPlan = { ...mockPlan, promisedPaymentAvailable: false, promisedPaymentUntilUtc: minutesAgoUtc(-60 * 24 * 7) };
    return json(mockPlan);
  }
  if (url.pathname.endsWith('/billing/status') && method === 'GET') {
    // Учебный клуб долгов платформе не имеет — баннера нет, как у честного клуба.
    return json({ inArrears: false, outstandingMinorUnits: 0, currencyCode: 'TJS', oldestOverdueInvoiceNumber: null, daysOverdue: 0, graceUntilUtc: null });
  }
  if (url.pathname.endsWith('/club-status') && method === 'GET') {
    return json({ status: 'active', reason: null });
  }
  if (url.pathname.endsWith('/plan/trial') && method === 'POST') {
    mockPlan = { ...mockPlan, planCode: 'per_pc', kind: 'trial', trialAvailable: false, canSwitchToPerPc: false, trialEndsAtUtc: minutesAgoUtc(-60 * 24 * 30) };
    return json(mockPlan);
  }
  const complaint = url.pathname.match(/\/platform-ads\/([^/]+)\/complaints$/);
  if (complaint && method === 'POST') {
    mockComplainedAds.add(complaint[1]);
    return json(mockClubAds());
  }
  if (url.pathname.endsWith('/plan/devices') && method === 'PUT') {
    const ids = (JSON.parse(String(init?.body ?? '{}')) as { deviceIds?: string[] }).deviceIds ?? [];
    if (ids.length > 10) return jsonError(409, ClubPlanErrorCodeNames.TooManyDevices, 'Too many PCs for the free plan.');
    mockKeptDevices = ids;
    return json(mockPlanDevices());
  }
  if (url.pathname.endsWith('/tip-settings') && method === 'PUT') {
    mockTipsEnabled = Boolean((JSON.parse(String(init?.body ?? '{}')) as { enabled?: boolean }).enabled);
    return json({ enabled: mockTipsEnabled });
  }
  if (/\/tips\/payout$/.test(url.pathname) && method === 'POST') {
    mockTipsPaidOut = shiftTips().total.minorUnits;
    return json(shiftTips());
  }
  const reversedTip = /\/tips\/([^/]+)\/reverse$/.exec(url.pathname);
  if (reversedTip && method === 'POST') {
    const tip = mockTips.find((candidate) => candidate.ledgerEntryId === reversedTip[1]);
    if (tip) tip.reversed = true;
    return json(shiftTips());
  }
  if (url.pathname.endsWith('/birthday-gift-settings') && method === 'POST') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    mockBirthdayGiftSettings = { ...mockBirthdayGiftSettings, ...req };
    return json(mockBirthdayGiftSettings);
  }
  if (url.pathname.endsWith('/referral-settings') && method === 'POST') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    mutableReferralSettings = { ...referralSettings(), ...req };
    return json(mutableReferralSettings);
  }
  if (url.pathname.endsWith('/loyalty-settings') && method === 'POST') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    mutableLoyaltySettings = { ...loyaltySettings(), ...req };
    return json(mutableLoyaltySettings);
  }
  if (url.pathname.endsWith('/payments/eskhata-config') && method === 'POST') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    const hashKeyProvided = typeof req.hashKey === 'string' && req.hashKey.trim().length > 0;
    mutableEskhataConfig = {
      baseUrl: String(req.baseUrl ?? '').trim().replace(/\/+$/, ''),
      companyId: String(req.companyId ?? '').trim(),
      merchantId: Number(req.merchantId ?? 0),
      hashKeySet: hashKeyProvided || Boolean(eskhataConfig().hashKeySet),
      status: 'configured'
    };
    return json(mutableEskhataConfig);
  }
  if (url.pathname.endsWith('/pos/sales') && method === 'POST') {
    const request = readJsonBody(init) as { lines?: SaleDraft['lines']; playerAccountId?: string | null };
    const posSaleId = `ps-${String(nextPosSaleSeq++).padStart(2, '0')}`;
    previewSaleDrafts.set(posSaleId, { lines: request.lines ?? [], playerAccountId: request.playerAccountId ?? null });
    return json({ posSaleId, state: 'created' });
  }
  const saleAction = url.pathname.match(/\/pos\/sales\/([^/]+)\/(settlements|refunds|void)$/);
  if (saleAction && method === 'POST') {
    const [, posSaleId, action] = saleAction;
    const existing = sales().find((sale) => sale.posSaleId === posSaleId);
    if (action === 'settlements') {
      const draft = previewSaleDrafts.get(posSaleId);
      if (existing || !draft) return json(existing ?? { posSaleId, state: 'paid' });
      const payments = (readJsonBody(init).payments as Tender[] | undefined) ?? [];
      const fromWallet = payments.filter((part) => part.paymentMethod === PaymentMethodNames.Wallet).reduce((sum, part) => sum + part.amount.minorUnits, 0);
      const payer = players().find((item) => item.playerAccountId === draft.playerAccountId);
      if (fromWallet > (payer?.walletBalanceMinorUnits ?? 0)) {
        return jsonError(409, BillingErrorCodeNames.InsufficientFunds, 'Insufficient wallet balance.');
      }
      previewSaleDrafts.delete(posSaleId);
      return json(recordSale(posSaleId, saleLines(draft.lines), payments, draft.playerAccountId));
    }
    if (existing?.state === 'paid') {
      existing.state = action === 'refunds' ? 'refunded' : 'voided';
      existing.latestReceipt.receiptType = 'refund';
      shiftMoney().goods -= existing.total.minorUnits;
      applySalePayments(existing, -1);
      for (const line of existing.lines) soldQuantities.set(line.productId, (soldQuantities.get(line.productId) ?? 0) - line.quantity);
    }
    return json(existing ?? {});
  }
  if (url.pathname.endsWith('/active-state') && method === 'POST') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    const id = url.pathname.split('/').slice(-2)[0];
    const player = players().find((p) => p.playerAccountId === id);
    if (player) player.isActive = Boolean(req.isActive);
    return json(player ?? {});
  }
  const staffRolesMatch = url.pathname.match(/\/staff\/([^/]+)\/roles$/);
  if (staffRolesMatch && method === 'PATCH') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    const id = staffRolesMatch[1];
    const roleNames = Array.isArray(req.roleNames) ? req.roleNames as string[] : [];
    let row = previewStaffRows.find((staff) => staff.staffUserId === id);
    if (!row) {
      const candidateIndex = previewStaffCandidates.findIndex((candidate) => candidate.staffUserId === id);
      if (candidateIndex < 0) return jsonError(404, 'not_found', 'Staff user not found.');
      const [candidate] = previewStaffCandidates.splice(candidateIndex, 1);
      row = { staffUserId: id, organizationId: ORG, userName: candidate.userName, displayName: candidate.displayName, isActive: candidate.isActive, roleNames: [], createdAtUtc: '2026-06-02T08:00:00Z' };
      previewStaffRows.push(row);
    }
    const keepsOwner = (row.roleNames as string[]).includes('organization_owner');
    row.roleNames = [...(keepsOwner ? ['organization_owner'] : []), ...roleNames];
    return json(row);
  }
  if (url.pathname.endsWith('/staff/candidates') && method === 'GET') {
    return json(previewStaffCandidates);
  }
  // Железо в превью: у первого ПК поменяли видеокарту — видно «было → стало».
  const hardwareMatch = url.pathname.match(/\/devices\/[^/]+\/hardware(\/accept)?$/);
  if (hardwareMatch) {
    const snapshot = (gpu: string) => ({
      cpu: 'AMD Ryzen 5 5600X 6-Core Processor', cpuThreads: 12, memoryGb: 16, gpus: [{ name: gpu, memoryGb: 12 }],
      motherboard: 'ASUSTeK PRIME B550M-A', disks: [{ name: 'C:', sizeGb: 500 }, { name: 'D:', sizeGb: 1000 }],
      os: 'Windows 11 Pro 23H2 build 22631', bios: 'American Megatrends 2803',
      physicalDisks: [{ model: 'Samsung SSD 980 1TB', sizeGb: 1000, interface: 'NVMe' }, { model: 'WDC WD10EZEX', sizeGb: 1000, interface: 'SATA' }],
      monitors: [{ name: 'AOC 24G2', manufacturer: 'AOC', serial: 'GZXK4HA012345' }]
    });
    if (hardwareMatch[1] || previewHardwareAccepted) {
      previewHardwareAccepted = true;
      return json({ current: snapshot('NVIDIA GeForce RTX 4060'), reportedAtUtc: '2026-09-25T09:00:00Z', accepted: snapshot('NVIDIA GeForce RTX 4060'), acceptedAtUtc: new Date().toISOString(), acceptedByName: 'Администратор смены', changes: [] });
    }
    return json({
      current: snapshot('NVIDIA GeForce RTX 4060'), reportedAtUtc: '2026-09-25T09:00:00Z',
      accepted: snapshot('NVIDIA GeForce RTX 3060'), acceptedAtUtc: '2026-09-01T09:00:00Z', acceptedByName: null,
      changes: [{ component: 'gpu', was: 'NVIDIA GeForce RTX 3060 12 GB', now: 'NVIDIA GeForce RTX 4060 12 GB' }]
    });
  }
  // Отзывы в превью: итог, разбивка и отбор по звёздам и тексту.
  if (/\/branches\/[^/]+\/reviews$/.test(url.pathname) && method === 'GET') {
    const rating = Number(url.searchParams.get('rating') ?? '0');
    const withComment = url.searchParams.get('withComment') === 'true';
    const items = previewReviews.filter((review) => (!rating || review.rating === rating) && (!withComment || Boolean(review.comment)));
    const counts = [1, 2, 3, 4, 5].map((stars) => previewReviews.filter((review) => review.rating === stars).length);
    const average = Math.round((previewReviews.reduce((sum, review) => sum + review.rating, 0) / previewReviews.length) * 10) / 10;
    return json({ rating: average, reviewCount: previewReviews.length, countsByRating: counts, items, nextBefore: null });
  }
  // Ответ клуба и скрытие текста в превью: меняют отзыв до перезагрузки.
  const reviewActionMatch = url.pathname.match(/\/branches\/[^/]+\/reviews\/([^/]+)\/(reply|hide-comment|show-comment)$/);
  if (reviewActionMatch && method === 'POST') {
    const review = previewReviews.find((candidate) => candidate.reviewId === reviewActionMatch[1]);
    if (!review) return jsonError(404, 'not_found', 'Not found.');
    const request = JSON.parse(String(init?.body ?? '{}')) as { reply?: string; reason?: ReviewHideReasonName };
    const now = new Date().toISOString();
    if (reviewActionMatch[2] === 'reply') {
      const reply = request.reply?.trim() || null;
      Object.assign(review, { reply, repliedAtUtc: reply ? now : null });
    } else if (reviewActionMatch[2] === 'hide-comment') {
      Object.assign(review, { commentHiddenAtUtc: now, commentHiddenReason: request.reason ?? 'other' });
    } else {
      Object.assign(review, { commentHiddenAtUtc: null, commentHiddenReason: null });
    }
    return noContent();
  }
  // Библиотека игр в превью: каталог платформы и игры филиала, правки живут до перезагрузки.
  if (url.pathname.endsWith('/game-catalog') && method === 'GET') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase();
    return json(previewCatalogGames.filter((game) => game.name.toLowerCase().includes(query)));
  }
  const branchGamesMatch = url.pathname.match(/\/branches\/[^/]+\/games(?:\/([^/]+))?$/);
  if (branchGamesMatch && method === 'GET') return json(previewBranchGames);
  // Порядок, правка и удаление: раньше отвечали «готово» без тела — экран получал null вместо списка
  // и падал на перестановке.
  if (branchGamesMatch?.[1] === 'order' && method === 'PUT') {
    const ids = (JSON.parse(String(init?.body ?? '{}')) as { branchGameIds?: string[] }).branchGameIds ?? [];
    previewBranchGames = ids
      .map((id) => previewBranchGames.find((game) => game.branchGameId === id))
      .filter((game): game is BranchGameDto => game !== undefined)
      .map((game, index) => ({ ...game, sortOrder: index }));
    return json(previewBranchGames);
  }
  if (branchGamesMatch?.[1] && method === 'PUT') {
    const request = JSON.parse(String(init?.body ?? '{}')) as Partial<BranchGameDto>;
    const current = previewBranchGames.find((game) => game.branchGameId === branchGamesMatch[1]);
    if (!current) return jsonError(404, 'not_found', 'Game not found.');
    if (!isPreviewInGameAccess(request.inGameAccess)) return jsonError(400, GameLibraryErrorCodeNames.InvalidInGameAccess, 'Unknown in-game access mode.');
    const updated: BranchGameDto = withPreviewAccess({ ...current, ...request, branchGameId: current.branchGameId, sortOrder: current.sortOrder });
    previewBranchGames = previewBranchGames.map((game) => (game.branchGameId === current.branchGameId ? updated : game));
    return json(updated);
  }
  if (branchGamesMatch?.[1] && method === 'DELETE') {
    previewBranchGames = previewBranchGames.filter((game) => game.branchGameId !== branchGamesMatch[1]);
    return noContent();
  }
  if (branchGamesMatch && !branchGamesMatch[1] && method === 'POST') {
    const request = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const catalog = previewCatalogGames.find((game) => game.catalogGameId === request.catalogGameId);
    if (!isPreviewInGameAccess(request.inGameAccess)) return jsonError(400, GameLibraryErrorCodeNames.InvalidInGameAccess, 'Unknown in-game access mode.');
    const added: BranchGameDto = withPreviewAccess({
      branchGameId: `preview-game-${previewBranchGames.length + 1}`,
      catalogGameId: (request.catalogGameId as string | null) ?? null,
      name: String(request.name ?? ''),
      genre: catalog?.genre ?? (request.genre as string | null) ?? null,
      minAge: catalog?.minAge ?? (request.minAge as number | null) ?? null,
      coverUrl: catalog?.coverUrl ?? null,
      launchKind: String(request.launchKind ?? 'exe') as BranchGameDto['launchKind'],
      launchTarget: (request.launchTarget as string | null) ?? catalog?.launchTarget ?? null,
      executablePath: (request.executablePath as string | null) ?? null,
      arguments: (request.arguments as string | null) ?? null,
      availableWithoutSession: Boolean(request.availableWithoutSession),
      isEnabled: request.isEnabled !== false,
      sortOrder: previewBranchGames.length,
      launchOnSessionStart: Boolean(request.launchOnSessionStart),
      hasAntiCheat: Boolean(request.hasAntiCheat),
      inGameAccess: (request.inGameAccess as BranchGameDto['inGameAccess']) ?? InGameAccessNames.Auto
    });
    previewBranchGames = [...previewBranchGames, added];
    return json(added);
  }
  if (/\/organizations\/[^/]+\/branches$/.test(url.pathname) && method === 'GET') {
    return json(previewOwnerBranches);
  }
  // Коды тихой установки в превью: выданный код виден один раз, в списке — только срок и счёт.
  const installCodesMatch = url.pathname.match(/\/branches\/([^/]+)\/install-codes(?:\/([^/]+))?$/);
  if (installCodesMatch && method === 'GET') {
    return json(previewInstallCodes.filter((code) => code.branchId === installCodesMatch[1]));
  }
  if (installCodesMatch && method === 'POST') {
    const request = JSON.parse(String(init?.body ?? '{}')) as { lifetimeHours?: number; maxDevices?: number };
    const now = new Date();
    const issued = {
      installCodeId: `preview-install-code-${previewInstallCodes.length + 1}`,
      branchId: installCodesMatch[1],
      code: null as string | null,
      createdAtUtc: now.toISOString(),
      expiresAtUtc: new Date(now.getTime() + (request.lifetimeHours ?? 24) * 3_600_000).toISOString(),
      maxDevices: request.maxDevices ?? 30,
      usedDevices: 0
    };
    previewInstallCodes.unshift(issued);
    return json({ ...issued, code: '7KQ2-M9XD-4TPV-HB3R' });
  }
  if (installCodesMatch?.[2] && method === 'DELETE') {
    previewInstallCodes = previewInstallCodes.filter((code) => code.installCodeId !== installCodesMatch[2]);
    return noContent();
  }
  const staffRemoveMatch = url.pathname.match(/\/branches\/[^/]+\/staff\/([^/]+)$/);
  if (staffRemoveMatch && method === 'DELETE') {
    const index = previewStaffRows.findIndex((staff) => staff.staffUserId === staffRemoveMatch[1]);
    if (index >= 0) {
      const [removed] = previewStaffRows.splice(index, 1);
      previewStaffCandidates.push({ staffUserId: removed.staffUserId, userName: removed.userName, displayName: removed.displayName, isActive: removed.isActive, branchNames: [] });
    }
    return noContent();
  }
  if (/\/players\/[^/]+$/.test(url.pathname) && method === 'PATCH') {
    let req: Record<string, unknown> = {};
    try { req = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; } catch { req = {}; }
    const id = url.pathname.split('/').pop();
    const player = players().find((p) => p.playerAccountId === id);
    if (player) {
      if (typeof req.displayName === 'string') player.displayName = req.displayName;
      player.phoneNumber = typeof req.phoneNumber === 'string' ? req.phoneNumber : '';
    }
    return json(player ?? {});
  }
  // Writes acknowledge with no content; unmatched reads return an empty list so list-driven screens
  // render their themed empty state instead of throwing.
  if (method !== 'GET') {
    return noContent();
  }
  return json([]);
}
