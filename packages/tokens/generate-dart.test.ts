import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { DART_OUTPUT, cssBlockToDart, generateDart } from './scripts/generate-dart';

const css = `
[data-theme="player"] {
  color-scheme: dark;
  --surface-canvas: #080c0b;
  --text-strong: rgba(242, 251, 248, 0.86);
  --accent-rgb: 44, 197, 146;
  --shadow-card: 0 1px 0 rgba(0, 0, 0, 0.35), 0 10px 28px rgba(0, 0, 0, 0.45);
  --brand-mark-active: #2DD4A7;
}
[data-theme="player-light"] {
  --surface-canvas: #f3f6f5;
}`;

describe('cssBlockToDart', () => {
  const dart = cssBlockToDart(css, '[data-theme="player"]', 'PlayerTokensDark');

  test('hex становится непрозрачным Color с именем в camelCase', () => {
    expect(dart).toContain('static const Color surfaceCanvas = Color(0xFF080C0B);');
    expect(dart).toContain('static const Color brandMarkActive = Color(0xFF2DD4A7);');
  });

  test('rgba переводит альфу в байт', () => {
    expect(dart).toContain('static const Color textStrong = Color(0xDBF2FBF8);');
  });

  test('не-цвета пропускаются', () => {
    expect(dart).not.toContain('shadowCard');
    expect(dart).not.toContain('accentRgb');
    expect(dart).not.toContain('colorScheme');
  });

  test('блок берётся только свой', () => {
    expect(dart).toContain('abstract final class PlayerTokensDark');
    expect(dart).not.toContain('0xFFF3F6F5');
  });

  test('нет блока — ошибка, а не пустой класс', () => {
    expect(() => cssBlockToDart(css, '[data-theme="nope"]', 'X')).toThrow();
  });
});

test('tokens.g.dart во Flutter свежий (иначе: cd packages/tokens && bun run gen:dart)', () => {
  expect(readFileSync(DART_OUTPUT, 'utf8')).toBe(generateDart());
});
