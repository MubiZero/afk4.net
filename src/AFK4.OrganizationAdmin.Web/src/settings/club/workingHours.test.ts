import { describe, expect, it } from 'bun:test';
import { allDayWorkingHours, defaultWorkingHours, isAllDay, normalizeWorkingHours } from './workingHours';
import { buildUpdateBranchProfileRequest, mapProfileToForm } from './branchProfileRequest';

describe('workingHours model', () => {
  it('default has 7 days Mon..Sun, all open', () => {
    const days = defaultWorkingHours();
    expect(days.map((d) => d.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(days.every((d) => !d.isClosed)).toBe(true);
  });

  it('normalize null/undefined returns default 7 days', () => {
    expect(normalizeWorkingHours(undefined)).toHaveLength(7);
    expect(normalizeWorkingHours(null)).toHaveLength(7);
  });

  it('normalize fills missing days and keeps provided ones', () => {
    const days = normalizeWorkingHours([{ dayOfWeek: 3, isClosed: true, openTime: null, closeTime: null }]);
    expect(days).toHaveLength(7);
    expect(days.find((d) => d.dayOfWeek === 3)?.isClosed).toBe(true);
    expect(days.find((d) => d.dayOfWeek === 1)?.isClosed).toBe(false);
  });
});

// Клуб часы не указывал — сохранение любого другого поля не должно записать за него 10:00–22:00.
describe('часы не указаны', () => {
  it('остаются пустыми от профиля до запроса на сохранение', () => {
    const form = mapProfileToForm({ name: 'Клуб', city: 'Душанбе', workingHours: [] } as never);
    expect(form.workingHours).toEqual([]);
    expect(buildUpdateBranchProfileRequest('org', form).workingHours).toEqual([]);
  });

  it('«Круглосуточно» — семь дней 00:00–23:59', () => {
    expect(isAllDay(allDayWorkingHours())).toBe(true);
    expect(isAllDay(defaultWorkingHours())).toBe(false);
  });
});
