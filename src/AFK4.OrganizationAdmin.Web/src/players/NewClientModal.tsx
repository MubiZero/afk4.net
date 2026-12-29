import { NameLimits } from '@afk4/contracts';
import { useI18n } from '@afk4/i18n';
import { useFormErrors } from '../useFormErrors';
import { UserRoundPlus } from 'lucide-react';
import { Button, Dialog } from '@afk4/ui/react';

// Создание клиента через готовую модалку (вместо вечно-раскрытой формы). Реальное действие
// createPlayer держит оркестратор; здесь — контролируемые поля + сабмит.
export function NewClientModal({
  name,
  phone,
  onChangeName,
  onChangePhone,
  onClose,
  onSubmit,
}: {
  name: string;
  phone: string;
  onChangeName: (value: string) => void;
  onChangePhone: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  const form = useFormErrors<'name'>();
  return (
    <Dialog title={t('op.players.newClient.title')} subtitle={t('op.players.newClient.subtitle')} onClose={onClose}>
      <form
        className="clients-new-form"
        {...form.formProps}
        onSubmit={(event) => {
          event.preventDefault();
          if (form.check({ name: !name.trim() && t('op.players.error.createNameRequired') })) onSubmit();
        }}
      >
        <label htmlFor="new-client-name">{t('op.players.actions.newNameLabel')}</label>
        <input
          {...form.fieldProps('name')}
          id="new-client-name"
          value={name} maxLength={NameLimits.NameMax}
          autoFocus
          onChange={(event) => onChangeName(event.currentTarget.value)}
        />
        {form.note('name')}
        <label htmlFor="new-client-phone">{t('op.players.actions.newPhoneLabel')}</label>
        <input
          id="new-client-phone"
          value={phone}
          inputMode="tel"
          onChange={(event) => onChangePhone(event.currentTarget.value)}
        />
        <div className="critical-confirmation-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary">
            <UserRoundPlus size={15} aria-hidden="true" />
            {t('common.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
