import { readFileSync } from 'node:fs';
import { it, expect } from 'bun:test';
import { minorToMajor, majorToMinor, currencySymbol, formatMoney, priceForMinutes, parseMoneyInput, formatMoneyInput } from './index';

// Общие примеры с Flutter-портом (src/afk4_customer_app/lib/money/money.dart): читает и `flutter test`.
const vectors = JSON.parse(readFileSync(new URL('../test-vectors.json', import.meta.url), 'utf8')) as {
  formatMoney: Array<{ minor: number; currency: string; locale: string; expected: string }>;
  parseMoneyInput: Array<{ text: string; expected: number | null }>;
  formatMoneyInput: Array<{ minor: number; expected: string }>;
  majorToMinor: Array<{ major: number; expected: number }>;
};
// Intl ставит между разрядами неразрывный или узкий пробел; в векторах обычный.
const spaced = (value: string) => value.replace(/\s/g, ' ');
const intlTag: Record<string, string> = { ru: 'ru-RU', en: 'en-US', tg: 'tg-TJ' };

it('converts minor units to major units', () => {
  expect(minorToMajor(12345)).toBe(123.45);
  expect(minorToMajor(250)).toBe(2.5);
  expect(minorToMajor(0)).toBe(0);
});

it('converts major units to minor units, rounding to the nearest minor unit', () => {
  expect(majorToMinor(99.99)).toBe(9999);
  expect(majorToMinor(2.5)).toBe(250);
  expect(majorToMinor(0)).toBe(0);
  expect(majorToMinor(1.005)).toBe(101);
  for (const { major, expected } of vectors.majorToMinor) expect([major, majorToMinor(major)]).toEqual([major, expected]);
});

it('maps known currency codes to short UI signs', () => {
  expect(currencySymbol('TJS')).toBe('с.');
  expect(currencySymbol('usd')).toBe('$');
});

it('falls back to the ISO code for unknown currencies', () => {
  expect(currencySymbol('GBP')).toBe('GBP');
});

it('formats money the way a person reads it: short sign, no fraction on whole amounts, real minus', () => {
  for (const { minor, currency, locale, expected } of vectors.formatMoney) {
    expect([minor, currency, locale, spaced(formatMoney(minor, currency, intlTag[locale]))]).toEqual([minor, currency, locale, expected]);
  }
});

it('prices billable minutes from an hourly price in whole minor units, rounding half up', () => {
  expect(priceForMinutes(1000, 60)).toBe(1000);
  expect(priceForMinutes(1000, 15)).toBe(250);
  expect(priceForMinutes(1000, 7)).toBe(117);
  expect(priceForMinutes(3000, 1)).toBe(50);
  expect(priceForMinutes(1000, 0)).toBe(0);
});

it('parses what a person types into the amount field', () => {
  for (const { text, expected } of vectors.parseMoneyInput) expect([text, parseMoneyInput(text)]).toEqual([text, expected]);
});

it('writes an amount into the field with a comma and no trailing zeros', () => {
  for (const { minor, expected } of vectors.formatMoneyInput) expect([minor, formatMoneyInput(minor)]).toEqual([minor, expected]);
});

it('reads back what it wrote', () => {
  for (const minor of [0, 1, 5, 10, 99, 100, 1250, 125075]) expect(parseMoneyInput(formatMoneyInput(minor))).toBe(minor);
});
