import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEV_EXTEND_MINUTES, DEV_START_MINUTES, installDevHost } from './devHost';

const offers = readFileSync(resolve(import.meta.dir, '../../../AFK4.Platform.Api/Billing/PlayerOffers.cs'), 'utf8');

/** Список минут из `public static readonly IReadOnlyList<int> Name = [30, 60];`. */
const serverMinutes = (name: string): number[] => {
  const match = offers.match(new RegExp(`${name}\\s*=\\s*\\[([^\\]]*)\\]`));
  expect(match).not.toBeNull();
  return match![1].split(',').map((part) => Number(part.trim()));
};

describe('учебный сервер оболочки', () => {
  it('предлагает те же варианты старта и продления, что настоящий', () => {
    expect(DEV_START_MINUTES).toEqual(serverMinutes('StartDurations'));
    expect(DEV_EXTEND_MINUTES).toEqual(serverMinutes('ExtendDurations'));
  });
});

describe('учебная сессия', () => {
  it('начал и сразу встал: сыграна минута, а итог и чек сходятся с выбранным временем', async () => {
    const realFetch = window.fetch;
    window.history.replaceState(null, '', '/?scenario=approach');
    installDevHost();
    try {
      const get = async (path: string, init?: RequestInit) => (await window.fetch(path, init)).json() as Promise<Record<string, any>>;
      await get('/api/me/sessions/start', { method: 'POST', body: JSON.stringify({ tariffRuleVersionId: '00000000-0000-4000-8000-000000000101', durationMinutes: 180, playerPackageId: null }) });
      await new Promise((resolve) => setTimeout(resolve, 700));

      const sessionPath = '/api/me/sessions/00000000-0000-4000-8000-000000000010';
      const quote = await get(`${sessionPath}/end-quote`);
      // 3 часа по 10 с. за час, сыграна начатая минута.
      expect(quote.billedMinutes).toBe(1);
      expect(quote.refund.minorUnits).toBe(3_000 - 17);
      const ended = await get(`${sessionPath}/end`, { method: 'POST' });
      expect(ended.refunded.minorUnits).toBe(quote.refund.minorUnits);
      await new Promise((resolve) => setTimeout(resolve, 600));

      const receipt = await get('/api/me/visits/00000000-0000-4000-8000-000000000010/receipt');
      expect(receipt.timeChargeMinorUnits).toBe(17);
      expect(receipt.grandTotalMinorUnits).toBe(17 + receipt.posTotalMinorUnits);
      expect(new Date(receipt.endedAtUtc).getTime() - new Date(receipt.startedAtUtc).getTime()).toBeLessThan(60_000);
    } finally {
      window.fetch = realFetch;
      delete (window as { chrome?: unknown }).chrome;
      window.history.replaceState(null, '', '/');
    }
  });

  it('пакет и продление деньгами: часы вернулись в пакет, деньги на баланс, чужой заказ не в чеке', async () => {
    const realFetch = window.fetch;
    window.history.replaceState(null, '', '/?scenario=approach');
    installDevHost();
    try {
      const get = async (path: string, init?: RequestInit) => (await window.fetch(path, init)).json() as Promise<Record<string, any>>;
      await get('/api/me/shop/orders', { method: 'POST', body: JSON.stringify({ lines: [{ productId: '00000000-0000-4000-8000-000000000301', quantity: 1 }] }) });
      await new Promise((resolve) => setTimeout(resolve, 5));
      await get('/api/me/sessions/start', { method: 'POST', body: JSON.stringify({ tariffRuleVersionId: '00000000-0000-4000-8000-000000000101', durationMinutes: 60, playerPackageId: '00000000-0000-4000-8000-000000000201' }) });
      await new Promise((resolve) => setTimeout(resolve, 700));

      const sessionPath = '/api/me/sessions/00000000-0000-4000-8000-000000000010';
      await get(`${sessionPath}/extend`, { method: 'POST', body: JSON.stringify({ additionalMinutes: 30 }) });
      const quote = await get(`${sessionPath}/end-quote`);
      expect(quote.packageMinutesReturned).toBe(59);
      expect(quote.refund.minorUnits).toBe(500);
      const receipt = await get('/api/me/visits/00000000-0000-4000-8000-000000000010/receipt');
      expect(receipt.timeChargeMinorUnits).toBe(0);
      expect(receipt.posTotalMinorUnits).toBe(0);
    } finally {
      window.fetch = realFetch;
      delete (window as { chrome?: unknown }).chrome;
      window.history.replaceState(null, '', '/');
    }
  });
});
