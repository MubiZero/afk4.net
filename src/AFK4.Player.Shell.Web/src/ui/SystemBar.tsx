import { ShellBridgeRequestTypeNames, SupportedLocales, type ShellSystemStateDto } from '@afk4/contracts';
import { formatClock } from '@afk4/formatting';
import { localeTag, useI18n, type Locale } from '@afk4/i18n';
import { Wifi, WifiOff } from 'lucide-react';
import { requestHost } from '../host/shellHost';
import { SystemControls } from './SystemControls';
import { useClock } from '@afk4/ui/react';

/**
 * Системная строка: без проводника её нет больше нигде (спека, §3). Язык, связь и часы клуба.
 * Названия языков — на самих языках, как их ищет человек, поэтому они не в каталоге строк.
 */
const LANGUAGES: { locale: Locale; label: string }[] = [
  { locale: SupportedLocales.Russian, label: 'Рус' },
  { locale: SupportedLocales.Tajik, label: 'Тоҷ' },
  { locale: SupportedLocales.English, label: 'Eng' }
];

interface SystemBarProps {
  /** null — служба ПК ещё не ответила: связь не проверена, и «Нет связи» здесь было бы неправдой. */
  online: boolean | null;
  /** Звук, микрофон, раскладка — от хоста; null — кнопок нет. */
  system?: ShellSystemStateDto | null;
  /** Человек выбрал язык сам — с этой минуты язык филиала его не перебивает. */
  onLocaleChosen?: () => void;
}

/** Выбор языка: внизу экрана без сессии и в шапке экрана сессии. */
export function LanguageSwitch({ onLocaleChosen }: { onLocaleChosen?: () => void }) {
  const { t, locale, setLocale } = useI18n();

  const choose = (next: Locale) => {
    onLocaleChosen?.();
    setLocale(next);
    // Хост помнит выбор до выхода игрока; без хоста язык просто меняется на странице.
    requestHost(ShellBridgeRequestTypeNames.UiSetLocale, { locale: next }).catch(() => {});
  };

  return (
    <div className="system-bar__languages" role="group" aria-label={t('common.player.language')}>
      {LANGUAGES.map((language) => (
        <button
          key={language.locale}
          type="button"
          className="system-bar__language"
          aria-pressed={language.locale === locale}
          onClick={() => choose(language.locale)}
        >
          {language.label}
        </button>
      ))}
    </div>
  );
}

export function SystemBar({ online, system = null, onLocaleChosen }: SystemBarProps) {
  const { t, locale } = useI18n();
  const now = useClock('minute');

  return (
    <footer className="system-bar">
      <LanguageSwitch onLocaleChosen={onLocaleChosen} />
      <span className="system-bar__grow" />
      <SystemControls system={system} />
      {online === null ? null : (
        <span className={online ? 'system-bar__network' : 'system-bar__network system-bar__network--down'}>
          {online ? <Wifi aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
          {online ? t('playerShell.system.online') : t('playerShell.system.offline')}
        </span>
      )}
      <span className="system-bar__clock mono">
        {formatClock(new Date(now), localeTag(locale))}
      </span>
    </footer>
  );
}
