import { describe, expect, it } from 'bun:test';
import { slugify } from './slugify';

describe('slugify', () => {
  it('lowercases and hyphenates latin input', () => {
    expect(slugify('AFK4 Demo Club')).toBe('afk4-demo-club');
  });

  it('transliterates cyrillic to latin', () => {
    expect(slugify('AFK4 Душанбе')).toBe('afk4-dushanbe');
  });

  it('collapses repeats and trims edge hyphens', () => {
    expect(slugify('  Привет,  Мир!! ')).toBe('privet-mir');
  });

  it('returns empty string when nothing maps', () => {
    expect(slugify('——')).toBe('');
  });
});

it('keeps Tajik letters instead of dropping them', () => {
  expect(slugify('Киберарена Ҷавон')).toBe('kiberarena-javon');
  expect(slugify('Ғалаба Қӯрғон Ҳисорӣ')).toBe('ghalaba-qurghon-hisori');
});
