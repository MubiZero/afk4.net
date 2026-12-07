import { render, screen, fireEvent } from '@testing-library/react';
import { it, expect } from 'bun:test';
import { I18nProvider, useI18n } from './I18nProvider';
import { I18nCatalogProvider } from './core';
import type { Locale, MessageKey } from './messages';

function Probe({ messageKey, count }: { messageKey: MessageKey; count: number }) {
  const { t } = useI18n();
  return <span>{t(messageKey, { count })}</span>;
}

function renderProbe(locale: Locale, count: number) {
  render(
    <I18nProvider initialLocale={locale}>
      <Probe messageKey="op.dashboard.signals" count={count} />
    </I18nProvider>
  );
}

it('applies Russian plural forms via ICU', () => {
  renderProbe('ru', 1);
  expect(screen.getByText('1 сигнал')).toBeInTheDocument();
});

it('selects the Russian few/many forms by count', () => {
  const { rerender } = render(
    <I18nProvider initialLocale="ru"><Probe messageKey="op.dashboard.signals" count={2} /></I18nProvider>
  );
  expect(screen.getByText('2 сигнала')).toBeInTheDocument();
  rerender(<I18nProvider initialLocale="ru"><Probe messageKey="op.dashboard.signals" count={5} /></I18nProvider>);
  expect(screen.getByText('5 сигналов')).toBeInTheDocument();
});

it('applies English plural forms for the en locale', () => {
  renderProbe('en', 1);
  expect(screen.getByText('1 signal')).toBeInTheDocument();
  renderProbe('en', 2);
  expect(screen.getByText('2 signals')).toBeInTheDocument();
});

it('returns a plain message unchanged when called without values', () => {
  function Plain() {
    const { t } = useI18n();
    return <span>{t('auth.field.password')}</span>;
  }
  render(<I18nProvider initialLocale="ru"><Plain /></I18nProvider>);
  expect(screen.getByText('ПИН-код')).toBeInTheDocument();
});

// Читалка берёт язык из атрибута lang, а не из текста: пока в разметке панели стояло lang="en",
// русский интерфейс зачитывался английским голосом. Атрибут должен идти за выбором человека.
it('keeps <html lang> in step with the chosen locale', () => {
  function Switcher() {
    const { locale, setLocale } = useI18n();
    return <button type="button" onClick={() => setLocale(locale === 'ru' ? 'tg' : 'ru')}>{locale}</button>;
  }
  render(<I18nProvider initialLocale="ru"><Switcher /></I18nProvider>);
  expect(document.documentElement.lang).toBe('ru');
  fireEvent.click(screen.getByRole('button', { name: 'ru' }));
  expect(document.documentElement.lang).toBe('tg');
});

// Каталог с подгрузкой языков: язык переключается, когда строки нового языка уже приехали, а не раньше —
// иначе на кадр показались бы сырые ключи.
it('switches the locale only after the new strings are loaded', async () => {
  const strings = { ru: { hello: 'Привет' }, en: {} as Record<string, string>, tg: {} as Record<string, string> };
  let finishLoading: () => void = () => {};
  const load = () =>
    new Promise<void>((resolve) => {
      finishLoading = () => {
        strings.en = { hello: 'Hello' };
        resolve();
      };
    });
  function Switcher() {
    const { t, setLocale } = useI18n();
    return <button onClick={() => setLocale('en')}>{t('hello' as MessageKey)}</button>;
  }
  render(
    <I18nCatalogProvider catalog={strings} initialLocale="ru" beforeLocaleChange={load}>
      <Switcher />
    </I18nCatalogProvider>
  );
  fireEvent.click(screen.getByText('Привет'));
  expect(screen.getByText('Привет')).toBeInTheDocument();
  finishLoading();
  expect(await screen.findByText('Hello')).toBeInTheDocument();
});
