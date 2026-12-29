import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Три жёстких колонки сбрасывали четвёртую цифру «Времени игры» на вторую строку.
it('колонок в цифрах отчёта столько, сколько цифр', () => {
  const css = readFileSync(join(import.meta.dir, '26-reports.css'), 'utf8');
  expect(css).toMatch(/\.reports-figures \{ display: grid; grid-auto-flow: column; grid-auto-columns: minmax\(0, 1fr\);/);
});
