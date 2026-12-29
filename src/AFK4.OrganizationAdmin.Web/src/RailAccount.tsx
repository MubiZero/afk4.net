import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useDismiss } from '@afk4/ui/react';
import { createPortal } from 'react-dom';
import { LogOut, UserRound } from 'lucide-react';
import { useI18n } from '@afk4/i18n';
import type { ShellShiftBadgeData } from './operatorHelpers';

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/**
 * Единый виджет оператора в подвале рейла: аватар с инициалами раскрывает меню с именем
 * и действиями (профиль, выход). Заменяет текст-ссылку «Оператор смены» в шапке, которая
 * не читалась как кнопка и стояла не на своём месте — место аккаунта внизу боковой панели.
 * Меню рендерим в портал: рейл скроллит с overflow-x:hidden и иначе обрезал бы поповер.
 */
export function RailAccount({ displayName, shift, onOpenAccount, onSignOut }: {
  displayName: string;
  shift: ShellShiftBadgeData;
  // Без обработчика пункта «Мой аккаунт» нет: в режиме поддержки у панели аккаунта нет прав на
  // телефон и Telegram чужого сотрудника, её карточки отвечали бы 403.
  onOpenAccount?: () => void;
  onSignOut: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useDismiss(open, close, [triggerRef, menuRef]);

  // Меню живёт в портале в конце страницы: без переноса фокуса с клавиатуры до «Выйти» не дойти.
  useLayoutEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
      return;
    }
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const last = items.length - 1;
    const target = { ArrowDown: index === last ? 0 : index + 1, ArrowUp: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      items[target]?.focus();
    }
  };

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({ left: rect.right + 8, bottom: window.innerHeight - rect.bottom });
    }
    setOpen(true);
  }

  const initials = initialsOf(displayName);

  return (
    <div className="rail-account">
      <button
        type="button"
        ref={triggerRef}
        className="rail-account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('op.shell.myAccount')}
        onClick={toggle}
      >
        <span className="rail-account-avatar" aria-hidden="true">{initials}</span>
      </button>
      {/* Статус смены под аватаром (бывшее место подписи «Аккаунт»). Стабильная двухстрочная
          компоновка: точка тона + слово «Смена» сверху, короткое значение (время/символ) снизу —
          высота не прыгает между состояниями. Полная фраза — в title. */}
      <div className={`rail-shift tone-${shift.tone}`} title={shift.full}>
        <span className="rail-shift-cap">{t('op.pos.strip.shift')}</span>
        <strong className="rail-shift-value">
          {shift.tone === 'open'
            ? t('op.shell.rail.shiftSince', { time: shift.value })
            : shift.value}
        </strong>
      </div>
      {open && createPortal(
        <div
          ref={menuRef}
          className="rail-account-menu"
          style={{ left: coords.left, bottom: coords.bottom }}
          role="menu"
          onKeyDown={onMenuKeyDown}
          aria-label={t('op.shell.myAccount')}
        >
          <div className="rail-account-head">
            <span className="rail-account-avatar lg" aria-hidden="true">{initials}</span>
            <strong>{displayName}</strong>
          </div>
          {onOpenAccount && (
            <button
              type="button"
              role="menuitem"
              className="rail-account-item"
              onClick={() => {
                // Сначала фокус на аватар: окно аккаунта вернёт его туда же при закрытии.
                close();
                onOpenAccount();
              }}
            >
              <UserRound size={16} aria-hidden="true" /><span>{t('op.shell.myAccount')}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="rail-account-item danger"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            <LogOut size={16} aria-hidden="true" /><span>{t('common.signOut')}</span>
          </button>
        </div>,
        document.body
      )}
    </div>
  );
}
