import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HEX = /^#([0-9a-f]{6})$/i;
const RGBA = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i;

const byte = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function toDartColor(value: string): string | null {
  const hex = HEX.exec(value);
  if (hex) return `0xFF${hex[1].toUpperCase()}`;
  const rgba = RGBA.exec(value);
  if (rgba) {
    const [r, g, b] = [rgba[1], rgba[2], rgba[3]].map(Number);
    return `0x${byte(Math.round(Number(rgba[4]) * 255))}${byte(r)}${byte(g)}${byte(b)}`;
  }
  return null;
}

/** Цветовые токены одного блока `tokens.css` как Dart-класс констант. Не-цвета пропускаются. */
export function cssBlockToDart(css: string, selector: string, className: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`В tokens.css нет блока ${selector}`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const lines: string[] = [];
  for (const [, name, value] of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    const color = toDartColor(value.trim());
    if (color) lines.push(`  static const Color ${camel(name)} = Color(${color});`);
  }
  return `abstract final class ${className} {\n${lines.join('\n')}\n}\n`;
}

const THEMES = [
  ['[data-theme="player"]', 'PlayerTokensDark'],
  ['[data-theme="player-light"]', 'PlayerTokensLight'],
] as const;

export const DART_OUTPUT = join(
  import.meta.dir, '..', '..', '..', 'src', 'afk4_customer_app', 'lib', 'theme', 'tokens.g.dart',
);

export function generateDart(): string {
  const css = readFileSync(join(import.meta.dir, '..', 'tokens.css'), 'utf8');
  const header =
    '// Сгенерировано packages/tokens/scripts/generate-dart.ts из tokens.css. Не править руками.\n' +
    "import 'dart:ui';\n";
  return [header, ...THEMES.map(([sel, cls]) => cssBlockToDart(css, sel, cls))].join('\n');
}

if (import.meta.main) {
  writeFileSync(DART_OUTPUT, generateDart());
  console.log(`generated ${DART_OUTPUT}`);
}
