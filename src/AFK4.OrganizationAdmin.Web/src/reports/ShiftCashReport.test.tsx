import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator, I18nProvider } from '@afk4/i18n';
import { ShiftCashReport } from './ShiftCashReport';

const originalFetch = globalThis.fetch;
const t = createTranslator('ru');
const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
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

// Список смен — один запрос, операции выбранной смены — другой.
function serve(report: object, operations: object[], totalRows = operations.length) {
  globalThis.fetch = (async (input: RequestInfo | URL) => new Response(JSON.stringify(
    String(input instanceof Request ? input.url : input).includes('/cash-operations')
      ? { rows: operations, totalRows, cashInTotal: money(30000), cashOutTotal: money(-500) }
      : report
  ), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
}

afterEach(() => { cleanup(); globalThis.fetch = originalFetch; });

// По одному комментарию нужную операцию при расхождении кассы не найти.
describe('ShiftCashReport', () => {
  it('shows what each cash operation was, who did it and a signed amount, even without a comment', async () => {
    const operation = (operationId: string, sourceType: string, operationType: string, minorUnits: number, reason: string) => ({
      operationId, organizationId: 'org-1', branchId: 'branch-1', shiftId: 'shift-1', createdByStaffUserId: 'staff-1',
      sourceType, operationType, cashImpact: money(minorUnits), reason, createdAtUtc: '2026-07-29T10:00:00Z', createdByDisplayName: 'Анна'
    });
    serve({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe' },
      shifts: [{ shiftId: 'shift-1', state: 'open', expectedCash: money(0), countedCash: null, difference: null, openedAtUtc: '2026-07-29T05:00:00Z' }],
      cashOperations: [], cashInTotal: money(10000), cashOutTotal: money(-1200), netCashTotal: money(8800)
    }, [
      operation('1', 'ledger_entry', 'top_up', 10000, 'VIP клиент'),
      operation('2', 'cash_movement', 'cash_out', -500, ''),
      operation('3', 'pos_payment', 'refund', -700, '')
    ]);

    render(<I18nProvider initialLocale="ru"><ShiftCashReport backend={backend as never} currencyCode="TJS" /></I18nProvider>);

    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['Пополнение', 'Изъятие', 'Возврат по чеку']);
    expect(rows[0].textContent).toContain('Анна');
    expect(rows[0].textContent).toContain('VIP клиент');
    expect(rows[0].textContent).toContain('+100');
    expect(rows[1].textContent).not.toContain('cash_out');
    // Под списком смены — её же итоги, а не отфильтрованные по датам итоги периода.
    expect(screen.getByText(/По этой смене: приход 300.*расход 5/)).toBeInTheDocument();
    expect(screen.queryByText(/приход 100/)).not.toBeInTheDocument();
  });

  // Владелец открывает отчёт после недостачи: чья смена, кто закрыл, кто и почему подписал.
  it('names whose shift it is, who closed it, the starting cash and the signature', async () => {
    serve({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe' },
      shifts: [{
        shiftId: 'shift-1', state: 'closed', startingCash: money(20000), expectedCash: money(30000), countedCash: money(29000),
        difference: money(-1000), openedAtUtc: '2026-07-29T05:00:00Z', closedAtUtc: '2026-07-29T17:00:00Z',
        openedByStaffUserId: 'a', closedByStaffUserId: 'b', openedByName: 'Фаррух', closedByName: 'Мадина',
        signOffStaffUserId: 'b', signOffName: 'Мадина', signOffReason: 'недостача'
      }],
      cashOperations: [], cashInTotal: money(0), cashOutTotal: money(0), netCashTotal: money(0)
    }, []);

    render(<I18nProvider initialLocale="ru"><ShiftCashReport backend={backend as never} currencyCode="TJS" /></I18nProvider>);

    expect((await screen.findByRole('button', { name: /Фаррух/ })).textContent).toMatch(/29 июл.* - 29 июл/);
    expect(screen.getByText('Открыл смену').nextSibling?.textContent).toBe('Фаррух');
    expect(screen.getByText('Мадина (подписал сам)')).toBeInTheDocument();
    expect(screen.getByText('недостача')).toBeInTheDocument();
    expect(screen.getByText('Старт наличных').nextSibling?.textContent).toContain('200');
  });

  it('says how many operations of the shift are not on the screen', async () => {
    serve({
      period: { fromDate: '2026-07-28', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe' },
      shifts: [{ shiftId: 'shift-old', state: 'closed', expectedCash: money(0), countedCash: money(0), difference: money(0), openedAtUtc: '2026-07-28T05:00:00Z' }],
      cashOperations: [], cashInTotal: money(100), cashOutTotal: money(0), netCashTotal: money(100)
    }, [{
      operationId: '1', organizationId: 'org-1', branchId: 'branch-1', shiftId: 'shift-old', createdByStaffUserId: 'staff-1',
      sourceType: 'cash_movement', operationType: 'cash_in', cashImpact: money(100), reason: '', createdAtUtc: '2026-07-28T10:00:00Z', createdByDisplayName: 'Анна'
    }], 250);

    render(<I18nProvider initialLocale="ru"><ShiftCashReport backend={backend as never} currencyCode="TJS" /></I18nProvider>);

    expect(await screen.findByText(t('op.reports.shown', { shown: 1, total: 250 }))).toBeInTheDocument();
    expect(screen.queryByText(t('op.reports.shifts.noOperations'))).not.toBeInTheDocument();
  });
});
