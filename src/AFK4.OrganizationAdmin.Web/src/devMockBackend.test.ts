import { describe, expect, it } from 'bun:test';
import { createMockSession, devMockFetch } from './devMockBackend';

const playerId = 'pl-1';

describe('dev preview session', () => {
  // Демо показывает всё, что умеет Панель, — значит, и роль владельца: с ролью «оператор» при всех
  // правах подвал писал «Оператор», а экраны владельца всё равно открывались.
  it('contains the real role contract used by the system footer', () => {
    expect(createMockSession()).toMatchObject({
      displayName: 'Администратор смены',
      roleNames: ['organization_owner']
    });
  });

  // `?nobranch` в адресе превью: сотрудник без единого назначения. Сервер строит филиалы и права
  // из назначений ролей, поэтому пустыми приходят и те, и другие.
  it('models a staff member without any branch assignment', () => {
    const session = createMockSession({ withoutBranch: true });
    expect(session).toMatchObject({ branchIds: [], roleNames: [], permissions: [] });
    expect(session).not.toHaveProperty('activeBranchId');
  });
});

// Preview sign-in is HTTP now (authClient.ts → StaffAuthApi), mocked here instead of over the
// old WebView2 auth bridge — any credentials succeed against these fixtures.
describe('devMockFetch staff auth', () => {
  it('signs in by login with a mock session', async () => {
    const res = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in-by-login', {
      method: 'POST',
      body: JSON.stringify({ login: 'anyone', password: 'anything' })
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ displayName: 'Администратор смены', roleNames: ['organization_owner'] });
  });

  it('signs in to a chosen club with a mock session', async () => {
    const res = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in', {
      method: 'POST',
      body: JSON.stringify({ organizationId: 'org-1', userName: 'anyone', password: 'anything' })
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accessToken).toBeTruthy();
  });

  it('refreshes with a mock session', async () => {
    const res = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/refresh', {
      method: 'POST',
      body: JSON.stringify({ organizationId: 'org-1', refreshToken: 'preview-refresh-token' })
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.refreshToken).toBeTruthy();
  });
});

describe('devMockFetch player data', () => {
  it('returns a populated wallet summary with varied ledger entries', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/wallet-summary`);
    const body = await res.json();
    expect(body.walletBalance.minorUnits).toBeGreaterThan(0);
    expect(Array.isArray(body.recentEntries)).toBe(true);
    expect(body.recentEntries.length).toBeGreaterThanOrEqual(3);
    const types = new Set(body.recentEntries.map((e: { entryType: string }) => e.entryType));
    expect(types.size).toBeGreaterThanOrEqual(3); // несколько разных типов операций
  });

  it('returns player packages with bonus seconds', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/packages`);
    const body = await res.json();
    expect(body.length).toBeGreaterThanOrEqual(1);
    expect(body[0].bonusSeconds).toBeGreaterThan(0);
  });

  // приёмка 30.09.2026: учебный бэкенд отдавал всех на пустом запросе, сервер — [] (короткий запрос
  // не искал), и зелёное демо прятало пустой экран «Клиенты». Теперь превью отвечает как сервер.
  const base = 'https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/players';
  const names = async (query: string) =>
    ((await (await devMockFetch(`${base}${query}`)).json()) as Array<{ displayName: string }>).map((p) => p.displayName);

  it('lists clients by name without a query, and pages by offset', async () => {
    const first = await names('?limit=3');
    expect(first).toHaveLength(3);
    expect([...first].sort((a, b) => a.localeCompare(b, 'ru'))).toEqual(first);
    const rest = await names('?limit=3&offset=3');
    expect(rest.some((name) => first.includes(name))).toBe(false);
  });

  it('keeps inactive clients out unless asked, and filters by segment on the server', async () => {
    expect(await names('?limit=100')).not.toContain('Бахром Сафаров');
    expect(await names('?limit=100&includeInactive=true')).toContain('Бахром Сафаров');
    expect(await names('?segment=inactive')).toEqual(['Бахром Сафаров']);
    expect(await names('?segment=debt')).toEqual(['Мадина Саидова']);
  });

  it('counts every client in the summary, not the page', async () => {
    const summary = await (await devMockFetch(`${base}/summary`)).json();
    expect(summary).toMatchObject({ totalCount: 6, debtorCount: 1, inactiveCount: 1, debtTotalMinorUnits: 3500 });
    const searched = await (await devMockFetch(`${base}/summary?query=${encodeURIComponent('Мадина')}`)).json();
    expect(searched).toMatchObject({ totalCount: 1, debtorCount: 1 });
  });

  it('puts a top-up into the ledger and into the client row', async () => {
    const before = await (await devMockFetch(`${base}/summary`)).json();
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/wallet/top-ups`, {
      method: 'POST', body: JSON.stringify({ amount: { currencyCode: 'TJS', minorUnits: 5000 } })
    });
    const wallet = await res.json();
    const after = await (await devMockFetch(`${base}/summary`)).json();
    expect(after.walletTotalMinorUnits - before.walletTotalMinorUnits).toBe(5000);
    expect(wallet.walletBalance.minorUnits).toBeGreaterThanOrEqual(5000);
  });

  it('echoes a wallet summary when topping up', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/wallet/top-ups`, { method: 'POST' });
    const body = await res.json();
    expect(body.walletBalance).toBeDefined();
  });
});

