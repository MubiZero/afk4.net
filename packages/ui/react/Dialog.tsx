import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@afk4/i18n';
import { CloseButton } from './Button';

// Модальное окно забирает экран целиком, поэтому оно обязано забрать и фокус: иначе человек с
// клавиатурой продолжает ходить табом по странице ПОД окном и жмёт кнопки, которых не видит.
// При закрытии фокус возвращается туда, откуда окно позвали, а не в начало документа.
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

export function useDialogFocus(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) {
      return;
    }
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    const restoreTo = document.activeElement as HTMLElement | null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];

    // Первым фокусируем содержимое, а не кнопку закрытия: человек пришёл заполнять форму.
    // Окно, где первое поле — не то, ради которого пришли, помечает нужное data-autofocus.
    const first = dialog.querySelector<HTMLElement>('[data-autofocus]:not([disabled])')
      ?? focusable().find(el => !el.hasAttribute('data-dialog-close'));
    (first ?? dialog).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') {
        return;
      }
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || !dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      // Элемент мог исчезнуть вместе с закрытым разделом: тогда возвращать фокус некуда.
      if (restoreTo?.isConnected) {
        restoreTo.focus();
      }
    };
  }, [active, ref]);
}

/** Escape закрывает окно, пока закрытие разрешено. */
export function useEscapeToClose(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled, onClose]);
}

interface DialogProps {
  title: string;
  subtitle?: string;
  tone?: 'warning' | 'danger';
  closeDisabled?: boolean;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  /** Окно, которое экран держит всегда и показывает по флагу: так проще, чем `{open ? <Dialog/> : null}`. */
  open?: boolean;
}

// Центрированное окно .panel-modal поверх всего приложения (портал в body): закрытие по ✕,
// Escape и клику по фону. Пока идёт необратимое действие (closeDisabled), закрыть нельзя ничем.
// Подпись ✕ — общее «Закрыть» из словаря, окно берёт её само.
export function Dialog({ open = true, ...props }: DialogProps) {
  return open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({
  title,
  subtitle,
  tone,
  closeDisabled = false,
  onClose,
  children,
  footer
}: Omit<DialogProps, 'open'>) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, true);
  useEscapeToClose(onClose, !closeDisabled);

  return createPortal(
    <div
      className="panel-modal-backdrop"
      onPointerDown={event => {
        if (!closeDisabled && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div ref={dialogRef} tabIndex={-1} className={tone ? `panel-modal ${tone}` : 'panel-modal'} role="dialog" aria-modal="true" aria-label={title}>
        <header className="panel-modal-head">
          <div className="panel-modal-title">
            <strong>{title}</strong>
            {subtitle && <span>{subtitle}</span>}
          </div>
          <CloseButton label={t('common.close')} disabled={closeDisabled} onClick={onClose} data-dialog-close="" />
        </header>
        <div className="panel-modal-body">{children}</div>
        {footer !== undefined && <div className="panel-modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
