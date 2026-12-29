import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { Dialog } from '@afk4/ui/react';
import { CashMetricStrip, CashRegisterRows, CashTerminalSplit } from './CashTerminalFrame';

afterEach(cleanup);

describe('CashMetricStrip', () => {
  // Тонов у полосы больше нет: «Изъято» и «Возвраты» красным читались как ошибка.
  it('renders metrics with their details and no alarm colour', () => {
    render(<CashMetricStrip ariaLabel="Ключевые показатели смены" items={[
      { label: 'Выручка', value: '1 230 с.' },
      { label: 'Расхождение', value: '−50 с.', detail: 'Требует сверки' }
    ]} />);
    expect(screen.getByLabelText('Ключевые показатели смены')).toBeInTheDocument();
    expect(screen.getByText('−50 с.').closest('.cash-terminal-metric')?.className).toBe('cash-terminal-metric');
    expect(screen.getByText('Требует сверки')).toBeInTheDocument();
  });
});

describe('CashRegisterRows', () => {
  const rows = [{ id: 'a' }, { id: 'b' }];

  it('selects a row without changing its semantic role', () => {
    const onSelect = mock();
    render(<CashRegisterRows rows={rows} selectedId="a" getId={(row) => row.id} renderRow={(row) => <span>{row.id}</span>} onSelect={onSelect} ariaLabel="Операции" />);
    fireEvent.click(screen.getByRole('row', { name: 'b' }));
    expect(onSelect).toHaveBeenCalledWith('b');
    expect(screen.getByRole('row', { name: 'a' })).toHaveAttribute('aria-selected', 'true');
  });

  it('moves focus and selection with ArrowDown', () => {
    const onSelect = mock();
    render(<CashRegisterRows rows={rows} selectedId="a" getId={(row) => row.id} renderRow={(row) => <span>{row.id}</span>} onSelect={onSelect} ariaLabel="Операции" />);
    const first = screen.getByRole('row', { name: 'a' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenCalledWith('b');
    expect(screen.getByRole('row', { name: 'b' })).toHaveFocus();
  });
});

describe('CashTerminalSplit', () => {
  it('renders a stable inspector and closes it explicitly', () => {
    const onClose = mock();
    render(<I18nProvider initialLocale="ru"><CashTerminalSplit inspectorLabel="Детали выбранной записи" register={<div>Реестр</div>} inspector={<div>Деталь</div>} inspectorOpen onCloseInspector={onClose} /></I18nProvider>);
    expect(screen.getByLabelText('Детали выбранной записи')).toHaveTextContent('Деталь');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes an open inspector with Escape', () => {
    const onClose = mock(() => {});
    render(<I18nProvider initialLocale="ru"><CashTerminalSplit inspectorLabel="Детали" register={<div>Register</div>} inspector={<div>Detail</div>} inspectorOpen onCloseInspector={onClose} /></I18nProvider>);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the inspector alone while a dialog above it takes Escape', () => {
    const onClose = mock(() => {});
    const onDialogClose = mock(() => {});
    const view = (dialog: boolean) => <I18nProvider initialLocale="ru"><CashTerminalSplit inspectorLabel="Детали" register={<div>Register</div>} inspector={dialog ? <Dialog title="Возврат" onClose={onDialogClose} /> : <div />} inspectorOpen onCloseInspector={onClose} /></I18nProvider>;
    const { rerender } = render(view(false));
    rerender(view(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
