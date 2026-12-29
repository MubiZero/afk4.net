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

/**
 * Подраздел, если просьба была к этому экрану. Только читает: годится для начального состояния.
 * React может выбросить первый рендер ленивого раздела и начать заново, и просьба, стёртая
 * внутри инициализатора, пропадала.
 */
export function peekDestination(workspace: WorkspaceId): string | null {
  if (pending === null || pending.workspace !== workspace) return null;
  return pending.destination ?? null;
}

/** Забрать подраздел. Забранная просьба не срабатывает дважды. */
function takeDestination(workspace: WorkspaceId): string | null {
  const destination = peekDestination(workspace);
  if (destination !== null) pending = null;
  return destination;
}

/** Переход отменён («Остаться»): просьба не должна сработать при следующем заходе. */
export function dropNavigationRequest(): void {
  pending = null;
}

export function subscribeNavigation(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Экран забирает просьбу, когда уже встал на место, и переключает подраздел по каждой новой,
 * пока открыт.
 */
export function useDestinationIntent(workspace: WorkspaceId, onDestination: (destination: string) => void): void {
  useEffect(() => {
    const take = () => {
      const destination = takeDestination(workspace);
      if (destination !== null) onDestination(destination);
    };
    take();
    return subscribeNavigation((intent) => { if (intent.workspace === workspace) take(); });
  }, [workspace, onDestination]);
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