describe('devMockFetch device lifecycle', () => {
  it('persists rename and removes the device from the authoritative inventory', async () => {
    const before = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/devices')).json();
    const deviceId = before[0].deviceId as string;
    await devMockFetch(`https://x/api/devices/${deviceId}/rename`, { method: 'POST', body: JSON.stringify({ displayName: 'VIP-02' }) });
    const renamed = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/devices')).json();
    expect(renamed.find((device: { deviceId: string }) => device.deviceId === deviceId).machineName).toBe('VIP-02');
    await devMockFetch(`https://x/api/devices/${deviceId}/remove`, { method: 'POST', body: JSON.stringify({ reason: 'retired' }) });
    const after = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/devices')).json();
    expect(after.some((device: { deviceId: string }) => device.deviceId === deviceId)).toBe(false);
  });
});

describe('devMockFetch receipt preview', () => {
  it('returns matching sale and receipt detail', async () => {
    const sale = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/pos/sales/ps-06')).json();
    expect(sale).toMatchObject({ posSaleId: 'ps-06', state: 'paid' });
    const receipt = await (await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-cf0d307d0f08/receipts/${sale.latestReceipt.receiptId}`)).json();
    expect(receipt.total).toEqual(sale.total);
  });
});

describe('devMockFetch approval preview', () => {
  it('moves an approved request from pending into audit history', async () => {
    const pending = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/money-actions')).json();
    expect(pending.requests.length).toBeGreaterThan(0);
    const request = pending.requests[0];
    const decision = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/money-actions/${request.moneyActionRequestId}/approve`, {
      method: 'POST', body: JSON.stringify({ decisionReason: null })
    });
    expect(decision.status).toBe(200);
    const after = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/money-actions')).json();
    expect(after.requests.some((item: { moneyActionRequestId: string }) => item.moneyActionRequestId === request.moneyActionRequestId)).toBe(false);
    const audit = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/audit?limit=50')).json();
    expect(audit.records.some((record: { action: string }) => record.action === 'billing.money_action.approved')).toBe(true);
  });
});

describe('devMockFetch /ledger keyset pagination', () => {
  it('returns first page with items and nextCursor', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?limit=10`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBe(10);
    expect(typeof body.nextCursor).toBe('string');
    expect(body.nextCursor).not.toBeNull();
  });

  it('second page by cursor does not overlap with first page', async () => {
    const res1 = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?limit=10`);
    const page1 = await res1.json();
    const cursor = page1.nextCursor as string;

    const res2 = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?limit=10&before=${cursor}`);
    const page2 = await res2.json();

    const ids1 = new Set(page1.items.map((e: { ledgerEntryId: string }) => e.ledgerEntryId));
    const ids2 = new Set(page2.items.map((e: { ledgerEntryId: string }) => e.ledgerEntryId));
    const intersection = [...ids2].filter((id) => ids1.has(id));
    expect(intersection.length).toBe(0);
  });

  it('last page has nextCursor null', async () => {
    // 48 записей, limit=50 — влезает в одну страницу
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?limit=50`);
    const body = await res.json();
    expect(body.items.length).toBeGreaterThanOrEqual(48);
    expect(body.nextCursor).toBeNull();
  });

  it('filter by entryType returns only matching records', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?entryType=top_up&limit=50`);
    const body = await res.json();
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item.entryType).toBe('top_up');
    }
  });

  it('filter by accountType returns only matching records', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/ledger?accountType=debt&limit=50`);
    const body = await res.json();
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item.accountType).toBe('debt');
    }
  });

  it('ledger route does not intercept /packages endpoint', async () => {
    const res = await devMockFetch(`https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/${playerId}/packages`);
    const body = await res.json();
    // packages возвращает массив, а не { items, nextCursor }
    expect(Array.isArray(body)).toBe(true);
  });
});

