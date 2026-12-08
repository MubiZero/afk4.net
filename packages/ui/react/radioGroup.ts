import type { KeyboardEvent } from 'react';

/**
 * Куда уйти выбору по клавише в группе с «бегущим» фокусом (вкладки, сегменты, переключатели):
 * стрелки по кругу, Home и End к краям; `vertical` добавляет стрелки вверх и вниз. null: клавиша не наша.
 */
export function rovingTarget(key: string, index: number, count: number, vertical = false): number | null {
  const last = count - 1;
  const forward = key === 'ArrowRight' || (vertical && key === 'ArrowDown');
  const back = key === 'ArrowLeft' || (vertical && key === 'ArrowUp');
  if (forward) return index >= last ? 0 : index + 1;
  if (back) return index <= 0 ? last : index - 1;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  return null;
}

/**
 * Клавиатура в группе переключателей.
 *
 * Группы мастера установки объявляли себя `role="radiogroup"` и вели себя как набор обычных кнопок:
 * стрелки не работали, а Tab обходил каждую по очереди. Для экранного диктора это противоречие —
 * он объявляет «переключатель 1 из 2» и ждёт стрелок, — а для человека без мыши просто медленно.
 *
 * Правило одно на все три: стрелки двигают выбор по кругу и переносят фокус, Home и End прыгают
 * к краям. Фокус ищется по разметке самой группы, а не по массиву ссылок: групп три, они разной
 * формы, и общий код не должен требовать от каждой заводить ссылки на свои кнопки.
 */
export function handleRadioGroupKeys(
  event: KeyboardEvent<HTMLElement>,
  values: readonly string[],
  current: string | null,
  onChange: (value: string) => void
): void {
  if (values.length === 0) return;

  const currentIndex = current === null ? -1 : values.indexOf(current);
  const next = rovingTarget(event.key, currentIndex < 0 ? 0 : currentIndex, values.length, true);

  if (next === null) return;

  // Иначе стрелка заодно прокрутит экран под группой.
  event.preventDefault();
  onChange(values[next]);

  const options = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
  options.item(next)?.focus();
}

/**
 * Единственная точка входа Tab в группу — выбранный переключатель. Ничего не выбрано — первый:
 * группа, в которую нельзя попасть табом, недостижима с клавиатуры вовсе.
 */
export function radioTabIndex(index: number, checkedIndex: number): 0 | -1 {
  const entry = checkedIndex < 0 ? 0 : checkedIndex;
  return index === entry ? 0 : -1;
}
