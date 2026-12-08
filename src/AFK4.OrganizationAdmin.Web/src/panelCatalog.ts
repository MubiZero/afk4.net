import type { Catalog, Locale } from '@afk4/i18n';

type Strings = Readonly<Record<string, string>>;

const loaded: Partial<Record<Locale, Strings>> = {};

const importers: Record<Locale, () => Promise<Strings>> = {
  ru: async () => (await import('@afk4/i18n/catalogs/organization-admin/ru')).organizationAdminRu,
  en: async () => (await import('@afk4/i18n/catalogs/organization-admin/en')).organizationAdminEn,
  tg: async () => (await import('@afk4/i18n/catalogs/organization-admin/tg')).organizationAdminTg
};

/** Языки, чьи строки нужны экрану: сам язык и запасной (таджикская строка без перевода читается по-русски). */
const needed = (locale: Locale): Locale[] => (locale === 'tg' ? ['tg', 'ru'] : [locale]);

export function isPanelLocaleLoaded(locale: Locale): boolean {
  return needed(locale).every((l) => loaded[l] !== undefined);
}

/** Подгружает строки языка (отдельный чанк на язык): слабому ПК не нужно разбирать два чужих каталога. */
export async function loadPanelLocale(locale: Locale): Promise<void> {
  await Promise.all(
    needed(locale)
      .filter((l) => loaded[l] === undefined)
      .map(async (l) => {
        loaded[l] = await importers[l]();
      })
  );
}

/** Каталог из уже загруженных языков; незагруженные пусты и в показ не попадают. */
export function panelCatalog(): Catalog {
  return { ru: loaded.ru ?? {}, en: loaded.en ?? {}, tg: loaded.tg ?? {} };
}
