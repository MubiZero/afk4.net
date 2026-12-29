import { useI18n } from '@afk4/i18n';
import { Unlock } from 'lucide-react';
import { Button, Dialog, Field } from '@afk4/ui/react';

// Презентационная модалка открытия смены: старт наличных + комментарий. Реальный вызов
// shifts.openShift — в оркестраторе (CashShiftCommandBar).
export function OpenShiftModal({
  startingCash,
  note,
  onChangeStartingCash,
  onChangeNote,
  onClose,
  onSubmit,
  busy
}: {
  startingCash: string;
  note: string;
  onChangeStartingCash: (value: string) => void;
  onChangeNote: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog title={t('op.cash.open.title')} subtitle={t('op.cash.open.subtitle')} onClose={onClose} closeDisabled={busy}>
      <form
        className="cash-shift-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Field label={t('op.cash.open.startingCashLabel')} htmlFor="open-shift-cash">
          <input
            id="open-shift-cash"
            autoFocus
            inputMode="decimal"
            value={startingCash}
            disabled={busy}
            onChange={(event) => onChangeStartingCash(event.currentTarget.value)}
          />
        </Field>
        <Field label={t('op.cash.open.noteLabel')} htmlFor="open-shift-note">
          <input
            id="open-shift-note"
            value={note}
            disabled={busy}
            onChange={(event) => onChangeNote(event.currentTarget.value)}
          />
        </Field>
        <div className="critical-confirmation-actions">
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            <Unlock size={15} aria-hidden="true" />
            {t('op.cash.open.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
