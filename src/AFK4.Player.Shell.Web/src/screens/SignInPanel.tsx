import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { HostBridgeRequestError, hostBridgeTimeoutCode } from '@afk4/host-bridge';
import {
  isWellFormedPin,
  keepPinDigits,
  PIN_LENGTH,
  ShellBridgeErrorCodeNames,
  ShellBridgeRequestTypeNames,
  type PlayerShellStateDto
} from '@afk4/contracts';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { formatLocal, fullPhoneDigits, localPhoneDigits, PHONE_PREFIX } from '@afk4/formatting';
import { requestHost } from '../host/shellHost';
import { AssistButton } from '../ui/AssistButton';
import { QrCode } from '../ui/QrCode';
import { SeatBadge } from '../ui/SeatBadge';

interface SignInPanelProps {
  state: PlayerShellStateDto;
  onClose: () => void;
}

/**
 * Окно входа на свободном ПК (спека, §3, кадр 01a): номер и ПИН-код слева, QR с кодом посадки
 * справа. Раскрывается из знака ПК и закрывается по Esc или тишине. Деньги и вход решает сервер:
 * пока ждём ответа — «Входим…», и экран не делает вид, что уже вошли.
 */
/** Ссылка QR для входа с телефона (спека, §5.4); приложение разбирает её в `parsePcSignInLink`. */
export function pcSignInUrl(code: string, organizationId: string | null | undefined): string {
  return organizationId ? `https://afk4.net/s/${code}?o=${encodeURIComponent(organizationId)}` : `https://afk4.net/s/${code}`;
}

export function SignInPanel({ state, onClose }: SignInPanelProps) {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  const phoneId = useId();
  const pinId = useId();

  // Фокус — один раз, при открытии. Над идущей сессией родитель каждую секунду отдаёт новый
  // `onClose`, и эффект с фокусом внутри него возвращал курсор в телефон, стоило уйти из него по Tab.
  useEffect(() => {
    phoneField.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ready = localPhoneDigits(phone).length === 9 && isWellFormedPin(pin) && !submitting;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSubmitting(true);
    setError(null);
    try {
      await requestHost(ShellBridgeRequestTypeNames.AuthSignIn, { phone: `+${fullPhoneDigits(phone)}`, pin });
      // Вход подтверждён — экран сменит событие auth.changed от хоста.
    } catch (reason) {
      setError(signInErrorKey(reason));
      setPin('');
      setSubmitting(false);
    }
  };

  const code = state.seatingCode;

  return (
    <div className="sign-in" role="dialog" aria-modal="true" aria-labelledby="sign-in-title">
      <div className="sign-in__head">
        <SeatBadge seatLabel={state.seatLabel} zoneName={state.zoneName} free={state.sessionId === null} />
        <button type="button" className="sign-in__back" onClick={onClose}>{t('playerShell.signIn.back')}</button>
      </div>

      <form className="sign-in__column" onSubmit={submit} noValidate>
        <h2 id="sign-in-title" className="sign-in__title">{t('playerShell.signIn.title')}</h2>
        <div className="field">
          <label className="field__label" htmlFor={phoneId}>{t('playerShell.signIn.phone')}</label>
          <span className="field__phone">
            <span className="field__prefix mono" aria-hidden="true">{PHONE_PREFIX}</span>
            <input
              id={phoneId}
              ref={phoneField}
              className="field__input mono"
              inputMode="tel"
              autoComplete="off"
              value={formatLocal(phone)}
              onChange={(event) => setPhone(localPhoneDigits(event.target.value))}
            />
          </span>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={pinId}>{t('playerShell.signIn.pin')}</label>
          <input
            id={pinId}
            className="field__input field__input--pin mono"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            value={pin}
            onChange={(event) => setPin(keepPinDigits(event.target.value))}
          />
        </div>
        {error ? <p className="banner banner--danger" role="alert">{t(error)}</p> : null}
        <button type="submit" className="btn btn--primary btn--wide" disabled={!ready}>
          {submitting ? t('playerShell.signIn.submitting') : t('playerShell.signIn.submit')}
        </button>
      </form>

      <div className="sign-in__column sign-in__column--phone">
        <h2 className="sign-in__title">{t('playerShell.signIn.qrTitle')}</h2>
        {code ? (
          <div className="sign-in__qr">
            {/* Клуб — в самом QR: у игрока в приложении может быть открыт другой клуб сети, а код
                посадки сервер ищет внутри клуба. */}
            <QrCode value={pcSignInUrl(code, state.organizationId)} label={t('playerShell.signIn.qrTitle')} />
            <p>{t('playerShell.signIn.qrHint', { code: formatSeatingCode(code) })}</p>
          </div>
        ) : null}
        <AssistButton />
        {state.clubRules ? <ClubRules text={state.clubRules} /> : null}
      </div>
    </div>
  );
}

/**
 * Правила клуба из настроек ПК — рядом с входом: садящийся читает их до того, как начать.
 * Свёрнуты по умолчанию: окно входа — про вход, а не про чтение.
 */
function ClubRules({ text }: { text: string }) {
  const { t } = useI18n();
  return (
    <details className="sign-in__rules">
      <summary>{t('playerShell.signIn.rules')}</summary>
      <p className="sign-in__rules-text">{text}</p>
    </details>
  );
}

/** «418 207» — две тройки читаются и набираются легче шести цифр подряд. */
export function formatSeatingCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export function signInErrorKey(reason: unknown): MessageKey {
  const code = reason instanceof HostBridgeRequestError ? reason.code : null;
  switch (code) {
    case ShellBridgeErrorCodeNames.SignInRefused:
      return 'playerShell.signIn.error.refused';
    case ShellBridgeErrorCodeNames.TooManyAttempts:
      return 'playerShell.signIn.error.tooMany';
    case ShellBridgeErrorCodeNames.SessionNotYours:
      return 'playerShell.signIn.error.notYours';
    case ShellBridgeErrorCodeNames.AgentUnavailable:
    case hostBridgeTimeoutCode:
      return 'playerShell.signIn.error.unavailable';
    // «ПК не отвечает» здесь было бы неправдой: ПК на месте, оборвалась дорога до клуба.
    case ShellBridgeErrorCodeNames.PlatformUnreachable:
      return 'playerShell.signIn.error.offline';
    default:
      return 'playerShell.signIn.error.generic';
  }
}
