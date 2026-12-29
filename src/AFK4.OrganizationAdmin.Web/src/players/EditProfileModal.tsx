import { NameLimits } from '@afk4/contracts';
import { useI18n } from '@afk4/i18n';
import { Save } from 'lucide-react';
import { Button, Dialog } from '@afk4/ui/react';

// Правка профиля клиента (имя/телефон). Презентационный: реальный вызов updateProfile —
// в оркестраторе. Submit заблокирован при пустом имени (имя обязательно, зеркало бэка).
// Номер карточки, подшитой к аккаунту AFK4, принадлежит человеку: поле только для чтения.
export function EditProfileModal({
  name,
  phone,
  onChangeName,
  onChangePhone,
  onClose,
  onSubmit,
  busy,
  phoneFromAccount = false,
}: {
  name: string;
  phone: string;
  onChangeName: (value: string) => void;
  onChangePhone: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
  phoneFromAccount?: boolean;
}) {
  const { t } = useI18n();
  const nameEmpty = name.trim().length === 0;

  return (
    <Dialog
      title={t('op.players.editProfile.title')}
      subtitle={t('op.players.editProfile.subtitle')}
      onClose={onClose}
    >
      <form
        className="clients-edit-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <label htmlFor="edit-client-name">{t('common.name')}</label>
        <input
          id="edit-client-name"
          value={name} maxLength={NameLimits.NameMax}
          autoFocus
          disabled={busy}
          onChange={(event) => onChangeName(event.currentTarget.value)}
        />
        <label htmlFor="edit-client-phone">{t('common.phone')}</label>
        <input
          id="edit-client-phone"
          value={phone}
          inputMode="tel"
          disabled={busy}
          readOnly={phoneFromAccount}
          aria-describedby={phoneFromAccount ? 'edit-client-phone-hint' : undefined}
          onChange={(event) => onChangePhone(event.currentTarget.value)}
        />
        {phoneFromAccount && (
          <span id="edit-client-phone-hint" className="ui-field-hint">{t('op.players.profile.phoneFromAccount')}</span>
        )}
        <Button type="submit" variant="primary" disabled={busy || nameEmpty}>
          <Save size={15} aria-hidden="true" />
          {t('common.save')}
        </Button>
      </form>
    </Dialog>
  );
}
