import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, mock } from 'bun:test';
import { useRef } from 'react';
import { useDismiss } from './useDismiss';

function Menu({ active = true, closeOnEscape, onDismiss }: { active?: boolean; closeOnEscape?: boolean; onDismiss: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(active, onDismiss, [ref], { closeOnEscape });
  return (
    <div>
      <div ref={ref}>
        <button type="button">внутри</button>
      </div>
      <button type="button">снаружи</button>
    </div>
  );
}

describe('useDismiss', () => {
  it('закрывает по клику мимо и по Escape, но не по клику внутри', () => {
    const onDismiss = mock(() => {});
    render(<Menu onDismiss={onDismiss} />);
    fireEvent.pointerDown(screen.getByText('внутри'));
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText('снаружи'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('молчит, пока меню закрыто, и не слушает Escape с closeOnEscape: false', () => {
    const closed = mock(() => {});
    const { unmount } = render(<Menu active={false} onDismiss={closed} />);
    fireEvent.pointerDown(screen.getByText('снаружи'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).not.toHaveBeenCalled();
    unmount();

    const pointerOnly = mock(() => {});
    render(<Menu closeOnEscape={false} onDismiss={pointerOnly} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(pointerOnly).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText('снаружи'));
    expect(pointerOnly).toHaveBeenCalledTimes(1);
  });
});
