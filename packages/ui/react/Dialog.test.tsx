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
});