describe('devMockFetch session preview', () => {
  it('reflects a confirmed open-tab start in the next floor-map read', async () => {
    const start = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/sessions/start', {
      method: 'POST',
      body: JSON.stringify({
        seatId: 'a2',
        durationMode: 'open',
        idempotencyKey: 'preview-start-a2'
      })
    });

    expect(start.status).toBe(200);
    const after = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/floor-map')).json();
    const seat = after.seats.find((item: { seatId: string }) => item.seatId === 'a2');

    expect(seat).toMatchObject({
      state: 'Active',
      activeSessionId: expect.any(String),
      remainingSeconds: null,
      accruedCostMinorUnits: 0
    });
  });

  // Учебный бэкенд обязан вести себя как сервер там, где считаются деньги гостя (приёмка 30.09.2026:
  // расхождение учебного бэкенда с сервером спрятало P9): сумма по тарифу с минимумом и округлением,
  // отказ, если названная сумма не совпала, продление по тарифу своей сессии.
  it('charges a cash guest by the tariff rules, refuses a stale quoted price and quotes the extension', async () => {
    const base = 'https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
    const startBody = (extra: Record<string, unknown>) => JSON.stringify({
      seatId: 'b3', durationMode: 'fixed', durationMinutes: 60, billingMode: 'prepaid_cash',
      tariffVersionId: 'tv-night', idempotencyKey: 'preview-cash-b3', ...extra
    });

    // «Ночной»: 50 в минуту, минимум 60, шаг 15 — час стоит 3000.
    const stale = await devMockFetch(`${base}/branches/branch/sessions/start`, { method: 'POST', body: startBody({ expectedChargeMinorUnits: 2500 }) });
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe('price_changed');

    const noTariff = await devMockFetch(`${base}/branches/branch/sessions/start`, { method: 'POST', body: startBody({ tariffVersionId: null }) });
    expect(noTariff.status).toBe(400);

    const started = await devMockFetch(`${base}/branches/branch/sessions/start`, { method: 'POST', body: startBody({ expectedChargeMinorUnits: 3000 }) });
    expect(started.status).toBe(200);
    const sessionId = (await started.json()).session.sessionId as string;
    const floor = await (await devMockFetch(`${base}/branches/branch/floor-map`)).json();
    expect(floor.seats.find((seat: { seatId: string }) => seat.seatId === 'b3')).toMatchObject({
      tariffName: 'Ночной', sessionBillingMode: 'prepaid_cash'
    });

    // Продление не несёт минимума тарифа: 15 минут по 50 = 750.
    const quote = await (await devMockFetch(`${base}/sessions/${sessionId}/extend/quote?additionalMinutes=15`)).json();
    expect(quote.charge.minorUnits).toBe(750);
    const badExtend = await devMockFetch(`${base}/sessions/${sessionId}/extend`, {
      method: 'POST', body: JSON.stringify({ additionalMinutes: 15, expectedChargeMinorUnits: 700, idempotencyKey: 'x1' })
    });
    expect(badExtend.status).toBe(409);
    const goodExtend = await devMockFetch(`${base}/sessions/${sessionId}/extend`, {
      method: 'POST', body: JSON.stringify({ additionalMinutes: 15, expectedChargeMinorUnits: 750, idempotencyKey: 'x2' })
    });
    expect(goodExtend.status).toBe(200);

    await devMockFetch(`${base}/sessions/${sessionId}/end`, { method: 'POST', body: JSON.stringify({ idempotencyKey: 'x3' }) });
    const after = await (await devMockFetch(`${base}/branches/branch/floor-map`)).json();
    expect(after.seats.find((seat: { seatId: string }) => seat.seatId === 'b3').sessionBillingMode ?? null).toBeNull();
  });

  it('uses the same preview fixtures for layout and staff readiness', async () => {
    const [map, zones, staff] = await Promise.all([
      devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/floor-map').then((response) => response.json()),
      devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/layout/zones').then((response) => response.json()),
      devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/staff').then((response) => response.json())
    ]);

    const layoutSeatCount = zones.reduce((total: number, zone: { seats: unknown[] }) => total + zone.seats.length, 0);
    expect(layoutSeatCount).toBe(map.seats.length);
    expect(staff.length).toBeGreaterThan(0);
  });
});

