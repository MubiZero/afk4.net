import { useEffect } from 'react';
import type { WorkspaceId } from './operatorTypes';

/**
 * Переход «сюда и сразу в нужный раздел»: пустой экран Карты ведёт в «Залы и ПК», пункт
 * «Сегодня» ведёт в склад, список запуска клуба ведёт к тарифам. Раздел верхнего уровня
 * переключает App, а подраздел (destination) экран забирает сам, когда откроется: на момент
 * просьбы его ещё может не быть в дереве, он грузится лениво.
 */
export interface NavigationIntent {
  workspace: WorkspaceId;
  /** Подраздел экрана: id раздела Управления, Сети, Отчётов, вкладка Кассы или Склада. */
  destination?: string;
}

type Listener = (intent: NavigationIntent) => void;

let pending: NavigationIntent | null = null;
const listeners = new Set<Listener>();

export function requestNavigation(intent: NavigationIntent): void {
  pending = intent;
  for (const listener of [...listeners]) listener(intent);
}

/** Забрать подраздел, если просьба была к этому экрану. Забранная просьба не срабатывает дважды. */
export function takeDestination(workspace: WorkspaceId): string | null {
  if (pending === null || pending.workspace !== workspace || pending.destination === undefined) return null;
  const { destination } = pending;
  pending = null;
  return destination;
}

export function subscribeNavigation(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Экран, который уже открыт, тоже должен переключить подраздел по новой просьбе. */
export function useDestinationIntent(workspace: WorkspaceId, onDestination: (destination: string) => void): void {
  useEffect(() => subscribeNavigation((intent) => {
    if (intent.workspace !== workspace) return;
    const destination = takeDestination(workspace);
    if (destination !== null) onDestination(destination);
  }), [workspace, onDestination]);
}

/** Только для тестов: сбросить незабранную просьбу между случаями. */
export function resetNavigationIntentForTests(): void {
  pending = null;
  listeners.clear();
}

type Guard = (intent: NavigationIntent) => boolean;
let guard: Guard = () => false;

/** App сообщает, куда этому сотруднику можно: кнопка «Открыть тарифы» не рисуется тому, кого
 *  туда не пустят, вместо неё остаётся строка «где это делается». */
export function setNavigationGuard(next: Guard): () => void {
  guard = next;
  return () => { if (guard === next) guard = () => false; };
}

export function canNavigate(intent: NavigationIntent): boolean {
  return guard(intent);
}

/** Следующий шаг пустого экрана, который делается в другом разделе: кнопка туда, если можно,
 *  иначе строка «где». Форма совпадает с `EmptyNext` из @afk4/ui. */
export function nextStepIn(
  intent: NavigationIntent,
  hint: string,
  label: string
): { kind: 'action'; label: string; hint: string; onClick: () => void } | { kind: 'elsewhere'; hint: string } {
  return canNavigate(intent)
    ? { kind: 'action', label, hint, onClick: () => requestNavigation(intent) }
    : { kind: 'elsewhere', hint };
}
