import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { GameplayTimeReport } from './GameplayTimeReport';
import { OperatorActionsReport } from './OperatorActionsReport';
import { ShiftCashReport } from './ShiftCashReport';

const originalFetch = globalThis.fetch;
let requestedUrls: string[] = [];
// Сколько раз подряд план зала ответит отказом — для проверки частичного сбоя.
let floorMapFailures = 0;

const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });

const gameplayReport = {
  limit: 200,
  totalDurationSeconds: 7200,
  totalPackageSeconds: 3600,
  totalBonusSeconds: 1800,
  gameplayRevenueTotal: money(60000),
  rows: [
    {
      sessionId: 'session-1', organizationId: 'org-1', branchId: 'branch-1',
      seatId: 'seat-1', deviceId: 'device-1', createdByStaffUserId: 'staff-1',
      playerKind: 'guest', playerAccountId: null, state: 'ended',
      durationSeconds: 3600, packageSeconds: 0, bonusSeconds: 0, gameplayRevenue: money(20000),
      startedAtUtc: '2026-07-29T10:00:00Z', endedAtUtc: '2026-07-29T11:00:00Z', endsAtUtc: null
    }
  ]
};

const actionsReport = {
  limit: 200,
  totalActionCount: 12,
  rows: [
    {
      actorStaffUserId: 'staff-1', actorDisplayName: 'Cashier One', action: 'reservations.cancel',
      outcome: 'Denied', count: 3, firstAtUtc: '2026-07-29T10:00:00Z', lastAtUtc: '2026-07-29T18:00:00Z'
    }
  ]
};

