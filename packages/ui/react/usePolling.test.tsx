import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, renderHook } from '@testing-library/react';
import { usePolling } from './usePolling';

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  cleanup();
});

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('usePolling', () => {
  it('дёргает по таймеру и перестаёт при уходе экрана', async () => {
    const tick = mock();
    const { unmount } = renderHook(() => usePolling(tick, 10));

    await wait(55);
    unmount();
    const calls = tick.mock.calls.length;
    expect(calls).toBeGreaterThanOrEqual(2);
    await wait(40);
    expect(tick.mock.calls.length).toBe(calls);
  });

  it('выключенный опрос не заводит таймер', async () => {
    const tick = mock();
    renderHook(() => usePolling(tick, 5, false));

    await wait(30);
    expect(tick).not.toHaveBeenCalled();
  });

  it('новое замыкание на каждой отрисовке не сбрасывает таймер, но зовётся свежее', async () => {
    const seen: number[] = [];
    const { rerender } = renderHook(({ value }: { value: number }) => usePolling(() => { seen.push(value); }, 10), { initialProps: { value: 1 } });

    rerender({ value: 2 });
    await wait(35);

    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([2]));
  });

  // Скрытая вкладка живёт сутками, и все эти сутки опрос шёл бы впустую. Вернулась после
  // пропущенного круга: спросить сразу, а не ждать следующего таймера.
  it('скрытая вкладка не опрашивает, а при возвращении спрашивает сразу', async () => {
    const tick = mock();
    renderHook(() => usePolling(tick, 10));

    setVisibility('hidden');
    await wait(45);
    expect(tick).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('вернулась без пропущенных кругов: лишнего запроса нет', () => {
    const tick = mock();
    renderHook(() => usePolling(tick, 10_000));

    setVisibility('hidden');
    setVisibility('visible');

    expect(tick).not.toHaveBeenCalled();
  });
});
