import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { I18nCatalogProvider, readStoredLocale, type Catalog, type Locale } from '@afk4/i18n';
import { isPanelLocaleLoaded, loadPanelLocale, panelCatalog } from './panelCatalog';

/**
 * Строки Панели: без чужих разделов (приложение игрока, экран ПК, Platform Control, мастер установки)
 * и только активного языка, остальные подгружаются при смене языка. Полный каталог трёх языков был
 * больше половины кода Панели, и слабый кассовый ПК разбирал его на каждом запуске ради строк, которых
 * Панель не показывает. Ключ из исключённого раздела покажется сырым — поэтому тест Панели запрещает
 * их упоминать (panelCatalogScope.test).
 *
 * Пока строки языка не пришли, ничего не рисуем, а не показываем ключи; `main.tsx` ждёт их заранее
 * (`loadPanelLocale`), так что пустой кадр бывает только вне запуска (тесты, смена языка не мигает:
 * язык переключается после загрузки).
 */
export function PanelI18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  const [startLocale] = useState<Locale>(() => initialLocale ?? readStoredLocale());
  const [catalog, setCatalog] = useState<Catalog | null>(() => (isPanelLocaleLoaded(startLocale) ? panelCatalog() : null));

  useEffect(() => {
    if (catalog !== null) return;
    let cancelled = false;
    // Сбой загрузки не должен оставить пустой экран: показываем то, что есть (ключи), а не ничего.
    void loadPanelLocale(startLocale)
      .catch((error) => console.error('Panel strings failed to load', error))
      .then(() => {
        if (!cancelled) setCatalog(panelCatalog());
      });
    return () => {
      cancelled = true;
    };
  }, [catalog, startLocale]);

  const beforeLocaleChange = useCallback(async (locale: Locale) => {
    await loadPanelLocale(locale);
    setCatalog(panelCatalog());
  }, []);

  if (catalog === null) return null;
  return (
    <I18nCatalogProvider catalog={catalog} initialLocale={startLocale} beforeLocaleChange={beforeLocaleChange}>
      {children}
    </I18nCatalogProvider>
  );
}
