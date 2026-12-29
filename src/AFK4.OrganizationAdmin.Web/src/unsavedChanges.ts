import { useEffect } from 'react';

/**
 * Есть ли на открытом экране несохранённая форма. Экран поднимает признак, а оболочка спрашивает
 * перед тем, как увести с него: боковое меню, палитра, кнопка «открыть раздел», смена филиала.
 */
let unsaved = false;

export function setUnsavedChanges(value: boolean): void {
  unsaved = value;
}

export function hasUnsavedChanges(): boolean {
  return unsaved;
}

/** Экран говорит, что на нём несохранённое; уходя, снимает признак. */
export function useUnsavedFlag(dirty: boolean): void {
  useEffect(() => {
    setUnsavedChanges(dirty);
    return () => setUnsavedChanges(false);
  }, [dirty]);
}
