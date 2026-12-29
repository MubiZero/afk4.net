import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { PaymentDialog } from './PaymentDialog';
import { Dialog } from '@afk4/ui/react';
import { optionLabels } from '@afk4/ui/react/testing';

afterEach(cleanup);

describe('PaymentDialog split method choices', () => {
  it('renders each method once and disables Add after all methods are selected', () => {
    render(
      <I18nProvider initialLocale="ru">
        <PaymentDialog
          lines={[{ label: 'Cola', amountMinorUnits: 10_000 }]}
          dueLabel="Итого"
          grandTotalMinorUnits={10_000}
          currencyCode="TJS"
          walletBalanceMinorUnits={20_000}
          allowSplit
          disabled={false}
          onCancel={() => undefined}
          onConfirm={() => undefined}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Смешанно' }));
    const add = screen.getByRole('button', { name: /Ещё способ/ });
    fireEvent.click(add);
    fireEvent.click(add);

    const selects = screen.getAllByRole('combobox', { name: 'Способ оплаты' });
    expect(selects).toHaveLength(3);
    expect(selects.map((select) => select.textContent)).toEqual(['Наличные', 'Карта', 'Баланс']);
    expect(add).toBeDisabled();
    expect(optionLabels(selects[0]!)).toEqual(['Наличные']);
  });
});

describe('PaymentDialog keyboard', () => {
  const renderInDialog = (paid: unknown[]) => render(
    <I18nProvider initialLocale="ru">
      <Dialog title="Оплата" onClose={() => undefined}>
        <PaymentDialog
          lines={[{ label: 'Cola', amountMinorUnits: 600 }]}
          dueLabel="Итого"
          grandTotalMinorUnits={600}
          currencyCode="TJS"
          walletBalanceMinorUnits={null}
          allowSplit
          disabled={false}
          onCancel={() => undefined}
          onConfirm={(payments) => paid.push(payments)}
        />
      </Dialog>
    </I18nProvider>
  );

  it('focuses the tendered field and accepts the payment on Enter', () => {
    const paid: unknown[] = [];
    renderInDialog(paid);

    const tendered = screen.getByRole('textbox', { name: 'Получено' });
    expect(document.activeElement).toBe(tendered);
    fireEvent.submit(tendered.closest('form')!);
    expect(paid).toHaveLength(1);
  });

  // Сканер «печатает» код и жмёт Enter: без защиты штрих-код становился суммой и принимал оплату.
  it('ignores a barcode scanned over the dialog', () => {
    const paid: unknown[] = [];
    renderInDialog(paid);
    const tendered = screen.getByRole('textbox', { name: 'Получено' }) as HTMLInputElement;

    // Первый символ браузер успевает вписать в поле.
    fireEvent.keyDown(tendered, { key: '4' });
    fireEvent.change(tendered, { target: { value: '4' } });
    for (const key of '600000000017') expect(fireEvent.keyDown(tendered, { key })).toBe(false);
    expect(fireEvent.keyDown(tendered, { key: 'Enter' })).toBe(false);

    expect(tendered.value).toBe('6');
    expect(screen.getByRole('status').textContent).toContain('товар не добавлен');
    expect(paid).toHaveLength(0);
  });

  it('returns focus to the opener after closing', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const view = renderInDialog([]);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
