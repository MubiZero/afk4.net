import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggle: () => void;
}

// Без провайдера (юнит-тесты) тема тёмная, а переключатель ничего не делает: так же, как в боевой
// сборке до первого выбора.
const ThemeContext = createContext<ThemeContextValue>({ theme: 'dark', setTheme: () => {}, toggle: () => {} });

// Клубы киберспортивные, смены ночные: по умолчанию тёмная тема, чтобы белый экран не бил по глазам.
// Только явный выбор человека (он сохраняется) эту тему меняет; системная настройка не спрашивается.
function readStoredTheme(storageKey: string | undefined): Theme {
  if (storageKey === undefined) return 'dark';
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* хранилище недоступно: остаётся тема по умолчанию */
  }
  return 'dark';
}

/**
 * Тема одна на все приложения: `data-theme` на корне, по нему @afk4/tokens отдаёт цвета; класс
 * `dark` рядом нужен Tailwind в Platform Control.
 *
 * `storageKey` — где помнить выбор (свой у каждого приложения, чтобы выбор в одном не менял другое);
 * без ключа выбор не сохраняется. `onApply` — что ещё сделать при смене: окну Windows сообщить цвет
 * заголовка (Панель, мастер).
 */
export function ThemeProvider({ storageKey, onApply, children }: {
  storageKey?: string;
  onApply?: (theme: Theme) => void;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme(storageKey));

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-theme', theme);
    onApply?.(theme);
  }, [theme, onApply]);

  // Запоминаем только осознанный выбор: умолчание остаётся «невыбранным», и будущая смена
  // умолчания применится к тем, кто ничего не трогал.
  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    if (storageKey === undefined) return;
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      /* запомнить не вышло — не страшно */
    }
  }, [storageKey]);

  const toggle = useCallback(() => setTheme(theme === 'dark' ? 'light' : 'dark'), [theme, setTheme]);

  const value = useMemo(() => ({ theme, setTheme, toggle }), [theme, setTheme, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
