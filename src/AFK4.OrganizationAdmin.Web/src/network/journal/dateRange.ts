import { toDateInputValue } from '@afk4/formatting';

export interface UtcRange {
  fromUtc: string;
  toUtc: string;
}

export type RangePreset = 'today' | '7d' | '30d';

// Сутки — местные: в UTC ночные записи клуба уезжали во вчерашний день.
export function presetRange(preset: RangePreset, now: Date): UtcRange {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const back = preset === 'today' ? 0 : preset === '7d' ? 6 : 29;
  const start = new Date(y, m, d - back, 0, 0, 0);
  const end = new Date(y, m, d, 23, 59, 59, 999);
  return { fromUtc: start.toISOString(), toUtc: end.toISOString() };
}

export function isoToDateInput(iso: string): string {
  return toDateInputValue(new Date(iso));
}
