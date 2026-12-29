import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { SupportedLocales } from '@afk4/contracts';
import { formatNumber as fmtNumber, formatDateParts } from '@afk4/formatting';
import { IntlMessageFormat } from 'intl-messageformat';
import type { Locale, MessageKey } from './messages';

/**
 * Каталог строк по языкам. Полный — у Панели, приложения и мастера; экрану ПК хватает своей части
 * (`catalogs/playerShell.ts`): весь каталог — больше мегабайта JS на холодный старт киоска.
 */
export type Catalog = Readonly<Record<Locale, Readonly<Record<string, string>>>>;

interface I18nContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  formatNumber: (n: number) => string;
  formatDate: (iso: string) => string;
}
const I18nContext = createContext<I18nContextValue | null>(null);
const LOCALE_TAG: Record<Locale, string> = { ru: 'ru-RU', en: 'en-US', tg: 'tg-TJ' };
// Locale fallback (decision P6): tg → ru → key, en → key, ru → key. ru is this
// market's lingua franca, so an untranslated tg string degrades to ru, never EN.
const LOCALE_FALLBACK: Record<Locale, readonly Locale[]> = { ru: [], en: [], tg: ['ru'] };
const DEFAULT_LOCALE: Locale = SupportedLocales.Russian;

/** Языки интерфейса в порядке переключателя: тот же список, на котором сервер шлёт SMS и пуши. */
export const SUPPORTED_LOCALES: readonly Locale[] = Object.values(SupportedLocales);

/** Метка на кнопке языка: код, а не слово. Тоҷикӣ — «TJ», хотя код локали 'tg': так принято у людей. */
export const LOCALE_SHORT: Readonly<Record<Locale, string>> = { ru: 'RU', en: 'EN', tg: 'TJ' };

/** Название языка на нём самом, как его ищет человек в списке. */
export const LOCALE_NAME: Readonly<Record<Locale, string>> = { ru: 'Русский', en: 'English', tg: 'Тоҷикӣ' };

/** Следующий язык по кругу переключателя: кнопка одна, а языков три. */
export function nextLocale(current: Locale): Locale {
  return SUPPORTED_LOCALES[(SUPPORTED_LOCALES.indexOf(current) + 1) % SUPPORTED_LOCALES.length];
}

// Язык интерфейса для форматирования вне React: суммы и время в помощниках Панели вызываются из
// сотни мест, и протаскивать в каждое язык из useI18n — шум без пользы. Язык один на приложение;
// провайдер обновляет его при каждой отрисовке, а смена языка перерисовывает всё дерево.
let activeLocale: Locale = DEFAULT_LOCALE;

/** BCP-47 тег языка — для `@afk4/formatting` и `@afk4/money`, когда язык приходит не из интерфейса (подписи на двух языках). */
export function localeTag(locale: Locale): string {
  return LOCALE_TAG[locale];
}

/** BCP-47 тег языка интерфейса — для `@afk4/formatting` и `@afk4/money` вне компонентов. */
export function activeLocaleTag(): string {
  return LOCALE_TAG[activeLocale];
}

// Compiled ICU messages cached by locale-tag + raw message text (a given key+locale
// resolves to a stable string, so this never goes stale within a session).
const icuCache = new Map<string, IntlMessageFormat>();

function resolveMessage(catalog: Catalog, locale: Locale, key: MessageKey): string {
  const direct = catalog[locale][key];
  if (direct !== undefined) return direct;
  for (const fb of LOCALE_FALLBACK[locale]) {
    const value = catalog[fb][key];
    if (value !== undefined) return value;
  }
  return key;
}

function formatIcu(message: string, localeTag: string, values: Record<string, string | number>): string {
  const cacheKey = `${localeTag} ${message}`;
  let formatter = icuCache.get(cacheKey);
  if (formatter === undefined) {
    formatter = new IntlMessageFormat(message, localeTag);
    icuCache.set(cacheKey, formatter);
  }
  return String(formatter.format(values));
}

