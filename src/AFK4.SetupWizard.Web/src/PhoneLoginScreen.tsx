import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { PIN_LENGTH, isWellFormedPin, keepPinDigits } from '@afk4/contracts';
import {
  discoverAuthenticated,
  signInByLogin,
  signInByPhone,
  signInToClub,
  type WizardClubChoice,
  type WizardDiscoverResponse,
} from './wizardApi';
import { isHostBridgeUnavailableError } from './hostBridge';
import type { SignInPrefill } from './ForgotPasswordScreen';
import { formatLocal, fullPhoneDigits, localPhoneDigits, PHONE_PREFIX } from '@afk4/formatting';
import { WizardStepLayout } from './WizardStepLayout';

interface PhoneLoginScreenProps {
  /// `signedInAs` — под каким номером или логином вошли: при «Назад» к входу поле встречает им,
  /// а не пустотой. ПИН-код не возвращается никуда — его набирают заново.
  onDiscovered(response: WizardDiscoverResponse, signedInAs: SignInPrefill): void;
  onForgotPassword(): void;
  initialIdentity?: string;
  /// Под формой: «Снять киоск» на ПК, где он стоит. Слотом — экран не знает о киоске ничего.
  footer?: ReactNode;
}

// 'phone' — основной вход по номеру (телефон-first). 'credentials' — запасной по логину/email,
// открывается кнопкой «Вход по логину или почте». Поле одно, но режим меняет и маску, и роутинг.
type Mode = 'phone' | 'credentials';

type RequestState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Did the operator land here from "forgot password" with an email/login? Then open in credentials
// mode so the prefilled value isn't mangled by the phone mask.
function initialModeFor(identity: string | undefined): Mode {
  if (!identity) return 'phone';
  return /[a-zA-Z@]/.test(identity) ? 'credentials' : 'phone';
}

