import { describe, expect, it } from 'bun:test';
import { LedgerEntryTypeNames } from '@afk4/contracts';
import { createTranslator } from '@afk4/i18n';
import { fixturePlayers, playerStatusLabel, projectPlayerClient, ledgerTypeLabel, projectLedgerEntry, projectPlayerPackage, buildClientSegments, buildClientOverview, buildClientContext, buildClientContextMap, matchesSegment, withWallet, isNewClient, relativeVisitLabel, activePackageLabel, type ClientSegmentId } from './playersModel';
import type { TFunc, PlayerClientItem } from '../operatorHelpers';
import type { LedgerEntryDto, PlayerPackageDto, PlayerSearchResultDto, SessionTimelineItemDto } from '../operatorApiClients';
import { aReservation } from '../test/reservationFixture';

// Стаб переводчика: возвращает ключ, игнорируя параметры — тесты проверяют только
// структурные поля проекции, не локализованный текст.
const t = ((key: string) => key) as unknown as TFunc;
// Реальный ru-переводчик — для функций, чьи проекции интерполируют значения (visit/package
// label): проверяем фактический локализованный вывод, как operatorHelpers.test.ts.
const rt = createTranslator('ru');

describe('playerStatusLabel', () => {
  it('maps known status keys to localized keys and passes through unknown', () => {
    expect(playerStatusLabel('debt', t)).toBe('op.players.status.debt');
    expect(playerStatusLabel('inactive', t)).toBe('op.players.status.inactive');
    expect(playerStatusLabel('active', t)).toBe('op.players.status.active');
    expect(playerStatusLabel('mystery', t)).toBe('mystery');
  });
});

describe('fixturePlayers', () => {
  it('returns three offline-fixture clients with stable tones', () => {
    const players = fixturePlayers('TJS', t);
    expect(players).toHaveLength(3);
    expect(players.map((p) => p.tone)).toEqual(['active', 'active', 'debt']);
    expect(players.map((p) => p.name)).toEqual(['Madina S.', 'Amir K.', 'Olim K.']);
    expect(players.every((p) => p.source === 'fixture')).toBe(true);
  });
});

const playerRow = (over: Partial<PlayerSearchResultDto> & Pick<PlayerSearchResultDto, 'playerAccountId' | 'displayName'>): PlayerSearchResultDto => ({
  phoneNumber: null, walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true,
  createdAtUtc: '2026-06-01T00:00:00Z', lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0, ...over
});

