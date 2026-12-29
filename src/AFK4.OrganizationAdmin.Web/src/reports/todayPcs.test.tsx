import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { loadToday } from './TodayReport';

let fetchSpy: ReturnType<typeof spyOn> | null = null;
afterEach(() => fetchSpy?.mockRestore());

const device = (seatId: string | null, over: Record<string, unknown> = {}) => ({ seatId, role: 'gaming_pc', enrollmentState: 'approved', ...over });

describe('шаг «Подключите ПК»', () => {
  it('counts seated PCs and only the ones that really wait for a seat', async () => {
    const devices = [device('s1'), device(null), device(null, { enrollmentState: 'rejected' }), device(null, { role: 'manager_workstation' })];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path.includes('/dashboard/')) return new Response('{}', { status: 404 });
      const body = path.endsWith('/devices') ? devices : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch);

    const data = await loadToday({
      config: { platformBaseUrl: 'http://api.test', currencyCode: 'TJS' },
      session: { organizationId: 'org', accessToken: 't', staffUserId: 'me', permissions: [] },
      branchId: 'b1'
    } as never, new AbortController().signal);

    expect(data.facts.connectedPcs).toBe(1);
    expect(data.facts.waitingPcs).toBe(1);
  });
});