export function PhoneLoginScreen({ onDiscovered, onForgotPassword, initialIdentity, footer }: PhoneLoginScreenProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>(() => initialModeFor(initialIdentity));
  const [identity, setIdentity] = useState(() =>
    initialModeFor(initialIdentity) === 'phone' ? formatLocal(initialIdentity ?? '') : (initialIdentity ?? ''),
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [request, setRequest] = useState<RequestState>({ kind: 'idle' });
  const [showSlowSkeleton, setShowSlowSkeleton] = useState(false);
  const [clubChoices, setClubChoices] = useState<WizardClubChoice[] | null>(null);

  useEffect(() => {
    if (request.kind !== 'loading') {
      setShowSlowSkeleton(false);
      return;
    }
    const timer = setTimeout(() => setShowSlowSkeleton(true), 300);
    return () => clearTimeout(timer);
  }, [request.kind]);

  const trimmed = identity.trim();
  const phoneComplete = localPhoneDigits(identity).length === 9;
  const emailLike = trimmed.includes('@');
  // Ругаем только когда уверены в категории: незавершённый телефон или кривая почта.
  // Логин не валидируем — у него нет «правильного формата».
  const showPhoneHint = mode === 'phone' && touched && trimmed.length > 0 && !phoneComplete;
  const showEmailHint = mode === 'credentials' && emailLike && touched && !EMAIL_RE.test(trimmed);
  const identityReady = mode === 'phone' ? phoneComplete : trimmed.length > 0;
  const canSubmit = identityReady && isWellFormedPin(password) && request.kind !== 'loading';

  function clearError() {
    if (request.kind === 'error') setRequest({ kind: 'idle' });
  }

  const switchMode = useCallback((next: Mode) => {
    // Меняем маску/роутинг — старое значение не переносим, иначе телефон-маска «протекает»
    // в поле логина и наоборот. Поле очищаем, ошибки и подсказки сбрасываем.
    setMode(next);
    setIdentity('');
    setPassword('');
    setTouched(false);
    setRequest({ kind: 'idle' });
    setClubChoices(null);
  }, []);

  const finishWithDiscovery = useCallback(async () => {
    const response = await discoverAuthenticated();
    if (response.branches.length === 0) {
      setRequest({ kind: 'error', message: t('setup.wizard.phoneLogin.error.noBranches') });
      return;
    }
    onDiscovered(
      response,
      mode === 'phone'
        ? { channel: 'phone', identity: fullPhoneDigits(identity) }
        : { channel: 'email', identity: trimmed },
    );
  }, [identity, mode, onDiscovered, t, trimmed]);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setTouched(true);
      if (!identityReady || !isWellFormedPin(password) || request.kind === 'loading') {
        return;
      }
      // Не дёргаем сеть на заведомо неверной почте — показываем подсказку.
      if (mode === 'credentials' && emailLike && !EMAIL_RE.test(trimmed)) return;
      setRequest({ kind: 'loading' });
      try {
        if (mode === 'phone') {
          await signInByPhone(fullPhoneDigits(identity), password);
          await finishWithDiscovery();
          return;
        }
        const result = await signInByLogin(trimmed, password);
        if (result.requiresClubChoice) {
          setClubChoices(result.clubs);
          setRequest({ kind: 'idle' });
          return;
        }
        await finishWithDiscovery();
      } catch (error) {
        setRequest({ kind: 'error', message: describeError(error, t) });
      }
    },
    [emailLike, finishWithDiscovery, identity, identityReady, mode, password, request.kind, t, trimmed],
  );

  const chooseClub = useCallback(
    async (organizationId: string) => {
      setRequest({ kind: 'loading' });
      try {
        await signInToClub(organizationId, trimmed, password);
        await finishWithDiscovery();
      } catch (error) {
        setClubChoices(null);
        setRequest({ kind: 'error', message: describeError(error, t) });
      }
    },
    [finishWithDiscovery, password, t, trimmed],
  );

  if (clubChoices !== null) {
    return (
      <WizardStepLayout
        stepNumber={1}
        title={t('setup.wizard.phoneLogin.chooseClub.title')}
        subtitle={t('setup.wizard.phoneLogin.chooseClub.subtitle')}
        onBack={() => { setClubChoices(null); setRequest({ kind: 'idle' }); }}
      >

        {request.kind === 'error' && (
          <div role="alert" className="ui-alert">{request.message}</div>
        )}

        <div className="wizard-segment wizard-segment-stack" role="group">
          {clubChoices.map((club) => (
            <button
              key={club.organizationId}
              type="button"
              className="wizard-segment-button"
              disabled={request.kind === 'loading'}
              onClick={() => void chooseClub(club.organizationId)}
            >
              <span className="wizard-segment-body"><strong>{club.name}</strong></span>
            </button>
          ))}
        </div>
      </WizardStepLayout>
    );
  }

  const identityHint = showEmailHint
    ? t('setup.wizard.phoneLogin.hint.email')
    : showPhoneHint
      ? t('setup.wizard.phoneLogin.hint.phone')
      : null;

  // Общее у поля телефона и поля логина; различаются только тип и рамка.
  const identityProps = {
    autoComplete: 'username',
    autoFocus: true,
    spellCheck: false,
    value: identity,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setIdentity(mode === 'phone' ? formatLocal(event.target.value) : event.target.value);
      clearError();
    },
    onBlur: () => setTouched(true),
    'aria-invalid': identityHint !== null,
    'aria-describedby': identityHint !== null ? 'identity-hint' : undefined
  };

  return (
    // Вход — форма входа, а не шаг с «Назад» и «Дальше»: «Войти» стоит во всю ширину под полями,
    // как на любом экране входа. Шапка — та же, что у шагов.
    <WizardStepLayout
      stepNumber={1}
      title={t('setup.wizard.phoneLogin.title')}
      subtitle={t('setup.wizard.phoneLogin.subtitle')}
    >

      <form className="wizard-form" onSubmit={submit} noValidate>
        <label className="ui-field">
          <span className="ui-field-label">
            {mode === 'phone'
              ? t('setup.wizard.phoneLogin.field.phone')
              : t('setup.wizard.phoneLogin.field.credentials')}
          </span>
          {/* Поле логина — прямо в .ui-field: общие стили полей ищут `.ui-field > input`, и
              в безымянной обёртке оно оставалось голым узким полем браузера. */}
          {/* key — новое поле при смене режима: чистит автозаполнение и IME. Поле логина стоит прямо
              в .ui-field: стили кита ищут `.ui-field > input`, и в безымянной обёртке оно оставалось
              голым узким полем браузера (увидено на приёмке в VM). */}
          {mode === 'phone' ? (
            <div className="ui-phone-field">
              <span className="ui-phone-prefix" aria-hidden>{PHONE_PREFIX}</span>
              <input key="phone" {...identityProps} className="ui-phone-input" type="tel" inputMode="tel" placeholder="93 738 00 70" />
            </div>
          ) : (
            <input key="credentials" {...identityProps} type="text" placeholder="name@example.com" />
          )}
          {identityHint !== null && (
            <span id="identity-hint" className="ui-field-hint">{identityHint}</span>
          )}
        </label>

        <div className="ui-field">
          <div className="ui-field-label ui-label-row">
            <label htmlFor="wizard-password-input">{t('setup.wizard.phoneLogin.field.password')}</label>
            <button type="button" className="wizard-link-inline" onClick={onForgotPassword}>
              {t('setup.wizard.phoneLogin.action.forgotPassword')}
            </button>
          </div>
          <div className="ui-password">
            <input
              id="wizard-password-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              inputMode="numeric"
              maxLength={PIN_LENGTH}
              value={password}
              onChange={(event) => { setPassword(keepPinDigits(event.target.value)); clearError(); }}
            />
            <button
              type="button"
              className="ui-password-toggle"
              aria-pressed={showPassword}
              aria-label={showPassword
                ? t('setup.wizard.phoneLogin.action.hidePassword')
                : t('setup.wizard.phoneLogin.action.showPassword')}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            </button>
          </div>
          {/* Кнопка входа не нажимается, пока в поле меньше шести цифр, и раньше про это нигде
              не было сказано: человек видел мёртвую кнопку и не знал, чего ей не хватает. */}
          <span className="ui-field-hint">{t('setup.wizard.phoneLogin.hint.pin', { min: PIN_LENGTH })}</span>
        </div>

        {showSlowSkeleton && (
          <div className="wizard-skeleton-list" aria-hidden>
            <div className="wizard-skeleton-card" />
            <div className="wizard-skeleton-card" />
          </div>
        )}

        {request.kind === 'error' && (
          <div role="alert" className="ui-alert">
            {request.message}
          </div>
        )}

        <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSubmit}>
          {request.kind === 'loading' ? (
            <>
              <Loader2 className="ui-spinner" aria-hidden />
              <span>{t('setup.wizard.phoneLogin.action.signingIn')}</span>
            </>
          ) : (
            <>
              <span>{t('setup.wizard.phoneLogin.action.signIn')}</span>
              <ArrowRight aria-hidden />
            </>
          )}
        </button>

        {/* Запасной способ входа — тихая текстовая ссылка под «Войти», как «Забыли пароль?».
            Без иконки и без веса secondary-кнопки: это второстепенный путь, а не вторая CTA. */}
        <button
          type="button"
          className="wizard-link-inline wizard-mode-switch"
          onClick={() => switchMode(mode === 'phone' ? 'credentials' : 'phone')}
          disabled={request.kind === 'loading'}
        >
          {mode === 'phone'
            ? t('setup.wizard.phoneLogin.action.useCredentials')
            : t('setup.wizard.phoneLogin.action.usePhone')}
        </button>
      </form>
      {footer}
    </WizardStepLayout>
  );
}

function describeError(error: unknown, t: (key: MessageKey) => string): string {
  if (isHostBridgeUnavailableError(error)) {
    return t('setup.wizard.phoneLogin.error.bridgeMissing');
  }
  // Backend returns 401 with no detail (no user enumeration) → one combined, honest message.
  return t('setup.wizard.phoneLogin.error.signInFailed');
}
