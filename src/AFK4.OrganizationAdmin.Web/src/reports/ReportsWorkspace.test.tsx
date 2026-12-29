import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { ReportsWorkspace } from './ReportsWorkspace';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
    const period = { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe', fromUtc: '2026-07-28T19:00:00Z', toUtc: '2026-07-29T19:00:00Z' };
    const shift = { shiftId: 'shift-closed', state: 'closed', openedByStaffUserId: 'staff-1', expectedCash: money(10000), countedCash: money(9500), difference: money(-500), cashMovementsTotal: money(0), posCashPaymentsTotal: money(0), posRefundsTotal: money(0), billingCashImpactTotal: money(0), openedAtUtc: '2026-07-29T05:00:00Z', closedAtUtc: '2026-07-29T10:00:00Z' };
    const body = url.includes('/workspace/summary')
      ? { period, attentionTotalCount: 1, attentionItems: [{ kind: 'shift_discrepancy', title: 'Смена', detail: 'Расхождение', targetId: 'shift-closed', amount: money(-500) }], figures: { netRevenue: money(10000), gameplayRevenue: money(6000), posNetSales: money(4000), gameplaySeconds: 7200, tournamentRevenue: money(0) }, trend: [{ date: '2026-07-29', netRevenue: money(10000) }], activeShift: { shiftId: 'shift-open', openedByStaffUserId: 'staff-1', openedAtUtc: '2026-07-29T05:00:00Z', expectedCash: money(10000), isProvisional: true } }
      : url.includes('/report-schedules')
        ? []
      : url.includes('/workspace/shifts-cash')
        ? { period, shifts: [shift], cashOperations: [], cashInTotal: money(0), cashOutTotal: money(0), netCashTotal: money(0) }
        : { period, grossRevenue: money(10500), refunds: money(-500), netRevenue: money(10000), gameplayRevenue: money(6000), gameplaySeconds: 7200, posNetSales: money(4000), tournamentRevenue: money(0), comparison: { previousNetRevenue: money(8000), differenceMinorUnits: 2000, changePercent: 25 }, sources: [{ source: 'gameplay', revenue: money(6000) }, { source: 'pos', revenue: money(4000) }], paymentMethods: [{ key: 'cash', label: 'Наличные', revenue: money(4000) }], operators: [{ key: 'staff-1', label: 'Owner', revenue: money(10000) }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(async () => {
  // Дать доехать перечитыванию после действия: иначе оно уходит в fetch следующего файла.
  await new Promise((resolve) => setTimeout(resolve, 0));
  cleanup();
  globalThis.fetch = originalFetch;
});

function backendWith(permissions: string[]) {
  return {
    config: { platformBaseUrl: 'https://platform.test', currencyCode: 'TJS' },
    session: {
      staffUserId: 'staff-1', organizationId: 'org-1', displayName: 'Owner',
      permissions, accessToken: 'token', accessTokenExpiresAtUtc: '2099-01-01T00:00:00Z',
      refreshToken: 'refresh', refreshTokenExpiresAtUtc: '2099-02-01T00:00:00Z', branchIds: ['branch-1']
    },
    branchId: 'branch-1'
  } as never;
}

describe('ReportsWorkspace', () => {
  it('shows exactly the approved owner report tabs with Summary selected', async () => {
    render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.reports.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);

    const tabs = screen.getAllByRole('tab');
    // «Рассылки» и «Отчёты на почту» были одним экраном под двумя именами — осталось второе.
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Сегодня', 'Сводка', 'Смены и касса', 'Выручка', 'Время игры', 'Действия сотрудников', 'Отчёты владельцу']);
    // Первым открывается «Сегодня»: дела прямо сейчас и список запуска клуба.
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Сводка' }));
    // Шапка раздела — «Отчёты»; имя вкладки внутри не повторяется заголовком с подписью.
    expect(screen.getByRole('heading', { level: 1, name: 'Отчёты' })).toBeInTheDocument();
    expect(screen.queryByText('Главное за выбранный день')).toBeNull();
    expect(screen.queryByText('Журнал')).not.toBeInTheDocument();
    expect(screen.queryByText('Действия операторов')).not.toBeInTheDocument();
    expect(await screen.findByText('Требуют проверки: 1')).toBeInTheDocument();
    expect(screen.getAllByText('100 с.')).toHaveLength(2);
    expect(screen.getByText('7 дней')).toBeInTheDocument();
  });

  // Сводка: главные цифры первыми, «требуют проверки» — компактным списком под ними; деньги за игру
  // подписаны как деньги, а кнопка у идущей смены не обещает открыть новую.
  it('ставит выручку над списком проверки и называет деньги и переход честно', async () => {
    const { container } = render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.reports.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Сводка' }));
    await screen.findByText('Требуют проверки: 1');
    const summary = container.querySelector('.reports-summary')!;
    expect(summary.firstElementChild).toHaveClass('reports-figures');
    expect(screen.getByText('Выручка за игру')).toBeInTheDocument();
    expect(screen.getByText('Товары и услуги')).toBeInTheDocument();
    expect(screen.queryByText('Игровое время')).toBeNull();
    expect(screen.getByRole('button', { name: 'Перейти к смене' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открыть смену' })).toBeNull();
  });

  it('switches between the three report panels', async () => {
    render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.reports.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);

    fireEvent.click(screen.getByRole('tab', { name: 'Смены и касса' }));
    expect(screen.getByRole('tabpanel', { name: 'Смены и касса' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Выручка' }));
    expect(screen.getByRole('tabpanel', { name: 'Выручка' })).toBeInTheDocument();
    // «Игровые часы» здесь и «Часов игры» во вкладке «Время игры» — одно число под одним именем.
    expect(await screen.findByText('Часы игры')).toBeInTheDocument();
    expect(screen.getByText('+25%')).toBeInTheDocument();
  });

  // Расписания рассылок были доступны только запросом к API руками: сервер умел их заводить,
  // хранить и слать письма, а экрана не существовало вовсе.
  it('открывает расписания рассылок и заводит одно', async () => {
    const posts: { url: string; body: unknown }[] = [];
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('/report-schedules') && init?.method === 'POST') {
        posts.push({ url, body: JSON.parse(String(init.body)) as unknown });
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/report-schedules')) {
        return new Response(JSON.stringify(posts.length === 0 ? [] : [{
          reportScheduleId: 's1', organizationId: 'org-1', branchId: 'branch-1',
          reportType: 'shifts', frequency: 'daily', isActive: true,
          nextRunUtc: '2026-07-30T03:00:00Z', lastRunUtc: null, createdAtUtc: '2026-07-29T10:00:00Z'
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return previousFetch(input, init);
    }) as typeof fetch;

    render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.reports.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Отчёты владельцу' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Завести рассылку' }));

    // Частота теперь живёт в выборе в самой строке, а не в её тексте: её можно менять.
    expect(await screen.findByRole('combobox', { name: 'Частота рассылки «Смены»' })).toHaveTextContent('Каждый день');
    await screen.findByText(/следующее письмо/);
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ organizationId: 'org-1', reportType: 'shifts', frequency: 'daily' });
  });

  // Вторая такая же рассылка означала бы два одинаковых письма владельцу каждый период.
  it('не даёт завести вторую такую же рассылку', async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('/report-schedules')) {
        return new Response(JSON.stringify([{
          reportScheduleId: 's1', organizationId: 'org-1', branchId: 'branch-1',
          reportType: 'shifts', frequency: 'daily', isActive: true,
          nextRunUtc: '2026-07-30T03:00:00Z', lastRunUtc: null, createdAtUtc: '2026-07-29T10:00:00Z'
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return previousFetch(input, init);
    }) as typeof fetch;

    render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.reports.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Отчёты владельцу' }));

    // Проверяется атрибут, а не сам элемент: при провале toBeDisabled печатает найденный узел
    // вместе с привязанной к нему фиброй React, и вывод сообщения об ошибке подвешивает прогон.
    const create = await screen.findByRole('button', { name: 'Завести рассылку' });
    expect(create.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText('Такая рассылка уже заведена: вторая означала бы два одинаковых письма.') !== null).toBe(true);
  });

  it('does not grant Reports from audit permission', () => {
    render(<I18nProvider initialLocale="ru"><ReportsWorkspace backend={backendWith(['organization.audit.view'])} currencyCode="TJS" onNavigate={() => {}} onOpenSeat={() => {}} /></I18nProvider>);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText('Нет доступа к отчётам')).toBeInTheDocument();
  });
});
