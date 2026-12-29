import { describe, expect, it } from 'bun:test';
import { createTranslator } from '@afk4/i18n';
import { formatMoney, initials, matchesLifecycleScope, matchesMapFilter, resolveReasonInput, serverBillingMode, shouldReloadFloorMapAfterDeviceStatus, shouldShowBillingBanner, tariffPriceForMinutes } from './operatorHelpers';
import type { OrganizationBillingStatusDto } from './operatorApiClients';
import type { OperatorAuthSession } from './authClient';
import type { SeatSummary } from './operatorData';
import type { SessionLifecycleChangedDto } from './operatorRealtime';

describe('initials', () => {
  it('берёт первые буквы слов, пропуская кавычки и знаки', () => {
    expect(initials('Фариза Назарова')).toBe('ФН');
    expect(initials('Турнир «Алиф»')).toBe('ТА');
    expect(initials('  Азиз   П. ')).toBe('АП');
    expect(initials('')).toBe('—');
  });
});

describe('resolveReasonInput', () => {
  // §7.5: wallet reason inputs are empty by default with a placeholder — this is the
  // submit-time fallback that keeps a one-click top-up/debt-payment working without
  // weakening the money-path "reason required" contract.
  it('falls back to the default when the reason is blank or only whitespace', () => {
    expect(resolveReasonInput('', 'пополнение через кассу')).toBe('пополнение через кассу');
    expect(resolveReasonInput('   ', 'пополнение через кассу')).toBe('пополнение через кассу');
  });

  it('keeps and trims an operator-entered reason', () => {
    expect(resolveReasonInput('  наличными в кассу  ', 'пополнение через кассу')).toBe('наличными в кассу');
  });
});

describe('shouldShowBillingBanner', () => {
  const inArrears: OrganizationBillingStatusDto = {
    inArrears: true,
    outstandingMinorUnits: 450000,
    currencyCode: 'TJS',
    oldestOverdueInvoiceNumber: 42,
    daysOverdue: 5,
    graceUntilUtc: null
  };

  // §8: a support-mode staffer already sees this club's arrears in their own platform panel —
  // stacking BillingStatusBanner on SupportModeBanner would double the strip for nothing.
  it('hides the banner during a support session even when the club is in arrears', () => {
    expect(shouldShowBillingBanner(true, inArrears)).toBe(false);
  });

  it('shows the banner outside a support session when the club is in arrears', () => {
    expect(shouldShowBillingBanner(false, inArrears)).toBe(true);
  });

  it('hides the banner when the club is not in arrears', () => {
    expect(shouldShowBillingBanner(false, { ...inArrears, inArrears: false })).toBe(false);
  });

  it('hides the banner while the status has not loaded yet', () => {
    expect(shouldShowBillingBanner(false, null)).toBe(false);
  });
});

describe('matchesLifecycleScope', () => {
  const session = { organizationId: '0C04D6C0-BFA8-4E26-9263-FC0D307D0F08' } as OperatorAuthSession;
  const change = (organizationId: string, branchId: string): SessionLifecycleChangedDto => ({
    organizationId,
    branchId,
    seatId: 'b',
    sessionId: 's',
    kind: 'started',
    state: 'active',
    version: 1,
    startedAtUtc: '2026-05-21T10:00:00Z',
    endsAtUtc: '2026-05-21T12:00:00Z',
    observedAtUtc: '2026-05-21T10:00:00Z'
  });

  it('matches case-insensitively on org and branch', () => {
    expect(matchesLifecycleScope(
      change('0c04d6c0-bfa8-4e26-9263-fc0d307d0f08', 'ACFC0212-967F-4D84-94BE-9003387B09C2'),
      session,
      'acfc0212-967f-4d84-94be-9003387b09c2'
    )).toBe(true);
  });

  it('rejects another organization or branch', () => {
    expect(matchesLifecycleScope(change('11111111-1111-1111-1111-111111111111', 'b'), session, 'b')).toBe(false);
    expect(matchesLifecycleScope(
      change('0c04d6c0-bfa8-4e26-9263-fc0d307d0f08', 'other-branch'),
      session,
      'acfc0212-967f-4d84-94be-9003387b09c2'
    )).toBe(false);
  });
});

