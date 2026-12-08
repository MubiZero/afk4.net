import { describe, expect, it } from 'bun:test';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider, useI18n } from './I18nProvider';
import { activeLocaleTag, LOCALE_NAME, LOCALE_SHORT, nextLocale, SUPPORTED_LOCALES } from './core';
import { formatMinorUnits } from './money';

function Probe() {
  const { t, locale, setLocale } = useI18n();
  return (
    <div>
      <span>nav:{t('nav.overview')}</span>
      <span>loc:{locale}</span>
      <button onClick={() => setLocale('en')}>en</button>
    </div>
  );
}

describe('i18n', () => {
  it('defaults to Russian', () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByText('nav:Обзор')).toBeInTheDocument();
    expect(screen.getByText('loc:ru')).toBeInTheDocument();
  });
  it('switches to English', () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('nav:Overview')).toBeInTheDocument();
  });
  it('returns the key when a translation is missing', () => {
    render(<I18nProvider><MissingProbe /></I18nProvider>);
    expect(screen.getByText('out:does.not.exist')).toBeInTheDocument();
  });
  it('seeds the initial locale from localStorage', () => {
    localStorage.setItem('afk4.locale', 'en');
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByText('loc:en')).toBeInTheDocument();
  });
  it('clamps an unknown persisted locale to ru', () => {
    localStorage.setItem('afk4.locale', 'zz');
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByText('loc:ru')).toBeInTheDocument();
  });
  it('persists the locale to localStorage on change', () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    fireEvent.click(screen.getByRole('button')); // setLocale('en')
    expect(localStorage.getItem('afk4.locale')).toBe('en');
  });
});

function MissingProbe() {
  const { t } = useI18n();
  return <span>out:{t('does.not.exist' as never)}</span>;
}

// Суммы и время в помощниках Панели форматируются вне React и берут язык отсюда: раньше там стоял
// ru-RU, и английский и таджикский интерфейсы показывали даты по-русски.
describe('activeLocaleTag', () => {
  it('follows the language the provider renders', () => {
    render(<I18nProvider initialLocale="en"><Probe /></I18nProvider>);
    expect(activeLocaleTag()).toBe('en-US');
    render(<I18nProvider initialLocale="tg"><Probe /></I18nProvider>);
    expect(activeLocaleTag()).toBe('tg-TJ');
  });

  it('сумма пишется так, как пишет числа язык интерфейса', () => {
    render(<I18nProvider initialLocale="ru"><Probe /></I18nProvider>);
    expect(formatMinorUnits(2250, 'TJS')).toBe('22,5 с.');
    expect(formatMinorUnits(1000, 'GBP')).toBe('10 GBP');
    render(<I18nProvider initialLocale="en"><Probe /></I18nProvider>);
    expect(formatMinorUnits(2250, 'TJS')).toBe('22.5 с.');
  });
});

describe('переключатель языка', () => {
  it('идёт по кругу и возвращается к первому языку', () => {
    expect(nextLocale('ru')).not.toBe('ru');
    const visited = [SUPPORTED_LOCALES[0]];
    for (let i = 1; i < SUPPORTED_LOCALES.length; i += 1) visited.push(nextLocale(visited[i - 1]));
    expect(new Set(visited).size).toBe(SUPPORTED_LOCALES.length);
    expect(nextLocale(visited[visited.length - 1])).toBe(SUPPORTED_LOCALES[0]);
  });

  it('у каждого языка есть метка и название', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALE_SHORT[locale]).toMatch(/^[A-Z]{2}$/);
      expect(LOCALE_NAME[locale].length).toBeGreaterThan(0);
    }
  });
});
