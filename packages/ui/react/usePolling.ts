import { useEffect, useRef } from 'react';

/**
 * Дёргает `tick` каждые `intervalMs`, пока `enabled`. Невидимая вкладка не опрашивает: браузер
 * держит её открытой сутками, и все эти сутки экран спрашивал бы сервер впустую. Вернулась на
 * экран после пропущенного круга — опрос идёт сразу, а не когда дойдёт следующий таймер: иначе
 * баннер или счётчик показывали бы то, что было до ухода.
 *
 * `tick` читается по ссылке: новое замыкание на каждой отрисовке не сбрасывает таймер.
 */
export function usePolling(tick: () => void | Promise<void>, intervalMs: number, enabled = true): void {
  const tickRef = useRef(tick);
  tickRef.current = tick;

  useEffect(() => {
    if (!enabled) return undefined;
    let missed = false;
    const run = () => {
      if (document.visibilityState === 'hidden') {
        missed = true;
        return;
      }
      missed = false;
      void tickRef.current();
    };
    const onVisibility = () => {
      if (missed) run();
    };
    const timer = setInterval(run, intervalMs);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs, enabled]);
}
