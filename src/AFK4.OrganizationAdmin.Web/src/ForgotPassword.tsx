import { useState, type FormEvent } from 'react';
import { useI18n, type MessageKey, describePasswordResetError } from '@afk4/i18n';
import { PIN_LENGTH, isWellFormedPin, keepPinDigits } from '@afk4/contracts';
import { forgotPasswordByEmail, forgotPasswordByPhone, resetPasswordByEmail, resetPasswordByPhone, StaffAuthApiError } from './authClient';
import { AuthFrame } from './AuthFrame';
import { fullPhoneDigits, isCompleteLocalPhone } from '@afk4/formatting';
import { isRecord } from './operatorHelpers';
import { Alert, Button, Field, PhoneField } from '@afk4/ui/react';

type Channel = 'email' | 'phone';
type Step = 'request' | 'verify' | 'done';

// Both channels follow the same shape: request a 6-digit code, then enter it with a new password.
// Email mails the code; SMS texts it — the verify step is identical from there on.
export function ForgotPassword({ onBackToSignIn, initialPhone = null }: { onBackToSignIn: () => void; initialPhone?: string | null }) {
  const { t } = useI18n();
  // Пришли со входа по номеру — номер уже набран, и восстановление идёт по нему же.
  const [channel, setChannel] = useState<Channel>(initialPhone ? 'phone' : 'email');
  const [emailLogin, setEmailLogin] = useState('');
  const [phone, setPhone] = useState(initialPhone ?? '');
  const [step, setStep] = useState<Step>('request');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  function selectChannel(next: Channel) {
    setChannel(next);
    setStep('request');
    setCode('');
    setNewPassword('');
    setError(null);
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    let recipient: string;
    if (channel === 'email') {
      recipient = emailLogin.trim();
      if (!recipient) { setError(t('auth.error.required')); return; }
    } else {
      if (!isCompleteLocalPhone(phone)) { setError(t('op.auth.hint.phone')); return; }
      recipient = fullPhoneDigits(phone);
    }
    setIsBusy(true);
    try {
      if (channel === 'email') {
        await forgotPasswordByEmail(recipient);
      } else {
        await forgotPasswordByPhone(recipient);
      }
      setStep('verify');
    } catch (cause) {
      setError(channel === 'email' ? t('auth.forgot.email.error') : projectResetError(cause, t));
    } finally {
      setIsBusy(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim() || !isWellFormedPin(newPassword)) {
      setError(t('auth.forgot.phone.error.fields', { min: PIN_LENGTH }));
      return;
    }
    setIsBusy(true); setError(null);
    try {
      if (channel === 'email') {
        await resetPasswordByEmail(emailLogin.trim(), code.trim(), newPassword);
      } else {
        await resetPasswordByPhone(fullPhoneDigits(phone), code.trim(), newPassword);
      }
      setStep('done');
    } catch (cause) {
      setError(projectResetError(cause, t));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <AuthFrame>
      <section className="auth-panel">
        <header className="auth-panel-head">
          <img className="auth-brand-mark" src="/favicon.svg" alt="" aria-hidden />
          <h1>{t('auth.forgot.title')}</h1>
          <p>{t('auth.forgot.subtitle')}</p>
        </header>

        <div className="auth-channel-toggle" role="tablist" aria-label={t('auth.forgot.subtitle')}>
          <button type="button" className={channel === 'email' ? 'primary' : ''} aria-pressed={channel === 'email'} onClick={() => selectChannel('email')}>
            {t('auth.forgot.channel.email')}
          </button>
          <button type="button" className={channel === 'phone' ? 'primary' : ''} aria-pressed={channel === 'phone'} onClick={() => selectChannel('phone')}>
            {t('auth.forgot.channel.phone')}
          </button>
        </div>

        {step === 'done' ? (
          <section className="auth-confirm">
            <p>{t('auth.forgot.phone.done')}</p>
            <Button variant="primary" block onClick={onBackToSignIn}>{t('auth.forgot.phone.toSignIn')}</Button>
          </section>
        ) : step === 'verify' ? (
          <form className="auth-form" onSubmit={submitReset}>
            <p className="auth-hint">{channel === 'email' ? t('auth.forgot.email.sent') : t('auth.forgot.phone.sent')}</p>
            <Field label={channel === 'email' ? t('auth.reset.field.token') : t('auth.forgot.phone.codeField')}>
              <input value={code} onChange={(e) => setCode(e.currentTarget.value)} inputMode="numeric" autoComplete="one-time-code" disabled={isBusy} />
            </Field>
            <Field label={t('auth.forgot.phone.newPassword')} htmlFor="reset-pin">
              <input id="reset-pin" type="password" value={newPassword} onChange={(e) => setNewPassword(keepPinDigits(e.currentTarget.value))} inputMode="numeric" maxLength={PIN_LENGTH} autoComplete="new-password" disabled={isBusy} aria-describedby="reset-pin-hint" />
              <span id="reset-pin-hint" className="ui-field-hint">{t('auth.forgot.newPassword.hint', { min: PIN_LENGTH })}</span>
            </Field>
            <Button type="submit" variant="primary" block disabled={isBusy}>
              {isBusy ? t('auth.forgot.phone.resetting') : t('auth.forgot.phone.reset')}
            </Button>
          </form>
        ) : channel === 'email' ? (
          <form className="auth-form" onSubmit={submitRequest}>
            <Field label={t('auth.forgot.email.field')}>
              <input value={emailLogin} onChange={(e) => setEmailLogin(e.currentTarget.value)} autoComplete="username" disabled={isBusy} autoFocus />
            </Field>
            <Button type="submit" variant="primary" block disabled={isBusy}>
              {isBusy ? t('auth.forgot.email.submitting') : t('auth.forgot.email.submit')}
            </Button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={submitRequest}>
            <PhoneField
              label={t('auth.forgot.phone.field')}
              value={phone}
              onChange={setPhone}
              autoComplete="tel"
              disabled={isBusy}
              autoFocus
            />
            <Button type="submit" variant="primary" block disabled={isBusy}>
              {isBusy ? t('auth.forgot.phone.submitting') : t('auth.forgot.phone.submit')}
            </Button>
          </form>
        )}

        {error && (
          <Alert icon>{error}</Alert>
        )}

        <button type="button" className="auth-link" onClick={onBackToSignIn}>{t('auth.forgot.back')}</button>
      </section>
    </AuthFrame>
  );
}

// Аутентификация идёт напрямую по HTTP (StaffAuthApi) — читаем разобранное тело ответа бэка
// (AuthEndpoints.cs: `{ error, remainingAttempts }`), а не
// bridge-специфичный код нативного моста (тот путь тут больше не участвует).
function projectResetError(cause: unknown, t: (key: MessageKey) => string): string {
  if (cause instanceof StaffAuthApiError) {
    const body = cause.body;
    const code = isRecord(body) && typeof body.error === 'string' ? body.error : null;
    const remainingAttempts = isRecord(body) && typeof body.remainingAttempts === 'number' ? body.remainingAttempts : null;
    return describePasswordResetError(code, remainingAttempts, t);
  }
  return t('auth.forgot.phone.error.generic');
}
