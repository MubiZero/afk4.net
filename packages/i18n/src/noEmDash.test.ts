import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '../../..');
// Учебные и подставные данные изображают то, что набрал клуб: там тире — его текст, а не наш.
const SKIP = /\.test\.|devMock|devHost|[\\/](demo|test)[\\/]|node_modules/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !SKIP.test(path) ? [path] : [];
  });
}

const webDirs = readdirSync(join(root, 'src'))
  .filter((name) => name.endsWith('.Web'))
  .map((name) => join(root, 'src', name, 'src'));

describe('длинное тире', () => {
  // Каталог строк его не содержит, поэтому оно приезжало на экран из склеек в коде:
  // «28 дек. — 28 янв.», «PC-05 — идёт сессия».
  it('не склеивает строки на экране', () => {
    const found = webDirs.flatMap(sources).flatMap((path) => {
      const code = readFileSync(path, 'utf8')
        // Комментарии гасим, сохраняя номера строк.
        .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''))
        .replace(/\/\/.*$/gm, '');
      return code.split('\n').flatMap((line, index) => (line.includes(' — ') ? [`${path}:${index + 1}`] : []));
    });
    expect(found).toEqual([]);
  });
});
