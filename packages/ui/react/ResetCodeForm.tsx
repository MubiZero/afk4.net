import { useId, type FormEvent } from 'react';
import { isWellFormedPin, keepPinDigits, PIN_LENGTH } from '@afk4/contracts';
import { useI18n } from '@afk4/i18n';
import { Button } from './Button';
import { Field } from './Field';

// Второй шаг сброса пароля: код из письма или SMS и новый ПИН. Один на вход Панели и на вход в
// мастер: у них разные каналы связи с сервером, но этот шаг — те же два поля и те же правила.
// Первый шаг (кому слать код) у них разный: Панель проверяет в обработчике и показывает ошибку,
// мастер ведёт человека подсказками, поэтому он остаётся у каждого экрана свой.
export function ResetCodeForm({ channel, code, onCodeChange, newPassword, onNewPasswordChange, busy, onSubmit, className }: {
  channel: 'email' | 'phone';
  code: string;
  onCodeChange: (code: string) => void;
  newPassword: string;
  onNewPasswordChange: (pin: string) => void;
  busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const codeId = useId();
  const passwordId = useId();
  const canSubmit = code.trim().length > 0 && isWellFormedPin(newPassword) && !busy;
  return (
    <form className={className} onSubmit={onSubmit} noValidate>
      <p className="auth-hint">{channel === 'email' ? t('auth.forgot.email.sent') : t('auth.forgot.phone.sent')}</p>
      <Field label={channel === 'email' ? t('auth.reset.field.token') : t('auth.forgot.phone.codeField')} htmlFor={codeId}>
        <input
          id={codeId}
          value={code}
          onChange={(event) => onCodeChange(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          disabled={busy}
          aria-describedby={`${codeId}-hint`}
        />
        <span id={`${codeId}-hint`} className="ui-field-hint">{t('auth.forgot.code.hint', { min: PIN_LENGTH })}</span>
      </Field>
      <Field label={t('auth.forgot.phone.newPassword')} htmlFor={passwordId}>
        <input
          id={passwordId}
          type="password"
          value={newPassword}
          onChange={(event) => onNewPasswordChange(keepPinDigits(event.target.value))}
          inputMode="numeric"
          maxLength={PIN_LENGTH}
          autoComplete="new-password"
          disabled={busy}
          aria-describedby={`${passwordId}-hint`}
        />
        <span id={`${passwordId}-hint`} className="ui-field-hint">{t('auth.forgot.newPassword.hint', { min: PIN_LENGTH })}</span>
      </Field>
      <Button type="submit" variant="primary" busy={busy} disabled={!canSubmit}>
        <span>{busy ? t('auth.forgot.phone.resetting') : t('auth.forgot.phone.reset')}</span>
      </Button>
    </form>
  );
}
