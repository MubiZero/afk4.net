import { type RefObject, useEffect, useRef } from 'react';
import { useEscapeToClose } from './Dialog';

/**
 * Закрывает всплывающее меню или список, когда нажали мимо него или Escape.
 *
 * `inside` — всё, что считается «внутри»: меню и кнопка, которая его открывает (клик по кнопке
 * закрывает меню сам, а мы не должны успеть закрыть его раньше и открыть заново). Escape у
 * списка внутри формы отключают (`closeOnEscape: false`): там он принадлежит полю, а не всему окну.
 */
export function useDismiss(
  active: boolean,
  onDismiss: () => void,
  inside: RefObject<HTMLElement | null>[],
  { closeOnEscape = true }: { closeOnEscape?: boolean } = {}
) {
  const latest = useRef({ onDismiss, inside });
  latest.current = { onDismiss, inside };

  useEffect(() => {
    if (!active) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (latest.current.inside.some((ref) => ref.current?.contains(target))) return;
      latest.current.onDismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [active]);

  useEscapeToClose(() => latest.current.onDismiss(), active && closeOnEscape);
}
