import { useId, useRef, type ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';
import { X } from 'lucide-react';
import { useDialogFocus, useEscapeToClose } from '@afk4/ui/react';

interface SheetProps {
  title: string;
  onClose: () => void;
  /** Пока идёт денежное действие, закрыть нельзя: игрок должен увидеть, чем оно кончилось. */
  closeDisabled?: boolean;
  /** Окно по центру высотой по содержимому — для подтверждения, где выбирать не из чего. */
  compact?: boolean;
  children: ReactNode;
}

/** Лист поверх экрана сессии — продление, ранний выход. Esc и крестик закрывают, фон не кликабелен. */
export function Sheet({ title, onClose, closeDisabled = false, compact = false, children }: SheetProps) {
  const { t } = useI18n();
  const titleId = useId();

  const sheetRef = useRef<HTMLElement>(null);
  useDialogFocus(sheetRef, true);
  useEscapeToClose(onClose, !closeDisabled);

  return (
    <div className={compact ? 'sheet-backdrop sheet-backdrop--center' : 'sheet-backdrop'}>
      <section ref={sheetRef} tabIndex={-1} className={compact ? 'sheet sheet--compact' : 'sheet'} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sheet__head">
          <h2 id={titleId} className="sheet__title">{title}</h2>
          <button type="button" data-dialog-close="" className="sheet__close" onClick={onClose} disabled={closeDisabled} aria-label={t('playerShell.sheet.close')}>
            <X aria-hidden="true" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
