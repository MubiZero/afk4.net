import { Moon, Sun } from 'lucide-react';
import { LOCALE_SHORT, nextLocale, useI18n } from '@afk4/i18n';
import { useTheme } from '@afk4/ui/react';

// Language + theme toggles shared by the auth titlebar and the signed-in console header, so both
// surfaces switch language and light/dark the same way.
export function TitlebarControls() {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggle } = useTheme();

  const themeLabel = theme === 'dark' ? t('op.shell.themeToLight') : t('op.shell.themeToDark');

  return (
    <>
      <button
        type="button"
        className="titlebar-toolbtn"
        aria-label={t('op.shell.changeLanguage')}
        title={t('op.shell.changeLanguage')}
        onClick={() => setLocale(nextLocale(locale))}
      >
        {LOCALE_SHORT[locale]}
      </button>
      <button
        type="button"
        className="titlebar-toolbtn"
        aria-label={themeLabel}
        title={themeLabel}
        onClick={toggle}
      >
        {theme === 'dark' ? <Moon size={15} aria-hidden /> : <Sun size={15} aria-hidden />}
      </button>
    </>
  );
}
