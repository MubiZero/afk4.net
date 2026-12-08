import { readFileSync } from 'node:fs';
import { expect, it } from 'bun:test';
import { formatDuration, type DurationRounding } from '@afk4/formatting';
import { createCatalogTranslator } from './core';
import { playerShellCatalog } from './catalogs/playerShell';
import { createTranslator } from './I18nProvider';
import type { Locale } from './messages';

// Общие примеры с Flutter-портом (lib/format/date_time.dart): читает и `flutter test`.
const { duration } = JSON.parse(readFileSync(new URL('../../formatting/test-vectors.json', import.meta.url), 'utf8')) as {
  duration: Array<{ minutes: number; rounding: DurationRounding } & Record<Locale, string>>;
};

it('длительность читается одинаково на трёх языках по общим примерам', () => {
  for (const locale of ['ru', 'en', 'tg'] as const) {
    const t = createTranslator(locale);
    for (const vector of duration) {
      expect([locale, vector.minutes, vector.rounding, formatDuration(vector.minutes, t, vector.rounding)]).toEqual([
        locale, vector.minutes, vector.rounding, vector[locale]
      ]);
    }
  }
});

it('экрану ПК общая фраза доступна из его среза каталога', () => {
  for (const locale of ['ru', 'en', 'tg'] as const) {
    const t = createCatalogTranslator(playerShellCatalog, locale);
    expect(formatDuration(90, t)).toBe(duration.find((v) => v.minutes === 90 && v.rounding === 'floor')![locale]);
  }
});
