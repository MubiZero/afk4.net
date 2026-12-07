import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, mock } from 'bun:test';
import { Dialog } from './Dialog';

describe('Dialog', () => {
  it('focuses the content first, not the close button', () => {
    render(<Dialog title="Пополнение" closeLabel="Закрыть" onClose={() => {}}><input aria-label="Сумма" /></Dialog>);
    expect(document.activeElement).toBe(screen.getByLabelText('Сумма'));
  });

  it('closes on Escape and on the backdrop', () => {
    const onClose = mock(() => {});
    render(<Dialog title="Окно" closeLabel="Закрыть" onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.querySelector('.panel-modal-backdrop')!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('cannot be closed at all while closeDisabled', () => {
    const onClose = mock(() => {});
    render(<Dialog title="Оплата" closeLabel="Закрыть" closeDisabled onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.querySelector('.panel-modal-backdrop')!);
    expect(screen.getByRole('button', { name: 'Закрыть' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('returns focus to the opener when it closes', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<Dialog title="Окно" closeLabel="Закрыть" onClose={() => {}}><button>Да</button></Dialog>);
    expect(document.activeElement).not.toBe(opener);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