// Standalone translator for a fixed locale over a given catalog — the provider's t and
// createTranslator are both built on it.
export function createCatalogTranslator(catalog: Catalog, locale: Locale) {
  return (key: MessageKey, values?: Record<string, string | number>): string => {
    const message = resolveMessage(catalog, locale, key);
    if (values === undefined && !message.includes('{')) {
      return message;
    }
    try {
      return formatIcu(message, LOCALE_TAG[locale], values ?? {});
    } catch {
      return message;
    }
  };
}
const STORAGE_KEY = 'afk4.locale';

export function isLocale(value: unknown): value is Locale {
  return (SUPPORTED_LOCALES as readonly unknown[]).includes(value);
}

/** Язык, выбранный в прошлый раз (или `ru`): провайдеру с отложенной загрузкой каталога он нужен до первого показа. */
export function readStoredLocale(): Locale {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return isLocale(stored) ? stored : DEFAULT_LOCALE; // clamp unknown/stale values to ru
  } catch {
    return DEFAULT_LOCALE;
  }
}

/**
 * Язык, с которым человек пришёл по ссылке (`?lang=tg`, её ставит экран активации в Пульте):
 * у Панели свой адрес и своя память, и без ссылки выбранный там язык терялся. Параметр
 * запоминается и убирается из адреса, чтобы перезагрузка не отменяла более поздний выбор.
 */
export function adoptLinkedLocale(): void {
  const url = new URL(window.location.href);
  const linked = url.searchParams.get('lang');
  if (linked === null) return;
  if (isLocale(linked)) writeStoredLocale(linked);
  url.searchParams.delete('lang');
  window.history.replaceState(window.history.state, '', url);
}

/** Выбирал ли кто-то язык на этом адресе; нет — решает первый экран (например, по браузеру). */
export function hasStoredLocale(): boolean {
  try {
    return isLocale(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

function writeStoredLocale(locale: Locale): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* persistence is best-effort; ignore quota/availability errors */
  }
}

export function I18nCatalogProvider({
  catalog,
  children,
  initialLocale,
  beforeLocaleChange
}: {
  catalog: Catalog;
  children: ReactNode;
  initialLocale?: Locale;
  /**
   * Для каталога, который подгружает языки по требованию: язык меняется, когда это обещание
   * выполнено (и `catalog` уже обновлён), а не раньше, иначе на кадр мелькнули бы сырые ключи.
   * Сбой загрузки язык не блокирует: строки упадут на запасной язык или ключ, а не зависнут.
   */
  beforeLocaleChange?: (locale: Locale) => Promise<void>;
}) {
  // Explicit prop wins (tests, server-seeded value); otherwise the persisted choice, else ru.
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? readStoredLocale());

  const setLocale = useCallback(
    (l: Locale) => {
      const apply = () => {
        setLocaleState(l);
        writeStoredLocale(l);
      };
      if (beforeLocaleChange === undefined) apply();
      else void beforeLocaleChange(l).then(apply, apply);
    },
    [beforeLocaleChange]
  );

  // Читалка выбирает голос и правила чтения по атрибуту lang, а не по тексту на экране: без
  // этого русский интерфейс панели зачитывался английским голосом (в разметке стояло lang="en"),
  // а таджикский — русским. Переключатель языка есть во всех трёх приложениях, поэтому атрибут
  // держит провайдер, а не разметка.
  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  }, [locale]);

  activeLocale = locale;
  const t = useMemo(() => createCatalogTranslator(catalog, locale), [catalog, locale]);

  const formatNumber = useCallback((n: number) => fmtNumber(n, LOCALE_TAG[locale]), [locale]);
  const formatDate = useCallback(
    (iso: string) => formatDateParts(iso, LOCALE_TAG[locale], { dateStyle: 'medium', timeStyle: 'short' }),
    [locale]
  );

  const value = useMemo(
    () => ({ locale, setLocale, t, formatNumber, formatDate }),
    [locale, setLocale, t, formatNumber, formatDate]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx === null) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
