import { Moon, Sun } from 'lucide-react';
import { SUPPORTED_LOCALES, useI18n, type Locale } from '@afk4/i18n';
import { useOperatorTheme } from './operatorTheme';

// The toggle cycles through SUPPORTED_LOCALES; the visible code shows the current locale.
const LOCALE_CODE: Record<Locale, string> = { ru: 'RU', en: 'EN', tg: 'TJ' };

// Language + theme toggles shared by the auth titlebar and the signed-in console header, so both
// surfaces switch language and light/dark the same way.
export function TitlebarControls() {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggleTheme } = useOperatorTheme();

  const cycleLanguage = () => {
    setLocale(SUPPORTED_LOCALES[(SUPPORTED_LOCALES.indexOf(locale) + 1) % SUPPORTED_LOCALES.length]);
  };
  const themeLabel = theme === 'dark' ? t('op.shell.themeToLight') : t('op.shell.themeToDark');

  return (
    <>
      <button
        type="button"
        className="titlebar-toolbtn"
        aria-label={t('op.shell.changeLanguage')}
        title={t('op.shell.changeLanguage')}
        onClick={cycleLanguage}
      >
        {LOCALE_CODE[locale]}
      </button>
      <button
        type="button"
        className="titlebar-toolbtn"
        aria-label={themeLabel}
        title={themeLabel}
        onClick={toggleTheme}
      >
        {theme === 'dark' ? <Moon size={15} aria-hidden /> : <Sun size={15} aria-hidden />}
      </button>
    </>
  );
}