beforeEach(() => {
  requestedUrls = [];
  floorMapFailures = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    requestedUrls.push(url);
    if (url.includes('/floor-map') && floorMapFailures > 0) {
      floorMapFailures -= 1;
      return new Response('{}', { status: 500, statusText: 'Internal Server Error', headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/export.csv')) {
      return new Response('seat,hours\nPC-01,1', { status: 200, headers: { 'Content-Type': 'text/csv' } });
    }
    const body = url.includes('/floor-map')
      ? { branchId: 'branch-1', branchName: 'Главный', zones: [], seats: [{ seatId: 'seat-1', seatName: 'PC-01', zoneId: 'z1', zoneName: 'Зал', sortOrder: 1, state: 'Maintenance', deviceId: null, deviceName: null, isDeviceOnline: null, isDeviceLocked: null, lastHeartbeatAtUtc: null, agentVersion: null, shellVersion: null, activeSessionId: null, remainingSeconds: null }] }
      : url.includes('/reports/gameplay-time')
        ? gameplayReport
        : actionsReport;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => { cleanup(); globalThis.fetch = originalFetch; });

const backend = {
  config: { platformBaseUrl: 'https://platform.test', currencyCode: 'TJS' },
  session: {
    staffUserId: 'staff-1', organizationId: 'org-1', displayName: 'Owner',
    permissions: ['organization.reports.view'], accessToken: 'token',
    accessTokenExpiresAtUtc: '2099-01-01T00:00:00Z', refreshToken: 'refresh',
    refreshTokenExpiresAtUtc: '2099-02-01T00:00:00Z', branchIds: ['branch-1']
  },
  branchId: 'branch-1'
} as never;

describe('GameplayTimeReport', () => {
  it('показывает итоги за период и сессии', async () => {
    render(<I18nProvider initialLocale="ru"><GameplayTimeReport backend={backend} /></I18nProvider>);

    expect(await screen.findByText('Часы игры')).toBeInTheDocument();
    expect(screen.getByText('Выручка за игру')).toBeInTheDocument();
    // 7200 секунд — это два часа, а не «7200».
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
  });

  // Сессия называет место идентификатором. Имя места лежит в плане зала — без него отчёт не
  // отвечает на свой главный вопрос: какой ПК столько наиграл.
  it('называет место по имени, а не идентификатором', async () => {
    render(<I18nProvider initialLocale="ru"><GameplayTimeReport backend={backend} /></I18nProvider>);

    expect(await screen.findByText('PC-01')).toBeInTheDocument();
    expect(screen.queryByText('seat-1')).not.toBeInTheDocument();
  });

  // План зала нужен отчёту только ради имён мест. Его отказ не должен прятать сам отчёт, но и
  // молчать нельзя: колонка «Место» из одних прочерков без объяснения читается как «ПК не было».
  it('отказ плана зала не прячет отчёт, называет причину и повторяет только план', async () => {
    floorMapFailures = 1;
    render(<I18nProvider initialLocale="ru"><GameplayTimeReport backend={backend} /></I18nProvider>);

    expect(await screen.findByText('Часы игры')).toBeInTheDocument();
    expect(await screen.findByText(/Не удалось загрузить названия мест/)).toHaveTextContent('Сервер вернул ошибку. Повторите позже.');

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByText('PC-01')).toBeInTheDocument();
    expect(requestedUrls.filter((url) => url.includes('/floor-map'))).toHaveLength(2);
    expect(requestedUrls.filter((url) => url.includes('/reports/gameplay-time'))).toHaveLength(1);
  });

  it('спрашивает у сервера сутки целиком, а не одну полночь', async () => {
    render(<I18nProvider initialLocale="ru"><GameplayTimeReport backend={backend} /></I18nProvider>);

    await screen.findByText('PC-01');
    const reportUrl = requestedUrls.find((url) => url.includes('/reports/gameplay-time'))!;
    expect(reportUrl).toContain('fromUtc=');
    expect(decodeURIComponent(reportUrl)).toContain('T23:59:59.999Z');
  });

  it('выгружает тот же период в CSV', async () => {
    render(<I18nProvider initialLocale="ru"><GameplayTimeReport backend={backend} /></I18nProvider>);

    await screen.findByText('PC-01');
    fireEvent.click(screen.getByRole('button', { name: 'Экспорт CSV' }));

    await waitFor(() => expect(requestedUrls.some((url) => url.includes('/reports/gameplay-time/export.csv'))).toBe(true));
  });
});

describe('OperatorActionsReport', () => {
  it('показывает, кто что делал и чем это кончилось', async () => {
    render(<I18nProvider initialLocale="ru"><OperatorActionsReport backend={backend} /></I18nProvider>);

    // Действие приходит кодом аудита — на экране оно словами, код остаётся подсказкой.
    expect((await screen.findByText('Бронь отменена')).getAttribute('title')).toBe('reservations.cancel');
    expect(screen.queryByText('reservations.cancel')).not.toBeInTheDocument();
    // Итог приходит машинным словом Denied — на экране оно должно быть по-русски.
    expect(screen.getByText('Отказано')).toBeInTheDocument();
    expect(screen.queryByText('Denied')).not.toBeInTheDocument();
    expect(screen.getByText('Администратор смены')).toBeInTheDocument();
  });

  it('выгружает тот же период в CSV', async () => {
    render(<I18nProvider initialLocale="ru"><OperatorActionsReport backend={backend} /></I18nProvider>);

    await screen.findByText('Бронь отменена');
    fireEvent.click(screen.getByRole('button', { name: 'Экспорт CSV' }));

    await waitFor(() => expect(requestedUrls.some((url) => url.includes('/reports/operator-actions/export.csv'))).toBe(true));
  });

  // Без права на отчёт «Повторить» только крутит тот же отказ. Экран называет причину и того,
  // к кому идти за доступом, а кнопки не показывает.
  it('на отказ по правам не предлагает повтор и говорит, к кому идти', async () => {
    globalThis.fetch = (async () => new Response('{}', { status: 403, statusText: 'Forbidden', headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
    render(<I18nProvider initialLocale="ru"><OperatorActionsReport backend={backend} /></I18nProvider>);

    expect(await screen.findByText('Недостаточно прав для этого действия.')).toBeInTheDocument();
    expect(screen.getByText('Попросите доступ у управляющего или владельца клуба.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  });

  it('на сбой сервера предлагает повтор', async () => {
    globalThis.fetch = (async () => new Response('{}', { status: 503, statusText: 'Service Unavailable', headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
    render(<I18nProvider initialLocale="ru"><OperatorActionsReport backend={backend} /></I18nProvider>);

    expect(await screen.findByText('Сервер вернул ошибку. Повторите позже.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });
});

// По одному комментарию нужную операцию при расхождении кассы не найти.
describe('ShiftCashReport', () => {
  it('shows what each cash operation was, who did it and a signed amount, even without a comment', async () => {
    const operation = (operationId: string, sourceType: string, operationType: string, minorUnits: number, reason: string) => ({
      operationId, organizationId: 'org-1', branchId: 'branch-1', shiftId: 'shift-1', createdByStaffUserId: 'staff-1',
      sourceType, operationType, cashImpact: money(minorUnits), reason, createdAtUtc: '2026-07-29T10:00:00Z', createdByDisplayName: 'Cashier One'
    });
    globalThis.fetch = (async () => new Response(JSON.stringify({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe' },
      shifts: [{ shiftId: 'shift-1', state: 'open', expectedCash: money(0), countedCash: null, difference: null, openedAtUtc: '2026-07-29T05:00:00Z' }],
      cashOperations: [
        operation('1', 'ledger_entry', 'top_up', 10000, 'VIP клиент'),
        operation('2', 'cash_movement', 'cash_out', -500, ''),
        operation('3', 'pos_payment', 'refund', -700, '')
      ],
      cashInTotal: money(10000), cashOutTotal: money(-1200), netCashTotal: money(8800)
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;

    render(<I18nProvider initialLocale="ru"><ShiftCashReport backend={backend as never} currencyCode="TJS" /></I18nProvider>);

    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['Пополнение', 'Изъятие', 'Возврат по чеку']);
    expect(rows[0].textContent).toContain('Анна');
    expect(rows[0].textContent).toContain('VIP клиент');
    expect(rows[0].textContent).toContain('+100');
    expect(rows[1].textContent).not.toContain('cash_out');
    expect(screen.getByText(/За весь период: приход 100/)).toBeInTheDocument();
  });
});
