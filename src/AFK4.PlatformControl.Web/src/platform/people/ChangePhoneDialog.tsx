import { useEffect, useState } from 'react';
import { PhoneChangeErrorCodeNames, PhoneVerificationErrorCodeNames } from '@afk4/contracts';
import type { MessageKey } from '@afk4/i18n';
import { Alert, Dialog, Field } from '@afk4/ui/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeApiError } from '@/api/describeApiError';
import { PlatformApiError } from '@/api/platformTransport';
import { useI18n } from '@/i18n/I18nProvider';

export interface PhoneChange {
  phoneNumber: string;
  reason: string;
}

/**
 * Смена номера тому, кто потерял SIM. Проверку личности делает человек, сервер её не видит, поэтому
 * отметка о ней обязательна: без неё смена номера была бы передачей аккаунта первому позвонившему.
 */
export function ChangePhoneDialog({ open, pending, onConfirm, onOpenChange }: {
  open: boolean;
  pending: boolean;
  /** Отказ сервера возвращается сюда же: занятый номер и сессия за ПК чинятся в этом окне. */
  onConfirm: (change: PhoneChange) => Promise<unknown>;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [identityChecked, setIdentityChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhone('');
    setReason('');
    setIdentityChecked(false);
    setError(null);
  }, [open]);

  const ready = !pending && phone.trim() !== '' && reason.trim() !== '' && identityChecked;

  async function confirm() {
    setError(null);
    try {
      await onConfirm({ phoneNumber: phone.trim(), reason: reason.trim() });
    } catch (cause) {
      setError(describeChangeError(cause, t));
    }
  }

  return (
    <Dialog
      open={open}
      title={t('platform.people.phone.title')}
      subtitle={t('platform.people.phone.description')}
      tone="danger"
      onClose={() => onOpenChange(false)}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" disabled={!ready} onClick={() => void confirm()}>
            {t('platform.people.phone.confirm')}
          </Button>
        </>
      }
    >
      <div className="mgmt-form">
        {error ? <Alert spaced icon>{error}</Alert> : null}
        <Field label={t('platform.people.phone.field')} htmlFor="change-phone-number">
          <Input
            id="change-phone-number"
            inputMode="tel"
            placeholder={t('account.phone.placeholder')}
            value={phone}
            onChange={event => setPhone(event.target.value)}
          />
        </Field>
        <Field label={t('platform.people.phone.reason')} htmlFor="change-phone-reason">
          <Input id="change-phone-reason" value={reason} onChange={event => setReason(event.target.value)} />
        </Field>
        <label className="pc-check-row">
          <input
            type="checkbox"
            className="pc-checkbox"
            checked={identityChecked}
            onChange={event => setIdentityChecked(event.target.checked)}
          />
          {t('platform.people.phone.identity')}
        </label>
      </div>
    </Dialog>
  );
}

const CHANGE_ERRORS: Partial<Record<string, MessageKey>> = {
  [PhoneVerificationErrorCodeNames.InvalidPhone]: 'platform.people.phone.error.invalid',
  [PhoneVerificationErrorCodeNames.PhoneAlreadyInUse]: 'platform.people.phone.error.taken',
  [PhoneChangeErrorCodeNames.SamePhone]: 'platform.people.phone.error.same',
  [PhoneChangeErrorCodeNames.ActiveSession]: 'platform.people.phone.error.session',
};

function describeChangeError(cause: unknown, t: (key: MessageKey) => string): string {
  const key = cause instanceof PlatformApiError && cause.code !== null ? CHANGE_ERRORS[cause.code] : undefined;
  return key === undefined ? describeApiError(cause, t) : t(key);
}
