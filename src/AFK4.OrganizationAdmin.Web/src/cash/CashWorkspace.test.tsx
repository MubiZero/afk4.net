import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