describe('projectPlayerClient', () => {
  // Имя из аккаунта AFK4 нужно стойке, только когда оно отличается от клубного.
  it('carries the AFK4 account name only when it differs from the club name', () => {
    const named = (accountDisplayName: string | null) => projectPlayerClient(
      playerRow({ playerAccountId: 'p1', displayName: 'Фаррух с PS5', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true, accountDisplayName }),
      t
    ).accountName;
    expect(named('Фаррух Рахимов')).toBe('Фаррух Рахимов');
    expect(named('Фаррух с PS5')).toBeNull();
    expect(named(null)).toBeNull();
  });

  it('derives status/tone from debt and active-state only (packages do not change status)', () => {
    const debtor = projectPlayerClient(
      playerRow({ playerAccountId: 'p1', displayName: 'Olim', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 3500, activePackageCount: 0, isActive: true }),
      t
    );
    expect(debtor.status).toBe('debt');
    expect(debtor.tone).toBe('debt');
    expect(debtor.debtMinorUnits).toBe(3500);
    expect(debtor.source).toBe('backend');

    // Активный клиент с пакетами, но без долга — обычный 'active' (пакеты не делают особый статус).
    const withPackages = projectPlayerClient(
      playerRow({ playerAccountId: 'p2', displayName: 'Madina', walletBalanceMinorUnits: 46000, debtBalanceMinorUnits: 0, activePackageCount: 2, isActive: true }),
      t
    );
    expect(withPackages.status).toBe('active');
    expect(withPackages.tone).toBe('active');
    expect(withPackages.balanceMinorUnits).toBe(46000);

    const inactive = projectPlayerClient(
      playerRow({ playerAccountId: 'p3', displayName: 'Ghost', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: false }),
      t
    );
    expect(inactive.status).toBe('inactive');
    expect(inactive.isActive).toBe(false);

    const inactiveDebtor = projectPlayerClient(
      playerRow({ playerAccountId: 'p6', displayName: 'Inactive debtor', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 3500, activePackageCount: 0, isActive: false }),
      t
    );
    expect(inactiveDebtor).toMatchObject({ isActive: false, debtMinorUnits: 3500, status: 'inactive', tone: 'regular' });
  });

  it('доносит личность в сети и то, что карточку завёл сам игрок', () => {
    const fromApp = projectPlayerClient(
      playerRow({
        playerAccountId: 'p7', displayName: 'Фируз', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0,
        activePackageCount: 0, isActive: true,
        platformPersonId: '11111111-1111-1111-1111-111111111111', createdFromApp: true
      }),
      t
    );
    expect(fromApp.platformPersonId).toBe('11111111-1111-1111-1111-111111111111');
    expect(fromApp.createdFromApp).toBe(true);

    // Карточка стойки времён до общего котла: личности у неё нет, и репутацию по ней не спросить.
    const deskCard = projectPlayerClient(
      playerRow({ playerAccountId: 'p8', displayName: 'Собир', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true }),
      t
    );
    expect(deskCard.platformPersonId).toBeNull();
    expect(deskCard.createdFromApp).toBe(false);
  });

  it('projects createdAtUtc/lastActivityAtUtc/active package fields, falling back to null when the server sends null', () => {
    const withPackage = projectPlayerClient(
      playerRow({
        playerAccountId: 'p4', displayName: 'Zara', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0,
        activePackageCount: 1, isActive: true,
        createdAtUtc: '2026-07-01T00:00:00Z', lastActivityAtUtc: '2026-07-05T00:00:00Z',
        activePackageName: 'Ночной 5ч', activePackageRemainingMinutes: 150, platformPersonId: null, createdFromApp: false
      }),
      t
    );
    expect(withPackage.createdAtUtc).toBe('2026-07-01T00:00:00Z');
    expect(withPackage.lastActivityAtUtc).toBe('2026-07-05T00:00:00Z');
    expect(withPackage.activePackageName).toBe('Ночной 5ч');
    expect(withPackage.activePackageRemainingMinutes).toBe(150);

    const withoutExtras = projectPlayerClient(
      playerRow({ playerAccountId: 'p5', displayName: 'Bare', walletBalanceMinorUnits: 0, debtBalanceMinorUnits: 0, activePackageCount: 0, isActive: true }),
      t
    );
    expect(withoutExtras.createdAtUtc).toBe('2026-06-01T00:00:00Z');
    expect(withoutExtras.lastActivityAtUtc).toBeNull();
    expect(withoutExtras.activePackageName).toBeNull();
    expect(withoutExtras.activePackageRemainingMinutes).toBe(0);
  });
});

// ─── Новые тесты S1 ──────────────────────────────────────────────────────────

const ledger = (over: Partial<LedgerEntryDto>): LedgerEntryDto => ({
  ledgerEntryId: 'le-x', organizationId: 'o', branchId: 'b', playerAccountId: 'p',
  sessionId: null, playerPackageId: null, entryType: 'top_up', accountType: 'wallet',
  amount: { currencyCode: 'TJS', minorUnits: 5000 }, quantitySeconds: 0,
  description: '', reason: '', reversesLedgerEntryId: null,
  createdByStaffUserId: 's', createdAtUtc: '2026-06-22T09:00:00Z', ...over
});

const pkg = (over: Partial<PlayerPackageDto>): PlayerPackageDto => ({
  playerPackageId: 'pp-x', packageDefinitionId: 'pd-x', playerAccountId: 'p',
  name: 'Ночной 5ч', purchasedPrice: { currencyCode: 'TJS', minorUnits: 25000 },
  includedSeconds: 18000, bonusSeconds: 1800,
  remainingIncludedSeconds: 9000, remainingBonusSeconds: 1800,
  purchasedAtUtc: '2026-06-21T09:00:00Z', expiresAtUtc: null, ...over
});

const client = (over: Partial<PlayerClientItem>): PlayerClientItem => ({
  playerAccountId: 'p', name: 'X', isActive: true, status: 'active', balanceMinorUnits: 0,
  debtMinorUnits: 0, last: '', tone: 'active', detail: '', phoneNumber: '',
  source: 'backend', createdAtUtc: null, lastActivityAtUtc: null,
  activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false, ...over
});