// Демо-Панель стоит на этой заглушке: «+15 мин», перенос и завершение должны менять карту, иначе
// посетитель жмёт кнопку, получает «готово» и видит, что ничего не случилось.
describe('devMockFetch session lifecycle on the map', () => {
  const org = 'https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
  const post = (path: string, body: Record<string, unknown>) =>
    devMockFetch(`${org}${path}`, { method: 'POST', body: JSON.stringify(body) });
  const seatById = async (seatId: string) => {
    const map = await (await devMockFetch(`${org}/branches/branch/floor-map`)).json();
    return map.seats.find((item: { seatId: string }) => item.seatId === seatId);
  };

  it('adds the bought minutes to the remaining time', async () => {
    const before = (await seatById('a1')).remainingSeconds as number;
    expect((await post('/sessions/s1/extend', { additionalMinutes: 15, idempotencyKey: 'k-extend' })).status).toBe(200);
    expect((await seatById('a1')).remainingSeconds).toBe(before + 15 * 60);
  });

  // Свободные ПК заглушки заняты бронями соседних тестов — место под перенос освобождает конец сессии.
  it('frees the seat when the session ends', async () => {
    expect((await post('/sessions/s9/end', { reason: 'operator', idempotencyKey: 'k-end' })).status).toBe(200);
    expect(await seatById('c3')).toMatchObject({ state: 'Free', activeSessionId: null, isDeviceLocked: true });
    expect((await post('/sessions/s9/end', { reason: 'operator', idempotencyKey: 'k-end-again' })).status).toBe(409);
  });

  it('moves the session to a free seat and frees the old one', async () => {
    expect((await post('/sessions/s5/transfer', { targetSeatId: 'c3', idempotencyKey: 'k-transfer' })).status).toBe(200);
    expect(await seatById('c3')).toMatchObject({ state: 'Active', activeSessionId: 's5', playerDisplayName: 'Мадина С.' });
    expect(await seatById('b1')).toMatchObject({ state: 'Free', activeSessionId: null });
  });

  it('refuses to move a session onto a busy seat', async () => {
    const response = await post('/sessions/s5/transfer', { targetSeatId: 'a1', idempotencyKey: 'k-transfer-busy' });
    expect(response.status).toBe(409);
    expect(await seatById('c3')).toMatchObject({ state: 'Active', activeSessionId: 's5' });
  });
});

describe('devMockFetch reservation session start', () => {
  it('links one session, replays the same request, and rejects changed re-use', async () => {
    const before = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/reservations')).json();
    const reservation = before.reservations.find((item: { reservationId: string }) => item.reservationId === 'r5');
    expect(reservation).toMatchObject({ state: 'confirmed', version: 1, startedSessionId: null });

    const request = {
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      expectedVersion: 1,
      tariffRuleVersionId: 'preview-v1',
      idempotencyKey: 'reservation-r5-start',
      durationMode: 'fixed',
      durationMinutes: 60,
      billingMode: ''
    };
    const start = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/r5/start-session', {
      method: 'POST',
      body: JSON.stringify(request)
    });
    const started = await start.json();

    expect(start.status).toBe(200);
    expect(started.reservation).toMatchObject({
      reservationId: 'r5',
      state: 'seated',
      version: 2,
      startedSessionId: expect.any(String)
    });
    expect(started.session).toMatchObject({
      idempotencyKey: 'reservation-r5-start',
      session: { sessionId: started.reservation.startedSessionId, state: 'active' }
    });

    const replay = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/r5/start-session', {
      method: 'POST',
      body: JSON.stringify(request)
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(started);

    const independent = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/g2/start-session', {
      method: 'POST',
      body: JSON.stringify(request)
    });
    const independentlyStarted = await independent.json();
    expect(independent.status).toBe(200);
    expect(independentlyStarted.reservation).toMatchObject({
      reservationId: 'g2',
      state: 'seated',
      version: 2,
      startedSessionId: expect.any(String)
    });
    expect(independentlyStarted.reservation.startedSessionId).not.toBe(started.reservation.startedSessionId);

    const changedReuse = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/r5/start-session', {
      method: 'POST',
      body: JSON.stringify({ ...request, durationMinutes: 90 })
    });
    expect(changedReuse.status).toBe(409);
    expect(await changedReuse.json()).toMatchObject({ code: 'idempotency_conflict', currentVersion: 2 });

    const differentKey = await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/r5/start-session', {
      method: 'POST',
      body: JSON.stringify({ ...request, expectedVersion: 2, idempotencyKey: 'reservation-r5-start-again' })
    });
    expect(differentKey.status).toBe(409);
    expect(await differentKey.json()).toMatchObject({ code: 'reservation_already_started', currentVersion: 2 });

    const after = await (await devMockFetch('https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch/reservations')).json();
    expect(after.reservations.find((item: { reservationId: string }) => item.reservationId === 'r5'))
      .toEqual(started.reservation);
  });
});

