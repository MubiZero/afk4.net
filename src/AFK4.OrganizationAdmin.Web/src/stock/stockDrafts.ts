import { useCallback, useState, useSyncExternalStore } from 'react';

/**
 * Черновики приёмки и пересчёта. Лежат вне экрана: уход на Карту и обратно их не стирает, а
 * проведение, начатое до ухода, дописывает тот же черновик, и проведённое второй раз не уйдёт.
 * Ключ включает сотрудника и филиал.
 */
const drafts = new Map<string, unknown>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useStockDraft<T>(key: string, initial: T): [T, (next: T | ((current: T) => T)) => void] {
  const [empty] = useState(initial);
  const value = useSyncExternalStore(subscribe, () => (drafts.has(key) ? drafts.get(key) as T : empty));
  const set = useCallback((next: T | ((current: T) => T)) => {
    const current = drafts.has(key) ? drafts.get(key) as T : empty;
    drafts.set(key, typeof next === 'function' ? (next as (current: T) => T)(current) : next);
    for (const listener of [...listeners]) listener();
  }, [key, empty]);
  return [value, set];
}

/** Выход сотрудника: чужой черновик следующему не достаётся. */
export function clearStockDrafts(): void {
  drafts.clear();
  for (const listener of [...listeners]) listener();
}
