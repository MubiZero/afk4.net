import { describe, expect, it } from 'bun:test';
import { messages } from '@afk4/i18n';
import { buildShiftReportData, buildShiftReportText } from './shiftReport';
import type { ShiftRevenueDto } from '../operatorApiClients';
import { shiftDto } from './cashFixtures';

const m = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
// мини-t без провайдера: бьём прямо в ru-словарь
const t = (key: string) => (messages.ru as Record<string, string>)[key] ?? key;

function openRevenue(): ShiftRevenueDto {
  return {
    shiftId: 's1', organizationId: 'o', branchId: 'b1',
    openedByStaffUserId: 'u1', closedByStaffUserId: null, state: 'open',
    earned: { time: m(80000), goods: m(41000), noShow: m(2000), tournaments: m(0), total: m(123000) },
    inflow: { cash: m(90000), nonCash: m(33000), walletTopUps: m(15000), directTotal: m(123000) },
    cash: { starting: m(100000), expected: m(190000), counted: null, difference: null, cashSales: m(0), topUps: m(0), debtPayments: m(0), cashIn: m(0), cashOut: m(0) },
    openedAtUtc: '2026-06-24T08:00:00Z', closedAtUtc: null
  };
}

describe('buildShiftReportData', () => {
  it('X: берёт снимок открытой смены как есть (counted/difference = null)', () => {
    const data = buildShiftReportData(openRevenue());
    expect(data.cash.counted).toBeNull();
    expect(data.cash.difference).toBeNull();
    expect(data.earned.total).toEqual(m(123000));
    expect(data.closedAtUtc).toBeNull();
  });

  it('Z: накладывает counted/difference/closedAt из результата закрытия', () => {
    const data = buildShiftReportData(openRevenue(), shiftDto({
      state: 'closed', countedCash: m(185000), difference: m(-5000), closedAtUtc: '2026-06-24T18:00:00Z'
    }));
    expect(data.cash.counted).toEqual(m(185000));
    expect(data.cash.difference).toEqual(m(-5000));
    expect(data.cash.starting).toEqual(m(100000)); // из снимка
    expect(data.closedAtUtc).toBe('2026-06-24T18:00:00Z');
  });
});

describe('buildShiftReportText', () => {
  it('X-текст содержит заголовок, выручку и сверку', () => {
    const text = buildShiftReportText(buildShiftReportData(openRevenue()), 'x', 'TJS', t);
    expect(text).toContain('X-отчёт');
    expect(text).toContain('Выручка смены');
    expect(text).toContain('Сверка кассы');
    expect(text).toContain('230 с.');
  });

  it('удержания за неявку — отдельная строка выручки в печатном отчёте', () => {
    const text = buildShiftReportText(buildShiftReportData(openRevenue()), 'x', 'TJS', t);
    expect(text).toContain('Неявки: 20 с.');
  });

  it('взносы турниров за вычетом возвратов и призов — отдельная строка выручки', () => {
    const revenue = openRevenue();
    revenue.earned.tournaments = m(3000);
    const text = buildShiftReportText(buildShiftReportData(revenue), 'x', 'TJS', t);
    expect(text).toContain('Турниры: 30 с.');
  });

  it('Z-текст помечен как Z и показывает расхождение', () => {
    const data = buildShiftReportData(openRevenue(), shiftDto({ state: 'closed', countedCash: m(185000), difference: m(-5000), closedAtUtc: '2026-06-24T18:00:00Z' }));
    const text = buildShiftReportText(data, 'z', 'TJS', t);
    expect(text).toContain('Z-отчёт');
    expect(text).toContain('−50 с.');
  });
});

it('бар и игра наличными стоят двумя строками, а в печати видно, кто открыл, закрыл и подписал', () => {
  const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
  const data = buildShiftReportData({
    openedByStaffUserId: 'a', closedByStaffUserId: 'b', signOffStaffUserId: 'b',
    openedByName: 'Фаррух', closedByName: 'Мадина', signOffName: 'Мадина', signOffReason: 'недостача',
    openedAtUtc: '2026-12-29T04:00:00Z', closedAtUtc: '2026-12-29T16:00:00Z',
    earned: { time: money(0), goods: money(0), noShow: money(0), tournaments: money(0), total: money(0) },
    inflow: { cash: money(0), nonCash: money(0), walletTopUps: money(0), directTotal: money(0) },
    cash: { starting: money(0), expected: money(16450), counted: money(0), difference: money(-16450), cashSales: money(16450), gameSales: money(13650), topUps: money(0), debtPayments: money(0), cashIn: money(0), cashOut: money(0) }
  } as never);
  const text = buildShiftReportText(data, 'z', 'TJS', t).replace(/\s/g, ' ');

  expect(text).toContain('Бар наличными: 28 с.');
  expect(text).toContain('Игра наличными: 136,5 с.');
  expect(text).toContain('Открыл смену: Фаррух');
  expect(text).toContain('Закрыл: Мадина');
  expect(text).toContain('Подписал расхождение: Мадина (подписал сам)');
  expect(text).toContain('Причина расхождения: недостача');
});