describe('ledgerTypeLabel', () => {
  it('maps known entry types to the shared ledger.type.* keys, unknown → fallback key', () => {
    expect(ledgerTypeLabel('top_up', t)).toBe('ledger.type.top_up');
    expect(ledgerTypeLabel('gameplay_charge', t)).toBe('ledger.type.gameplay_charge');
    expect(ledgerTypeLabel('package_purchase', t)).toBe('ledger.type.package_purchase');
    expect(ledgerTypeLabel('bonus_grant', t)).toBe('ledger.type.bonus_grant');
    expect(ledgerTypeLabel('debt_payment', t)).toBe('ledger.type.debt_payment');
    expect(ledgerTypeLabel('refund', t)).toBe('ledger.type.refund');
    expect(ledgerTypeLabel('manual_correction', t)).toBe('ledger.type.manual_correction');
    expect(ledgerTypeLabel('wallet_payment', t)).toBe('ledger.type.wallet_payment');
    expect(ledgerTypeLabel('cashback', t)).toBe('ledger.type.cashback');
    expect(ledgerTypeLabel('reversal', t)).toBe('ledger.type.reversal');
    expect(ledgerTypeLabel('mystery_type', t)).toBe('op.players.ledger.type.fallback');
  });

  // Удержание под бронь, неявка, бонус за друга и взносы за события стойка называла
  // «Операция», хотя в каталоге они давно есть. Заслон: каждый тип из контракта назван.
  it('names every entry type the server can write', () => {
    for (const entryType of Object.values(LedgerEntryTypeNames)) {
      expect([entryType, ledgerTypeLabel(entryType, t)]).not.toEqual([entryType, 'op.players.ledger.type.fallback']);
    }
  });
});

describe('projectLedgerEntry', () => {
  it('projects credit/debit by amount sign and flags reversals', () => {
    const credit = projectLedgerEntry(ledger({ ledgerEntryId: 'le-1', entryType: 'top_up', amount: { currencyCode: 'TJS', minorUnits: 5000 }, description: 'Пополнение', reason: 'Касса' }), t);
    expect(credit.id).toBe('le-1');
    expect(credit.isCredit).toBe(true);
    expect(credit.isReversal).toBe(false);
    expect(credit.amountMinorUnits).toBe(5000);
    expect(credit.currencyCode).toBe('TJS');
    expect(credit.description).toBe('Пополнение');
    expect(credit.reason).toBe('Касса');
    expect(credit.typeLabel).toBe('ledger.type.top_up');

    const debit = projectLedgerEntry(ledger({ entryType: 'gameplay_charge', amount: { currencyCode: 'TJS', minorUnits: -1200 } }), t);
    expect(debit.isCredit).toBe(false);

    const reversal = projectLedgerEntry(ledger({ entryType: 'refund', reversesLedgerEntryId: 'le-1' }), t);
    expect(reversal.isReversal).toBe(true);
  });

  // Сервер пишет у подарка на ДР машинные «birthday_bonus · birthday 2026» — человек их не читает.
  it('у подарка на день рождения — слова, а не машинные коды', () => {
    const gift = projectLedgerEntry(ledger({ entryType: 'birthday_bonus', description: 'birthday_bonus', reason: 'birthday 2026' }), t);
    expect(gift.description).toBe('');
    expect(gift.reason).toBe('op.players.ledger.birthdayYear');
  });
});

describe('projectPlayerPackage', () => {
  it('converts remaining seconds to minutes and labels expiry / perpetual / expired', () => {
    const perpetual = projectPlayerPackage(pkg({ expiresAtUtc: null }), t, 'ru-RU');
    expect(perpetual.remainingIncludedMinutes).toBe(150); // 9000/60
    expect(perpetual.remainingBonusMinutes).toBe(30);     // 1800/60
    expect(perpetual.totalRemainingMinutes).toBe(180);
    expect(perpetual.expiryLabel).toBeNull();
    expect(perpetual.isExpired).toBe(false);

    const dated = projectPlayerPackage(pkg({ expiresAtUtc: '2099-01-01T00:00:00Z' }), t, 'ru-RU');
    expect(typeof dated.expiryLabel).toBe('string');
    expect(dated.isExpired).toBe(false);

    const expired = projectPlayerPackage(pkg({ expiresAtUtc: '2000-01-01T00:00:00Z' }), t, 'ru-RU');
    expect(expired.isExpired).toBe(true);
  });
});