describe('matchesMapFilter (all/ready/active/endingSoon/offline)', () => {
  const seat = (overrides: Partial<SeatSummary>): SeatSummary => ({
    id: 's', zone: 'Зал A', name: 'PC', tone: 'ready', stateLabel: '—', player: '—',
    remaining: '—', device: 'Device', command: 'Idle', app: 'Shell', ...overrides
  });

  it('«Свободно» — только свободные места без сессии', () => {
    expect(matchesMapFilter(seat({ tone: 'ready' }), 'ready')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'ready', activeSessionId: 'x' }), 'ready')).toBe(false);
    expect(matchesMapFilter(seat({ tone: 'active' }), 'ready')).toBe(false);
  });

  // Пять гостей за ПК без связи — это пять сессий, а не «Сессии 0»: такое место и в «Нет связи».
  it('«Сессии» — все идущие сессии, в том числе на ПК без связи', () => {
    expect(matchesMapFilter(seat({ tone: 'active', hasActiveSession: true }), 'active')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'offline', hasActiveSession: true, isDeviceOnline: false }), 'active')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'offline', isDeviceOnline: false }), 'active')).toBe(false);
  });

  it('«Нет связи» — серый бакет: мёртвый heartbeat, офлайн-сессия; но НЕ обслуживание и НЕ сбой команды', () => {
    expect(matchesMapFilter(seat({ tone: 'offline' }), 'offline')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'offline', hasActiveSession: true, isDeviceOnline: false }), 'offline')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'active', isDeviceOnline: true }), 'offline')).toBe(false);
    // Обслуживание — намеренное, не «нет связи»: в бакет не попадает даже при offline-устройстве.
    expect(matchesMapFilter(seat({ tone: 'service', isDeviceOnline: false }), 'offline')).toBe(false);
    // Сбой команды — ПК на связи (аудит #4): это тоже не «нет связи», в бакет не попадает.
    expect(matchesMapFilter(seat({ tone: 'failed', isDeviceOnline: true }), 'offline')).toBe(false);
  });

  // Кому подойти прямо сейчас с продлением. Плитка знала про последние десять минут и рисовала
  // их полосой, а собрать такие места в один список было нельзя.
  it('«Заканчивается» — сессии, которым осталось меньше десяти минут или чьё время вышло', () => {
    expect(matchesMapFilter(seat({ tone: 'active', remainingSeconds: 540 }), 'endingSoon')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'active', remainingSeconds: 1200 }), 'endingSoon')).toBe(false);
    // За вышедшим временем идут в первую очередь — оно обязано быть хоть в одном списке.
    expect(matchesMapFilter(seat({ tone: 'active', remainingSeconds: 0 }), 'endingSoon')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'active', remainingSeconds: -300 }), 'endingSoon')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'offline', hasActiveSession: true, isDeviceOnline: false, remainingSeconds: 60 }), 'endingSoon')).toBe(true);
    // Открытая сессия без обратного отсчёта (постоплата) не заканчивается сама.
    expect(matchesMapFilter(seat({ tone: 'active', remainingSeconds: null }), 'endingSoon')).toBe(false);
    // Свободное место и место без связи сюда не попадают.
    expect(matchesMapFilter(seat({ tone: 'ready', remainingSeconds: 60 }), 'endingSoon')).toBe(false);
    expect(matchesMapFilter(seat({ tone: 'offline', remainingSeconds: 60 }), 'endingSoon')).toBe(false);
  });

  it('«Все» — всё', () => {
    expect(matchesMapFilter(seat({ tone: 'offline' }), 'all')).toBe(true);
    expect(matchesMapFilter(seat({ tone: 'ready' }), 'all')).toBe(true);
  });
});

describe('подписи команд ПК', () => {
  // Каждый тип команды из контракта назван словами: журнал не должен писать «Команда» вместо
  // «Перезагрузка» — так было, пока подписей было шесть на двенадцать типов.
  it('у каждого типа команды из контракта своя подпись', async () => {
    const { DeviceCommandTypeNames } = await import('@afk4/contracts');
    const { commandTypeLabel } = await import('./operatorHelpers');
    const t = createTranslator('ru');
    const fallback = t('op.helper.command.type.fallback');

    for (const type of Object.values(DeviceCommandTypeNames)) {
      expect(commandTypeLabel(type, t)).not.toBe(fallback);
    }
  });

  it('статусы неповторяемых команд — словами', async () => {
    const { DeviceCommandStatusNames } = await import('@afk4/contracts');
    const { commandStatusLabel } = await import('./operatorHelpers');
    const t = createTranslator('ru');

    for (const status of Object.values(DeviceCommandStatusNames)) {
      expect(commandStatusLabel(status, t)).not.toBe(status);
    }
  });
});

