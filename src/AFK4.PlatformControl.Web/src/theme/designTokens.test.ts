import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('design tokens', () => {
  // Панель не имеет права заводить собственные цвета и собственные примитивы: и то и другое
  // уже есть в @afk4/tokens и @afk4/ui. Именно параллельный набор делал её «чужим шаблоном».
  it('builds on the shared token and UI packages, with no private palette', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    expect(css).toContain('@afk4/ui/kit.css');
    expect(css).toContain('@afk4/ui/rail.css');
    expect(css).toContain('@afk4/ui/auth.css');
  });

  it('declares no colour values of its own in the local layers', () => {
    for (const layer of ['01-base', '02-shell', '10-clubs', '11-organization', '12-money', '13-forms', '14-games']) {
      const css = readFileSync(new URL(`../styles/${layer}.css`, import.meta.url), 'utf8');
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});
