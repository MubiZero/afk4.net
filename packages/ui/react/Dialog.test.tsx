import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { Dialog } from './Dialog';

describe('Dialog', () => {
  it('focuses the content first, not the close button', () => {
    render(<I18nProvider initialLocale="ru"><Dialog title="Пополнение" onClose={() => {}}><input aria-label="Сумма" /></Dialog></I18nProvider>);
    expect(document.activeElement).toBe(screen.getByLabelText('Сумма'));
  });

  it('closes on Escape and on the backdrop', () => {
    const onClose = mock(() => {});
    render(<I18nProvider initialLocale="ru"><Dialog title="Окно" onClose={onClose} /></I18nProvider>);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.querySelector('.panel-modal-backdrop')!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('cannot be closed at all while closeDisabled', () => {
    const onClose = mock(() => {});
    render(<I18nProvider initialLocale="ru"><Dialog title="Оплата" closeDisabled onClose={onClose} /></I18nProvider>);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.querySelector('.panel-modal-backdrop')!);
    expect(screen.getByRole('button', { name: 'Закрыть' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('returns focus to the opener when it closes', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<I18nProvider initialLocale="ru"><Dialog title="Окно" onClose={() => {}}><button>Да</button></Dialog></I18nProvider>);
    expect(document.activeElement).not.toBe(opener);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('returns focus to the opener even when the dialog has an autoFocus field', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<I18nProvider initialLocale="ru"><Dialog title="Окно" onClose={() => {}}><input aria-label="Первое" /><input aria-label="Сумма" autoFocus /></Dialog></I18nProvider>);
    expect(document.activeElement).toBe(screen.getByLabelText('Сумма'));
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('Escape closes only the top layer, and a locked top layer shields the one below', () => {
    const below = mock(() => {});
    const top = mock(() => {});
    const Stack = ({ locked }: { locked: boolean }) => (
      <I18nProvider initialLocale="ru">
        <Dialog title="Нижнее" onClose={() => below()} />
        <Dialog title="Верхнее" closeDisabled={locked} onClose={() => top()} />
      </I18nProvider>
    );
    const { rerender } = render(<Stack locked={false} />);
    // Перерисовка с новыми onClose не должна поднимать нижнее окно наверх.
    rerender(<Stack locked={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(top).toHaveBeenCalledTimes(1);
    rerender(<Stack locked />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(top).toHaveBeenCalledTimes(1);
    expect(below).not.toHaveBeenCalled();
  });

  it('keeps the way back to the opener when one dialog replaces another', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const Flow = ({ step }: { step: 1 | 2 | 0 }) => (
      <I18nProvider initialLocale="ru">
        {step === 1 && <Dialog key="a" title="Первое" onClose={() => {}}><input aria-label="Сумма" autoFocus /></Dialog>}
        {step === 2 && <Dialog key="b" title="Второе" onClose={() => {}}><input aria-label="Итог" /></Dialog>}
      </I18nProvider>
    );
    const { rerender } = render(<Flow step={1} />);
    rerender(<Flow step={2} />);
    expect(document.activeElement).toBe(screen.getByLabelText('Итог'));
    rerender(<Flow step={0} />);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
