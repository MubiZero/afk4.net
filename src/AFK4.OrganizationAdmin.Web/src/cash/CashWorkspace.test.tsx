import { afterEach, describe, expect, it } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { CashWorkspace } from './CashWorkspace';
import { ToastProvider } from '@afk4/ui/react';

afterEach(cleanup);

const permissions = [
  'organization.pos.sales.create',
  'organization.shop.orders.serve',
  'organization.receipts.view'
];

function renderCash(openOrder: { orderId: string } | null) {
  const session = { permissions, organizationId: 'o' } as never;
  return (
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <CashWorkspace backend={null} currencyCode="TJS" session={session} openOrder={openOrder} />
      </ToastProvider>
    </I18nProvider>
  );
}

describe('CashWorkspace · заказ из палитры', () => {
  // Лента заказов живёт во вкладке «Продажи»: заказ из палитры открывается там, даже если касса
  // осталась на чеках.
  it('переключает кассу на продажи, где лента заказов', () => {
    const view = render(renderCash(null));
    fireEvent.click(screen.getByRole('tab', { name: 'Чеки' }));
    expect(document.querySelector('section.pos-orders-ticker')).toBeNull();

    view.rerender(renderCash({ orderId: 'o1' }));

    expect(document.querySelector('section.pos-orders-ticker')).not.toBeNull();
  });
});

// Шесть вкладок подряд администратор не держал в голове (владелец, 20.12): наверху три дела —
// продажа, смена, чеки, — а движение наличных и согласования второй строкой внутри своего дела.
describe('CashWorkspace · три дела наверху', () => {
  it('операции, чеки и согласования лежат внутри своего дела, у каждой свои права', () => {
    const session = { permissions: ['organization.reports.view', 'organization.receipts.view', 'organization.billing.money_action.approve'], organizationId: 'o' } as never;
    render(
      <I18nProvider initialLocale="ru">
        <ToastProvider>
          <CashWorkspace backend={null} currencyCode="TJS" session={session} />
        </ToastProvider>
      </I18nProvider>
    );
    const top = screen.getByRole('tablist', { name: 'Касса' });
    expect(within(top).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Смена', 'Чеки']);
    expect(within(screen.getByRole('tablist', { name: 'Смена' })).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Итоги смены', 'Движение наличных']);
    fireEvent.click(within(top).getByRole('tab', { name: 'Чеки' }));
    expect(within(screen.getByRole('tablist', { name: 'Чеки' })).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Все чеки', 'Согласования']);
    expect(screen.queryByRole('tab', { name: 'Журнал кассы' })).toBeNull();
  });

  it('чек из палитры открывает вкладку «Чеки»', () => {
    const session = { permissions: ['organization.reports.view', 'organization.receipts.view'], organizationId: 'o' } as never;
    const ui = (openReceipt: { receiptId: string } | null) => (
      <I18nProvider initialLocale="ru">
        <ToastProvider>
          <CashWorkspace backend={null} currencyCode="TJS" session={session} openReceipt={openReceipt} />
        </ToastProvider>
      </I18nProvider>
    );
    const view = render(ui(null));
    expect(screen.getByRole('tab', { name: 'Смена' })).toHaveAttribute('aria-selected', 'true');
    view.rerender(ui({ receiptId: 'r1' }));
    expect(screen.getByRole('tab', { name: 'Чеки' })).toHaveAttribute('aria-selected', 'true');
  });
});

// Отклонённое без связи проводит тот, кто сажает гостей: бухгалтеру список отвечал бы отказом в правах.
describe('CashWorkspace · отклонённое без связи', () => {
  it('смотрящему смену без права сажать список не запрашивается', async () => {
    const urls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      const rejected = String(input).endsWith('/offline-journal/rejected');
      return new Response(rejected ? '[]' : '{}', { status: rejected ? 200 : 503, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const backend = (perms: string[]) => ({
      branchId: 'b',
      config: { platformBaseUrl: 'https://platform.test/', currencyCode: 'TJS', organizationId: 'o', branchId: 'b' },
      session: { permissions: perms, organizationId: 'o', accessToken: 't', staffUserId: 's' }
    }) as never;
    const show = async (perms: string[]) => {
      urls.length = 0;
      const context = backend(perms);
      render(
        <I18nProvider initialLocale="ru">
          <ToastProvider>
            <CashWorkspace backend={context} currencyCode="TJS" session={(context as { session: never }).session} />
          </ToastProvider>
        </I18nProvider>
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      cleanup();
      return urls.some((url) => url.endsWith('/offline-journal/rejected'));
    };
    try {
      expect(await show(['organization.shifts.view'])).toBe(false);
      expect(await show(['organization.shifts.view', 'organization.sessions.start'])).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('CashWorkspace · заявки на пополнение', () => {
  it('число ждущих стоит на вкладке «Пополнения», пока она не открыта', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => new Response(
      String(input).includes('top-up-intents') ? JSON.stringify([{ paymentIntentId: 'i1' }, { paymentIntentId: 'i2' }]) : '[]',
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;
    try {
      const session = { permissions: ['organization.pos.sales.create', 'organization.players.view', 'organization.billing.wallet.top_up'], organizationId: 'o', accessToken: 't' };
      const backend = { config: { platformBaseUrl: 'http://localhost:5074/', currencyCode: 'TJS' }, branchId: 'b1', session };
      render(
        <I18nProvider initialLocale="ru">
          <ToastProvider>
            <CashWorkspace backend={backend as never} currencyCode="TJS" session={session as never} />
          </ToastProvider>
        </I18nProvider>
      );
      expect(await screen.findByRole('tab', { name: /Пополнения\s*2/ })).toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
