import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider, useToast, type ToastApi } from './Toast';

let api: ToastApi;
function Capture() {
  api = useToast();
  return null;
}
const renderToasts = () => render(<I18nProvider initialLocale="ru"><ToastProvider><Capture /></ToastProvider></I18nProvider>);

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('Toast', () => {
  it('keeps one card for the same message', () => {
    renderToasts();
    act(() => { api.error('Нет связи'); api.error('Нет связи'); api.error('Нет связи'); });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('hides success after its time but keeps an error until closed', () => {
    renderToasts();
    act(() => { api.success('Сохранено'); api.error('Не вышло'); });
    act(() => { jest.advanceTimersByTime(4000); });
    expect(screen.queryByText('Сохранено')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Не вышло');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(screen.queryByText('Не вышло')).toBeNull();
  });

  it('shows three at most and gives a queued toast its full time', () => {
    renderToasts();
    act(() => { for (const m of ['1', '2', '3', '4']) api.info(m); });
    expect(screen.queryByText('4')).toBeNull();
    act(() => { jest.advanceTimersByTime(4000); });
    expect(screen.getByText('4')).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(3999); });
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  it('runs the action and closes the toast', () => {
    renderToasts();
    let undone = false;
    act(() => { api.info('Удалено', { action: { label: 'Вернуть', onClick: () => { undone = true; } } }); });
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть' }));
    expect(undone).toBe(true);
    expect(screen.queryByText('Удалено')).toBeNull();
  });
});

describe('useToast', () => {
  it('throws when used outside the provider', () => {
    function Orphan() { useToast(); return null; }
    expect(() => render(<Orphan />)).toThrow();
  });
});