describe('client segments (stable ids — survive locale change)', () => {
  it('buildClientSegments returns three stable-id segments with correct counts', () => {
    const clients = [
      client({ debtMinorUnits: 3500, status: 'debt' }),
      client({ isActive: false, status: 'inactive', tone: 'regular' }),
      client({ status: 'active' })
    ];
    const segments = buildClientSegments(clients, t);
    expect(segments.map((s) => s.id)).toEqual(['all', 'debt', 'inactive']);
    const byId = (id: ClientSegmentId) => segments.find((s) => s.id === id)!;
    expect(byId('all').count).toBe(3);
    expect(byId('debt').count).toBe(1);
    expect(byId('inactive').count).toBe(1);
    expect(byId('all').label).toBe('op.players.segments.all');
  });

  it('buildClientSegments takes the server counts over the loaded page', () => {
    // приёмка 30.09.2026: счётчики считались по загруженной странице — у клуба с сотнями клиентов врали.
    const segments = buildClientSegments([client({ status: 'active' })], t, { all: 412, debt: 17, inactive: 9 });
    expect(segments.map((s) => s.count)).toEqual([412, 17, 9]);
  });

  it('withWallet puts the fresh balance and debt mark into the row', () => {
    const row = client({ balanceMinorUnits: 20800, debtMinorUnits: 0, status: 'active', tone: 'active' });
    expect(withWallet(row, 25800, 0).balanceMinorUnits).toBe(25800);
    const indebted = withWallet(row, 0, 500);
    expect(indebted.status).toBe('debt');
    expect(indebted.tone).toBe('debt');
    expect(withWallet(row, 20800, 0)).toBe(row);
  });

  it('matchesSegment filters by real fields', () => {
    expect(matchesSegment(client({ status: 'active' }), 'all')).toBe(true);
    expect(matchesSegment(client({ debtMinorUnits: 100 }), 'debt')).toBe(true);
    expect(matchesSegment(client({ debtMinorUnits: 0 }), 'debt')).toBe(false);
    expect(matchesSegment(client({ isActive: false, status: 'inactive' }), 'inactive')).toBe(true);
    expect(matchesSegment(client({ status: 'active' }), 'inactive')).toBe(false);
  });
});

describe('buildClientOverview (сводка по базе для шапки)', () => {
  it('sums positive balances and debts', () => {
    const overview = buildClientOverview([
      client({ balanceMinorUnits: 45000, debtMinorUnits: 0 }),
      client({ balanceMinorUnits: 12000, debtMinorUnits: 0 }),
      client({ balanceMinorUnits: 0, debtMinorUnits: 3500 })
    ]);
    expect(overview.balanceMinorUnits).toBe(57000);
    expect(overview.debtMinorUnits).toBe(3500);
  });

  it('ignores negative balances in the balance sum and returns zeros for an empty base', () => {
    expect(buildClientOverview([client({ balanceMinorUnits: -500, debtMinorUnits: 0 })]).balanceMinorUnits).toBe(0);
    expect(buildClientOverview([])).toEqual({ balanceMinorUnits: 0, debtMinorUnits: 0 });
  });
});

const session = (over: Partial<SessionTimelineItemDto>): SessionTimelineItemDto => ({
  sessionId: 's', seatId: 'seat', seatName: 'PC-03', zoneId: 'z', zoneName: 'Зал A',
  state: 'active', playerAccountId: 'p1', playerDisplayName: 'X', tariffName: null,
  startedAtUtc: '2026-06-23T10:00:00Z', endsAtUtc: '2026-06-23T11:00:00Z', endedAtUtc: null, ...over
});