// Гостю называют сумму и берут её из кассы, поэтому цена в Панели обязана совпадать с серверной
// (TariffBilling.ComputeForMinutes). Правила те же, что проверены на сервере в TariffBillingTests.
describe('tariffPriceForMinutes', () => {
  const tariff = { pricePerHourMinorUnits: 3000, minimumBillableMinutes: 30, roundingIncrementMinutes: 15 };

  it('applies the minimum first and the rounding step after', () => {
    expect(tariffPriceForMinutes(tariff, 60)).toBe(3000);
    expect(tariffPriceForMinutes(tariff, 10)).toBe(1500);
    expect(tariffPriceForMinutes(tariff, 31)).toBe(1500 + 15 * 50);
    expect(tariffPriceForMinutes({ ...tariff, roundingIncrementMinutes: 0 }, 31)).toBe(31 * 50);
  });

  it('prices nothing for a non-positive duration', () => {
    expect(tariffPriceForMinutes(tariff, 0)).toBe(0);
    expect(tariffPriceForMinutes(tariff, -5)).toBe(0);
  });
});

describe('serverBillingMode', () => {
  it('sends a guest paying for fixed time as cash up front, and an open tab or a comp as the empty mode', () => {
    expect(serverBillingMode('guest', 'fixed', false)).toBe('prepaid_cash');
    expect(serverBillingMode('guest', 'open', false)).toBe('');
    expect(serverBillingMode('guest', 'fixed', true)).toBe('');
    expect(serverBillingMode('prepaid_wallet', 'fixed', false)).toBe('prepaid_wallet');
  });
});

describe('shouldReloadFloorMapAfterDeviceStatus', () => {
  const seat = { id: 's', zone: 'A', name: 'PC-01', tone: 'ready', stateLabel: '', player: '', remaining: '', device: '', command: '', app: '' } as SeatSummary;
  const status = { organizationId: 'o', branchId: 'b', deviceId: 'd', machineName: 'PC-01', isOnline: true, isLocked: false, observedAtUtc: '2026-09-30T10:00:00Z' };

  // Снятый или возвращённый киоск по онлайну и блокировке не вывести — карту перечитывают.
  it('reloads the map when the kiosk flag flips, and only then', () => {
    expect(shouldReloadFloorMapAfterDeviceStatus(seat, status)).toBe(false);
    expect(shouldReloadFloorMapAfterDeviceStatus(seat, { ...status, isKioskAbsent: true })).toBe(true);
    expect(shouldReloadFloorMapAfterDeviceStatus({ ...seat, isKioskAbsent: true }, status)).toBe(true);
    expect(shouldReloadFloorMapAfterDeviceStatus({ ...seat, isKioskAbsent: true }, { ...status, isKioskAbsent: true })).toBe(false);
  });

  // Запертый ПК с сессией шлёт сердцебиение каждые секунды — карту перечитывает только перемена.
  it('reloads once when a PC with a session locks, not on every heartbeat', () => {
    const locked = { ...status, isLocked: true };
    const playing = { ...seat, tone: 'active', activeSessionId: 'x', command: 'Lease fresh' } as SeatSummary;
    expect(shouldReloadFloorMapAfterDeviceStatus({ ...playing, isDeviceLocked: false }, locked)).toBe(true);
    expect(shouldReloadFloorMapAfterDeviceStatus({ ...playing, isDeviceLocked: true }, locked)).toBe(false);
    // Ждём ответа ПК — перечитываем, пока не ответил.
    expect(shouldReloadFloorMapAfterDeviceStatus({ ...playing, tone: 'pending', isDeviceLocked: true }, locked)).toBe(true);
  });
});

it('formatMoney treats null/missing as zero in the fallback currency', () => {
  expect(formatMoney(null, 'TJS')).toBe('0 с.');
  expect(formatMoney({ currencyCode: 'TJS', minorUnits: 1200 }, 'USD')).toBe('12 с.');
});
