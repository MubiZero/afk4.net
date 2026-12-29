import { useI18n } from '@afk4/i18n';
import { Button, Dialog } from '@afk4/ui/react';

/** «Уйти без сохранения?» — окном поверх, чтобы форма под ним осталась на месте и с правками. */
export function UnsavedChangesDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog
      title={t('op.management.unsaved.title')}
      tone="warning"
      onClose={onStay}
    >
      <p>{t('op.management.unsaved.body')}</p>
      <div className="mgmt-form-actions">
        <Button onClick={onStay}>{t('common.stay')}</Button>
        <Button variant="danger" onClick={onLeave}>{t('op.management.unsaved.confirm')}</Button>
      </div>
    </Dialog>
  );
}
