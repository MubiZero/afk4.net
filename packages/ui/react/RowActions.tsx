import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { IconButton } from './Button';
import { cx } from './cx';
import { useDismiss } from './useDismiss';

// Одно действие в меню «⋯». `danger` рисует пункт красным и, если перед ним есть обычные,
// отбивает разделителем: опасное не должно стоять вплотную к рутинному.
export interface RowAction {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Короткая строка под подписью: почему пункт закрыт («идёт сессия») или что он сделает. */
  hint?: string;
}

// Меню действий строки или карточки: одна кнопка следующего шага остаётся на виду, остальное —
// здесь. Перенесено из Панели (RowActionsMenu), где у него была полная клавиатура: кнопка с
// aria-haspopup/expanded, список role=menu, фокус на первый пункт при открытии, стрелки и
// Home/End по кругу, Escape и клик мимо закрывают, Tab закрывает, фокус возвращается на «⋯».
// Пустой список — ничего не рисуется: кнопка, за которой пусто, обещает то, чего нет.
export function RowActions({ actions, label, size = 'md' }: { actions: RowAction[]; label: string; size?: 'sm' | 'md' }) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const firstDangerIndex = actions.findIndex((action) => action.danger);
  const separatorBeforeIndex = firstDangerIndex > 0 ? firstDangerIndex : -1;

  // Меню встаёт поверх окна, а не внутри таблицы: у таблицы в одну строку или карточки с прокруткой
  // край обрезал его вместе с пунктами. Именно верхний слой (popover), а не position: fixed: строка
  // таблицы под курсором сдвинута transform, и fixed считался бы от неё. Старый движок без popover
  // оставляет меню под кнопкой, как было. Не помещается вниз — открывается вверх.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const list = listRef.current;
    const trigger = triggerRef.current;
    if (list && trigger && typeof list.showPopover === 'function') {
      list.setAttribute('popover', 'manual');
      list.showPopover();
      const anchor = trigger.getBoundingClientRect();
      const height = list.offsetHeight;
      const up = anchor.bottom + 4 + height > window.innerHeight && anchor.top - 4 - height >= 0;
      Object.assign(list.style, {
        position: 'fixed',
        margin: '0',
        right: 'auto',
        bottom: 'auto',
        left: `${Math.max(8, anchor.right - list.offsetWidth)}px`,
        top: `${up ? anchor.top - 4 - height : anchor.bottom + 4}px`
      });
    }
    itemRefs.current[0]?.focus({ preventScroll: true });
    // Прокрутили или изменили окно — кнопка уехала из-под меню: закрываем.
    // У resize цель — само окно, не узел: contains на нём бросает TypeError.
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && listRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useDismiss(open, close, [rootRef]);

  const select = (action: RowAction) => {
    if (action.disabled) return;
    close();
    action.onSelect();
  };

  const move = (event: ReactKeyboardEvent, index: number) => {
    const last = actions.length - 1;
    const targets: Record<string, number> = { ArrowDown: index === last ? 0 : index + 1, ArrowUp: index === 0 ? last : index - 1, Home: 0, End: last };
    const target = targets[event.key];
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
    } else if (target !== undefined) {
      event.preventDefault();
      itemRefs.current[target]?.focus();
    }
  };

  if (actions.length === 0) return null;

  return (
    <div className="ui-menu" ref={rootRef}>
      <IconButton
        ref={triggerRef}
        label={label}
        size={size}
        icon={<MoreHorizontal size={16} aria-hidden="true" />}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
      />
      {open && (
        <div ref={listRef} className="ui-menu-list" role="menu" aria-label={label}>
          {actions.map((action, index) => (
            <Fragment key={action.id}>
              {index === separatorBeforeIndex && <div className="ui-menu-sep" role="separator" />}
              {/* Закрытый пункт — aria-disabled, а не disabled: на disabled-кнопку фокус не встаёт,
                  и стрелки застревали на первом же закрытом пункте, а диктор его не читал вовсе.
                  Причина рядом, под подписью, — её читают и глазами, и диктором. */}
              <button
                ref={(node) => { itemRefs.current[index] = node; }}
                type="button"
                role="menuitem"
                className={cx('ui-menu-item', action.danger && 'is-danger', action.hint !== undefined && 'has-hint')}
                tabIndex={-1}
                aria-disabled={action.disabled || undefined}
                aria-label={action.hint === undefined ? undefined : action.label}
                aria-describedby={action.hint === undefined ? undefined : `${hintId}-${index}`}
                onClick={(event) => { event.stopPropagation(); select(action); }}
                onKeyDown={(event) => move(event, index)}
              >
                {action.icon}
                {action.hint === undefined ? action.label : (
                  <span className="ui-menu-item-text">
                    <span>{action.label}</span>
                    <small id={`${hintId}-${index}`} className="ui-menu-item-hint">{action.hint}</small>
                  </span>
                )}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