describe('devMockFetch club life on the map', () => {
  const org = 'https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
  const seatsOf = async () => (await (await devMockFetch(`${org}/branches/branch/floor-map`)).json()).seats as Array<Record<string, unknown>>;
  const seatNamed = async (name: string) => (await seatsOf()).find((seat) => seat.seatName === name)!;
  const sendCommand = (deviceId: string, type: string) =>
    devMockFetch(`${org}/devices/${deviceId}/commands`, { method: 'POST', body: JSON.stringify({ type, payload: {} }) });

  // Пауза раньше отвечала «готово» без тела и ничего не меняла: место оставалось «в сессии».
  it('pauses a session and resumes it', async () => {
    const sessionId = (await seatNamed('PC-09')).activeSessionId as string;

    const paused = await devMockFetch(`${org}/sessions/${sessionId}/pause`, { method: 'POST', body: JSON.stringify({ idempotencyKey: 'k1' }) });
    expect(await paused.json()).toMatchObject({ session: { sessionId, state: 'paused' } });
    expect(await seatNamed('PC-09')).toMatchObject({ state: 'Paused', isDeviceLocked: true });

    await devMockFetch(`${org}/sessions/${sessionId}/resume`, { method: 'POST', body: JSON.stringify({ idempotencyKey: 'k2' }) });
    expect(await seatNamed('PC-09')).toMatchObject({ state: 'Active', isDeviceLocked: false });
  });

  // Как на сервере: пауза и снятие с паузы бывают только из своего состояния.
  it('refuses to pause a paused session and to resume a running one', async () => {
    const sessionId = (await seatNamed('PC-09')).activeSessionId as string;
    const resumeRunning = await devMockFetch(`${org}/sessions/${sessionId}/resume`, { method: 'POST', body: '{}' });
    expect(resumeRunning.status).toBe(409);
    expect(await resumeRunning.json()).toMatchObject({ code: 'session_not_resumable' });

    await devMockFetch(`${org}/sessions/${sessionId}/pause`, { method: 'POST', body: '{}' });
    const pauseAgain = await devMockFetch(`${org}/sessions/${sessionId}/pause`, { method: 'POST', body: '{}' });
    expect(await pauseAgain.json()).toMatchObject({ code: 'session_not_pausable' });
    await devMockFetch(`${org}/sessions/${sessionId}/resume`, { method: 'POST', body: '{}' });
  });

  // Чужую игру не перезагружают и не уводят в обслуживание.
  it('refuses reboot, shutdown and maintenance on a PC with a session', async () => {
    const busy = await seatNamed('PC-09');
    for (const type of ['reboot', 'shutdown', 'maintenance-on']) {
      const refused = await sendCommand(busy.deviceId as string, type);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'device_has_active_session' });
    }
    expect(await seatNamed('PC-09')).toMatchObject({ state: 'Active' });
  });

  // Команда ПК отвечает описанием команды, а её исход читается по статусу; место на карте меняется.
  it('runs PC commands: wake brings an offline PC back, maintenance-off returns it to the hall', async () => {
    const offline = await seatNamed('PC-08');
    const woke = await (await sendCommand(offline.deviceId as string, 'wake')).json();
    expect(woke).toMatchObject({ type: 'wake', commandId: expect.any(String) });
    const status = await (await devMockFetch(`${org}/devices/${offline.deviceId}/commands/${woke.commandId}/status`)).json();
    expect(status).toMatchObject({ status: 'completed', outcome: 'succeeded' });
    expect(await seatNamed('PC-08')).toMatchObject({ state: 'Free', isDeviceOnline: true });

    const service = await seatNamed('VIP-02');
    await sendCommand(service.deviceId as string, 'maintenance-off');
    expect(await seatNamed('VIP-02')).toMatchObject({ state: 'Free', isDeviceOnline: true });
    await sendCommand(service.deviceId as string, 'maintenance-on');
    expect(await seatNamed('VIP-02')).toMatchObject({ state: 'Maintenance' });
  });

  // Вкладка «Устройства» показывала клуб из одного ПК; ПК без киоска виден на карте как не игровое место.
  it('lists every PC of the floor map as a device and shows one without a kiosk', async () => {
    const devices = await (await devMockFetch(`${org}/branches/branch/devices`)).json();
    const seats = await seatsOf();
    expect(devices.length).toBeGreaterThanOrEqual(seats.filter((seat) => seat.deviceId).length);
    expect(devices.length).toBeGreaterThan(10);
    for (const device of devices as Array<{ deviceId: string }>) expect(device.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seats.filter((seat) => seat.isKioskAbsent === true).map((seat) => seat.seatName)).toEqual(['PC-06']);
  });

  it('knows the club: profile, settings and events are not empty lists', async () => {
    const profile = await (await devMockFetch(`${org}/branches/branch/profile`)).json();
    expect(profile).toMatchObject({ name: 'AFK4 Dushanbe', city: 'Душанбе' });
    expect(profile.workingHours).toHaveLength(7);
    const changed = await (await devMockFetch(`${org}/branches/branch/profile`, { method: 'PATCH', body: JSON.stringify({ phone: '+992 90 111 22 33' }) })).json();
    expect(changed).toMatchObject({ name: 'AFK4 Dushanbe', phone: '+992 90 111 22 33' });

    const settings = await (await devMockFetch(`${org}/branches/branch/settings`)).json();
    expect(settings.shiftDiscrepancyToleranceMinorUnits).toBeGreaterThan(0);

    const events = await (await devMockFetch(`${org}/branches/branch/tournaments`)).json();
    expect(events.map((event: { state: string }) => event.state).sort()).toEqual(['draft', 'published']);
    const draft = events.find((event: { state: string }) => event.state === 'draft');
    const published = await (await devMockFetch(`${org}/tournaments/${draft.tournamentId}/publish`, { method: 'POST' })).json();
    expect(published.state).toBe('published');
  });
});

