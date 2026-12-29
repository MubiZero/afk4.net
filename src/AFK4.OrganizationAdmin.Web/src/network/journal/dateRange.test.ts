import { describe, it, expect } from 'bun:test';
import { isoToDateInput, presetRange } from './dateRange';

describe('presetRange', () => {
  // Сутки местные и целиком: конец на :59.000 терял событие в 23:59:59.4, а сутки по UTC — ночь клуба.
  it('today spans the full local day', () => {
    const r = presetRange('today', new Date(2026, 6, 20, 2, 0, 0));
    expect(r.fromUtc).toBe(new Date(2026, 6, 20, 0, 0, 0, 0).toISOString());
    expect(r.toUtc).toBe(new Date(2026, 6, 20, 23, 59, 59, 999).toISOString());
    expect(isoToDateInput(r.fromUtc)).toBe('2026-07-20');
    expect(isoToDateInput(r.toUtc)).toBe('2026-07-20');
  });
  it('7d goes back six days', () => {
    const r = presetRange('7d', new Date(2026, 6, 20, 12, 0, 0));
    expect(isoToDateInput(r.fromUtc)).toBe('2026-07-14');
  });
});