describe('buildClientContext (играет сейчас + ближайшая бронь)', () => {
  it('picks the active blocking session for the player and projects seat + until', () => {
    const ctx = buildClientContext(
      [session({ playerAccountId: 'p1', seatName: 'PC-03' }), session({ playerAccountId: 'other', seatName: 'PC-09' })],
      [],
      'p1'
    );
    expect(ctx.session?.seatName).toBe('PC-03');
    expect(ctx.session?.untilLabel).not.toBeNull();
    expect(ctx.nextBooking).toBeNull();
  });

  it('treats an open tab (no scheduled end) as untilLabel null', () => {
    const ctx = buildClientContext([session({ playerAccountId: 'p1', endsAtUtc: null })], [], 'p1');
    expect(ctx.session?.untilLabel).toBeNull();
  });

  it('ignores ended, non-blocking and other-player sessions', () => {
    const ctx = buildClientContext(
      [
        session({ playerAccountId: 'p1', endedAtUtc: '2026-06-23T10:30:00Z' }),
        session({ playerAccountId: 'p1', state: 'requested' }),
        session({ playerAccountId: 'p2' })
      ],
      [],
      'p1'
    );
    expect(ctx.session).toBeNull();
  });

  it('selects the first pending/confirmed booking and skips cancelled', () => {
    const ctx = buildClientContext(
      [],
      [
        aReservation({ reservationId: 'r0', playerAccountId: 'p1', state: 'cancelled', startsAtUtc: '2026-06-23T17:00:00Z', seatName: 'PC-01' }),
        aReservation({ reservationId: 'r1', playerAccountId: 'p1', state: 'confirmed', startsAtUtc: '2026-06-23T18:00:00Z', seatName: 'PC-02' })
      ],
      'p1'
    );
    expect(ctx.nextBooking?.seatName).toBe('PC-02');
    expect(ctx.nextBooking?.timeLabel).not.toBe('');
  });

  it('игнорирует бронь чужого клиента (страховка от незафильтрованного бэкенда)', () => {
    const ctx = buildClientContext(
      [],
      [aReservation({ reservationId: 'r9', playerAccountId: 'other', state: 'confirmed', startsAtUtc: '2026-06-23T18:00:00Z', seatName: 'PC-09' })],
      'p1'
    );
    expect(ctx.nextBooking).toBeNull();
  });
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-07-06T12:00:00Z').getTime();
const daysAgoIso = (days: number) => new Date(NOW - days * MS_PER_DAY).toISOString();

describe('isNewClient (тег «Новый» — клиент зарегистрирован недавно)', () => {
  it('true, когда createdAtUtc моложе порога (дефолт 7 дней)', () => {
    expect(isNewClient(daysAgoIso(3), NOW)).toBe(true);
  });

  it('false, когда createdAtUtc старше порога', () => {
    expect(isNewClient(daysAgoIso(30), NOW)).toBe(false);
  });

  it('false, когда createdAtUtc не известен (null)', () => {
    expect(isNewClient(null, NOW)).toBe(false);
  });

  it('уважает переданный thresholdDays', () => {
    expect(isNewClient(daysAgoIso(2), NOW, 1)).toBe(false);
    expect(isNewClient(daysAgoIso(2), NOW, 3)).toBe(true);
  });
});

describe('relativeVisitLabel (последний визит — компактная колонка таблицы)', () => {
  // приёмка 30.09.2026: игрок ушёл в 11:32, а в колонке «Визит» стояло «сейчас» — «сегодня» не значит «сейчас».
  it('ушедшему два часа назад не пишет «сейчас»: считает часы', () => {
    expect(relativeVisitLabel(new Date(NOW - 2 * 60 * 60_000).toISOString(), NOW, rt)).toBe('2 ч назад');
  });

  it('считает минуты, и не меньше одной', () => {
    expect(relativeVisitLabel(new Date(NOW - 12 * 60_000).toISOString(), NOW, rt)).toBe('12 мин назад');
    expect(relativeVisitLabel(new Date(NOW - 20_000).toISOString(), NOW, rt)).toBe('1 мин назад');
  });

  it('сутки без часа — ещё часы, а не «вчера»', () => {
    expect(relativeVisitLabel(new Date(NOW - 23 * 60 * 60_000).toISOString(), NOW, rt)).toBe('23 ч назад');
  });

  it('«вчера» для ровно одного дня назад', () => {
    expect(relativeVisitLabel(daysAgoIso(1), NOW, rt)).toBe('вчера');
  });

  it('«N дн.» для 2-6 дней назад', () => {
    expect(relativeVisitLabel(daysAgoIso(3), NOW, rt)).toBe('3 дн.');
  });

  it('«N нед.» от 7 дней и старше', () => {
    expect(relativeVisitLabel(daysAgoIso(10), NOW, rt)).toBe('2 нед.');
  });

  it('«—» (литерал, не i18n-ключ), когда визитов не было', () => {
    expect(relativeVisitLabel(null, NOW, rt)).toBe('—');
  });
});

describe('activePackageLabel (банк времени под именем клиента)', () => {
  it('собирает «имя» · минуты, когда у клиента есть активный пакет', () => {
    expect(activePackageLabel('Ночной 5ч', 150, rt)).toBe('«Ночной 5ч» · 2 ч 30 мин');
  });

  it('null, когда активного пакета нет', () => {
    expect(activePackageLabel(null, 0, rt)).toBeNull();
  });
});

describe('buildClientContextMap (один проход sessions/reservations на весь список клиентов)', () => {
  it('строит ClientLiveContext на каждого backend-клиента по playerAccountId, пропуская фикстурных без id', () => {
    const clients = [
      client({ playerAccountId: 'p1' }),
      client({ playerAccountId: undefined, source: 'fixture' }),
      client({ playerAccountId: 'p2' })
    ];
    const sessions = [session({ playerAccountId: 'p1', seatName: 'PC-03' })];
    const reservations = [
      aReservation({ reservationId: 'r1', playerAccountId: 'p2', state: 'confirmed', startsAtUtc: '2026-06-23T18:00:00Z', seatName: 'PC-02' })
    ];

    const map = buildClientContextMap(sessions, reservations, clients);

    expect(map.size).toBe(2);
    expect(map.get('p1')?.session?.seatName).toBe('PC-03');
    expect(map.get('p1')?.nextBooking).toBeNull();
    expect(map.get('p2')?.nextBooking?.seatName).toBe('PC-02');
  });
});