// Демо открывают, чтобы проверить учёт денег: одна и та же выручка и касса на всех экранах, продажа и
// посадка их меняют, у каждого клиента свои баланс, долг и история.
describe('devMockFetch demo money', () => {
  const org = 'https://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
  const read = async (path: string) => (await devMockFetch(`${org}${path}`)).json();
  const post = async (path: string, body: unknown) =>
    (await devMockFetch(`${org}${path}`, { method: 'POST', body: JSON.stringify(body) }));
  const day = (daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 24 * 3600 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  async function screens() {
    const revenue = await read('/branches/b/shifts/revenue/current');
    const shift = await read('/branches/b/shifts/current');
    const dashboard = await read('/branches/b/dashboard/summary');
    const today = await read(`/branches/b/reports/workspace/summary?fromDate=${day(0)}&toDate=${day(0)}`);
    const week = await read(`/branches/b/reports/workspace/summary?fromDate=${day(6)}&toDate=${day(0)}`);
    const cash = await read(`/branches/b/reports/workspace/shifts-cash?fromDate=${day(0)}&toDate=${day(0)}`);
    const sales = await read('/branches/b/reports/sales');
    return { revenue, shift, dashboard, today, week, cash, sales };
  }

  function expectSameMoney(s: Awaited<ReturnType<typeof screens>>) {
    const earned = s.revenue.earned.total.minorUnits;
    const inDrawer = s.revenue.cash.expected.minorUnits;
    expect(s.dashboard.revenue.totalRevenue.minorUnits).toBe(earned);
    expect(s.today.figures.netRevenue.minorUnits).toBe(earned);
    expect(s.week.trend.at(-1).netRevenue.minorUnits).toBe(earned);
    expect(s.shift.expectedCash.minorUnits).toBe(inDrawer);
    expect(s.dashboard.shift.expectedCash.minorUnits).toBe(inDrawer);
    expect(s.today.activeShift.expectedCash.minorUnits).toBe(inDrawer);
    const row = s.cash.shifts.find((item: { shiftId: string }) => item.shiftId === 'sh1');
    expect(row.expectedCash.minorUnits).toBe(inDrawer);
    expect(row.startingCash.minorUnits + row.cashMovementsTotal.minorUnits + row.posCashPaymentsTotal.minorUnits + row.billingCashImpactTotal.minorUnits).toBe(inDrawer);
    expect(s.sales.grossSalesTotal.minorUnits).toBe(s.revenue.earned.goods.minorUnits);
  }

  it('shows one revenue and one drawer everywhere, and a sale and a seating move them', async () => {
    const before = await screens();
    expectSameMoney(before);
    const colaBefore = (await read('/branches/b/pos/catalog'))[0].stockOnHand;

    const sale = await (await post('/branches/b/pos/sales', { lines: [{ productId: 'prod-cola', quantity: 1 }] })).json();
    await post(`/pos/sales/${sale.posSaleId}/settlements`, { payments: [{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 1200 } }] });
    const seated = await post('/branches/b/sessions/start', { seatId: 'c1', durationMode: 'fixed', durationMinutes: 60, billingMode: 'prepaid_cash', tariffVersionId: 'tv-hourly' });
    expect(seated.status).toBe(200);

    const after = await screens();
    expectSameMoney(after);
    expect(after.revenue.cash.expected.minorUnits - before.revenue.cash.expected.minorUnits).toBe(1200 + 4800);
    expect(after.revenue.earned.total.minorUnits - before.revenue.earned.total.minorUnits).toBe(1200 + 4800);
    expect(after.sales.rows.length).toBe(before.sales.rows.length + 1);
    expect((await read('/branches/b/pos/catalog'))[0].stockOnHand).toBe(colaBefore - 1);
  });

  it('gives every client their own balance, debt and history', async () => {
    const rows = await read('/branches/b/players?limit=100&includeInactive=true');
    for (const row of rows) {
      const wallet = await read(`/players/${row.playerAccountId}/wallet-summary`);
      expect(wallet.playerAccountId).toBe(row.playerAccountId);
      expect(wallet.walletBalance.minorUnits).toBe(row.walletBalanceMinorUnits);
      expect(wallet.debtBalance.minorUnits).toBe(row.debtBalanceMinorUnits);
      const page = await read(`/players/${row.playerAccountId}/ledger?limit=100`);
      expect(page.items.every((entry: { playerAccountId: string }) => entry.playerAccountId === row.playerAccountId)).toBe(true);
    }
  });

  it('dates past shifts relative to today, the same in the till and in reports', async () => {
    const history = await read('/branches/b/shifts/revenue');
    const report = await read(`/branches/b/reports/workspace/shifts-cash?fromDate=${day(6)}&toDate=${day(0)}`);
    for (const [index, past] of history.shifts.entries()) {
      expect(past.openedAtUtc.slice(0, 10)).toBe(day(index + 1));
      const row = report.shifts.find((item: { shiftId: string }) => item.shiftId === past.shiftId);
      expect(row.openedAtUtc).toBe(past.openedAtUtc);
      expect(row.expectedCash).toEqual(past.cash.expected);
    }
  });

  const settle = async (lines: unknown[], payments: Array<[string, number]>, playerAccountId: string | null = null) => {
    const sale = await (await post('/branches/b/pos/sales', { lines, playerAccountId })).json();
    await post(`/pos/sales/${sale.posSaleId}/settlements`, {
      payments: payments.map(([paymentMethod, minorUnits]) => ({ paymentMethod, amount: { currencyCode: 'TJS', minorUnits } }))
    });
    return sale.posSaleId as string;
  };
  const balance = async (playerAccountId: string) => {
    const wallet = await read(`/players/${playerAccountId}/wallet-summary`);
    return { wallet: wallet.walletBalance.minorUnits as number, debt: wallet.debtBalance.minorUnits as number };
  };
  const cola = [{ productId: 'prod-cola', quantity: 1 }];

  it('takes a sale paid from the balance off that client, and gives it back on refund', async () => {
    const before = await balance('pl-2');
    const saleId = await settle(cola, [['wallet', 1200]], 'pl-2');
    expect((await balance('pl-2')).wallet).toBe(before.wallet - 1200);
    await post(`/pos/sales/${saleId}/refunds`, { reason: 'ошибка' });
    expect((await balance('pl-2')).wallet).toBe(before.wallet);
  });

  it('charges a client seated from the balance or on debt, and counts it as revenue', async () => {
    const before = { ...(await screens()), wallet: await balance('pl-5'), debt: await balance('pl-4') };
    const free = (await read('/branches/b/floor-map')).seats.filter((seat: { state: string }) => seat.state === 'Free');
    const short = await post('/branches/b/sessions/start', { seatId: free[0].seatId, durationMode: 'fixed', durationMinutes: 600, billingMode: 'prepaid_wallet', tariffVersionId: 'tv-hourly', playerAccountId: 'pl-4' });
    expect(short.status).toBe(409);
    expect((await short.json()).code).toBe('insufficient_funds');
    const fromBalance = await post('/branches/b/sessions/start', { seatId: free[0].seatId, durationMode: 'fixed', durationMinutes: 60, billingMode: 'prepaid_wallet', tariffVersionId: 'tv-hourly', playerAccountId: 'pl-5' });
    expect(fromBalance.status).toBe(200);
    const onDebt = await post('/branches/b/sessions/start', { seatId: free[1].seatId, durationMode: 'fixed', durationMinutes: 60, billingMode: 'postpaid_debt', tariffVersionId: 'tv-hourly', playerAccountId: 'pl-4' });
    expect(onDebt.status).toBe(200);
    const after = await screens();
    expect((await balance('pl-5')).wallet).toBe(before.wallet.wallet - 4800);
    expect((await balance('pl-4')).debt).toBe(before.debt.debt + 4800);
    expect(after.revenue.earned.time.minorUnits - before.revenue.earned.time.minorUnits).toBe(9600);
    expect(after.revenue.cash.expected).toEqual(before.revenue.cash.expected);
  });

  it('takes a package bought from the balance off the client', async () => {
    const before = await balance('pl-5');
    const bought = await post('/players/pl-5/packages/purchases', { packageDefinitionId: '8b0e5d7a-1111-4c3e-9d2a-000000000002' });
    expect(bought.status).toBe(200);
    expect((await balance('pl-5')).wallet).toBe(before.wallet - 12000);
  });

  it('splits revenue into sources that add up to the total', async () => {
    const report = await read(`/branches/b/reports/workspace/revenue?fromDate=${day(0)}&toDate=${day(0)}`);
    expect(report.gameplayRevenue.minorUnits + report.posNetSales.minorUnits).toBe(report.netRevenue.minorUnits);
  });

  it('keeps a card sale out of the cash column of the shift report', async () => {
    const row = async () => (await screens()).cash.shifts.find((item: { shiftId: string }) => item.shiftId === 'sh1');
    const before = await row();
    await settle(cola, [['card_manual', 1200]]);
    const after = await row();
    expect(after.posCashPaymentsTotal).toEqual(before.posCashPaymentsTotal);
    expect(after.expectedCash).toEqual(before.expectedCash);
  });

  it('records how a settled session was paid, so its refund returns the money', async () => {
    const before = await screens();
    await post('/sessions/from-history/checkout', { payments: [{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 5500 } }] });
    const receipt = (await read('/branches/b/reports/sales')).rows[0];
    const detail = await read(`/pos/sales/${receipt.posSaleId}`);
    expect(detail.payments).toEqual([{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 500 } }]);
    await post(`/pos/sales/${receipt.posSaleId}/refunds`, { reason: 'ошибка' });
    const after = await screens();
    expect(after.revenue.cash.expected.minorUnits - before.revenue.cash.expected.minorUnits).toBe(5000);
    expectSameMoney(after);
  });
});
