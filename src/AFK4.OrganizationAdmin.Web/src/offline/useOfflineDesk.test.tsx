import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ReactNode } from 'react';
import type { TariffOptionDto } from '@afk4/contracts';
import { HostBridgeRequestError } from '@afk4/host-bridge';
import { I18nProvider } from '@afk4/i18n';
import type { OperatorBackendContext } from '../operatorTypes';
import type { SeatSummary } from '../operatorData';
import type { OfflineDeskClient } from './offlineDeskClient';
import { writeOfflineDeskCache } from './offlineCache';
import type { OfflineJournalRecord } from './offlineSessions';
import { OfflineSeatRefusedError } from './offlineFailure';
import { PlatformApiError } from '../platformApi';
import { OfflineDeskProvider, registerDeskKey, useOfflineDesk, withOfflineSessions, type OfflineDesk } from './useOfflineDesk';
import { OfflineSeatActions } from './OfflineSeatActions';
import { OfflineCashScreen } from './OfflineCashScreen';
import { ToastProvider } from '@afk4/ui/react';

const tariff = {
  tariffRuleVersionId: 'tariff-v1', name: 'Дневной', currencyCode: 'TJS', pricePerHourMinorUnits: 12000,
  minimumBillableMinutes: 60, roundingIncrementMinutes: 15, appliesOnDaysMask: 0, appliesFromMinuteOfDay: null, appliesToMinuteOfDay: null
} as unknown as TariffOptionDto;

const seat = { id: 'seat-1', name: 'PC-01', deviceId: 'pc-1', deviceNetworkAddress: '192.168.1.21', activeSessionId: null } as unknown as SeatSummary;

const backend = {
  branchId: 'branch-a',
  config: { platformBaseUrl: 'https://platform.test/', currencyCode: 'TJS', organizationId: 'org-1', branchId: 'branch-a' },
  session: { staffUserId: 'staff-1', organizationId: 'org-1', accessToken: 'token', permissions: ['organization.sessions.start'] }
} as unknown as OperatorBackendContext;

function fakeClient(overrides: Partial<OfflineDeskClient> = {}) {
  const journal: OfflineJournalRecord[] = [];
  const client = {
    available: () => true,
    key: mock(async () => ({ keyId: 'desk-1', publicKeyPem: 'pem' })),
    rotateKey: mock(async () => ({ keyId: 'desk-2', publicKeyPem: 'pem-2' })),
    sendLease: mock(async () => ({ accepted: true, reason: null, isLocked: false, activeSessionId: null, leaseExpiresAtUtc: null })),
    append: mock(async (record: OfflineJournalRecord) => { journal.push(record); return { appended: true }; }),
    read: mock(async () => [...journal]),
    // Как хост: подтверждённые сервером записи уходят из журнала на диске.
    acknowledge: mock(async (ids: string[]) => {
      const keep = journal.filter((record) => !ids.includes(record.id));
      journal.splice(0, journal.length, ...keep);
      return { remaining: journal.length };
    }),
    ...overrides
  } as unknown as OfflineDeskClient;
  return { client, journal };
}

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider><ToastProvider>{children}</ToastProvider></I18nProvider>;

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('касса без связи', () => {
  it('сначала открывает ПК, потом пишет деньги в журнал — и место на карте занято', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(() => result.current.seatGuest(seat, tariff, 60));

    expect(client.sendLease).toHaveBeenCalledTimes(1);
    expect(journal[0]).toMatchObject({ kind: 'session_started', seatId: 'seat-1', chargeMinorUnits: 12000, shiftId: 'shift-1', sequence: 1 });
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')).toBeDefined());
    const [overlaid] = withOfflineSessions([seat], result.current.sessionsBySeat, 'Гость', 'В сессии');
    expect(overlaid.tone).toBe('active');
    expect(overlaid.isOfflineSession).toBe(true);
    expect(overlaid.stateLabel).toBe('В сессии');
  });

  // ПК открыт, а запись о деньгах не легла: открытый ПК без записи — бесплатная игра. Запираем обратно.
  it('если запись не легла, запирает ПК обратно', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client } = fakeClient({ append: mock(async () => { throw new Error('disk'); }) });
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await expect(result.current.seatGuest(seat, tariff, 60)).rejects.toThrow('disk');

    const leases = (client.sendLease as ReturnType<typeof mock>).mock.calls.map((call) => (call[1] as { state: string }).state);
    expect(leases).toEqual(['Active', 'Ended']);
  });

  it('без открытой смены деньги не берёт', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: null, cachedAtMs: Date.now() });
    const { client } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });

    await waitFor(() => expect(result.current.unavailableReason).toBe('no-shift'));
  });

  it('карточка места: цена названа, кнопка сажает', async () => {
    const seatGuest = mock(async () => undefined);
    const desk = {
      ready: true, unavailableReason: null, isOffline: true, sessionsBySeat: new Map(), pendingCount: 0, tariffsNow: [tariff],
      seatGuest, extend: mock(async () => undefined), end: mock(async () => undefined),
      priceFor: () => 12000, extensionPriceFor: () => 3000
    } as unknown as OfflineDesk;
    render(<I18nProvider><OfflineDeskProvider value={desk}><OfflineSeatActions seat={seat} /></OfflineDeskProvider></I18nProvider>);

    fireEvent.click(screen.getByRole('button', { name: /Взял наличными/ }));

    await waitFor(() => expect(seatGuest).toHaveBeenCalledWith(seat, tariff, 60));
  });

  // Приёмка 10.12.2026: кассир видел «Не вышло: This PC is online; the platform decides.» — английскую строку
  // агента. Отказ ПК теперь приходит кодом, и Панель говорит причину и что делать.
  it('отказ ПК называет причину на языке кассира', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client } = fakeClient({
      sendLease: mock(async () => ({
        accepted: false, reason: 'This PC is online; the platform decides.', isLocked: true,
        activeSessionId: null, leaseExpiresAtUtc: null, reasonCode: 'pc_online'
      }))
    });
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    render(<I18nProvider><OfflineDeskProvider value={result.current}><OfflineSeatActions seat={seat} /></OfflineDeskProvider></I18nProvider>);

    fireEvent.click(screen.getByRole('button', { name: /Взял наличными/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('ПК ещё на связи с сервером');
    expect(alert).not.toHaveTextContent('platform decides');
  });

  it('продажа и пересменка: деньги после закрытия смены ложатся в новую', async () => {
    writeOfflineDeskCache('branch-a', {
      tariffs: [tariff], shiftId: 'shift-1', shiftOpenedByStaffUserId: 'staff-1', currencyCode: 'TJS', cachedAtMs: Date.now(),
      products: [{ productId: 'cola', name: 'Cola', priceMinorUnits: 1200, currencyCode: 'TJS' }]
    });
    const { client, journal } = fakeClient();
    const cash = { sell: true, openShift: true, closeShift: false, closeOwnShift: true };
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, cash, client }), { wrapper });
    await waitFor(() => expect(result.current.canCloseShift).toBe(true));

    await act(() => result.current.sell([{ productId: 'cola', name: 'Cola', quantity: 2, unitPriceMinorUnits: 1200 }]));
    await act(() => result.current.closeShift(2400, 'handover'));
    await waitFor(() => expect(result.current.shiftId).toBeNull());
    await act(() => result.current.openShift(1000, ''));
    await waitFor(() => expect(result.current.shiftId).not.toBeNull());
    await act(() => result.current.sell([{ productId: 'cola', name: 'Cola', quantity: 1, unitPriceMinorUnits: 1200 }]));

    expect(journal.map((row) => row.kind)).toEqual(['sale', 'shift_closed', 'shift_opened', 'sale']);
    expect(journal[0]).toMatchObject({ shiftId: 'shift-1', chargeMinorUnits: 2400, currencyCode: 'TJS' });
    expect(journal[1]).toMatchObject({ shiftId: 'shift-1', cashMinorUnits: 2400, note: 'handover' });
    expect(journal[3].shiftId).toBe(journal[2].shiftId);
  });

  // Оператор сдаёт только свою смену — та же граница, что проверит сервер у журнала.
  it('чужую смену оператор без связи не закрывает', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', shiftOpenedByStaffUserId: 'someone-else', cachedAtMs: Date.now() });
    const { client } = fakeClient();
    const cash = { sell: true, openShift: true, closeShift: false, closeOwnShift: true };
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, cash, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.canCloseShift).toBe(false);
  });

  it('экран кассы: товар в чек, «взял наличными» продаёт по цене из кэша', async () => {
    const sell = mock(async () => undefined);
    const desk = {
      isOffline: true, unavailableReason: null, pendingCount: 0, cachedAtMs: Date.now(), shiftId: 'shift-1', currencyCode: 'TJS',
      products: [{ productId: 'cola', name: 'Cola', priceMinorUnits: 1200, currencyCode: 'TJS' }],
      canSell: true, canCloseShift: true, canOpenShift: true, sell, closeShift: mock(async () => undefined), openShift: mock(async () => undefined)
    } as unknown as OfflineDesk;
    render(<I18nProvider><ToastProvider><OfflineDeskProvider value={desk}><OfflineCashScreen /></OfflineDeskProvider></ToastProvider></I18nProvider>);

    fireEvent.click(screen.getByRole('button', { name: /Cola/ }));
    fireEvent.click(screen.getByRole('button', { name: /Больше: Cola/ }));
    fireEvent.click(screen.getByRole('button', { name: /Взял наличными/ }));

    await waitFor(() => expect(sell).toHaveBeenCalledWith([{ productId: 'cola', name: 'Cola', quantity: 2, unitPriceMinorUnits: 1200 }]));
  });

  it('экран кассы: без кэша смену не открыть, и сказано почему', () => {
    const desk = {
      isOffline: true, unavailableReason: 'no-cache', pendingCount: 0, cachedAtMs: null, shiftId: null, currencyCode: 'TJS', products: [],
      canSell: false, canCloseShift: false, canOpenShift: false, sell: mock(async () => undefined), closeShift: mock(async () => undefined), openShift: mock(async () => undefined)
    } as unknown as OfflineDesk;
    render(<I18nProvider><ToastProvider><OfflineDeskProvider value={desk}><OfflineCashScreen /></OfflineDeskProvider></ToastProvider></I18nProvider>);

    expect(screen.getByText(/Валюта смены не сохранилась/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открыть смену' })).toBeNull();
  });

  // Закрытие — в два нажатия: смену не сдают случайным кликом.
  it('экран кассы: смена закрывается только после подтверждения', async () => {
    const closeShift = mock(async () => undefined);
    const desk = {
      isOffline: true, unavailableReason: null, pendingCount: 0, cachedAtMs: Date.now(), shiftId: 'shift-1', currencyCode: 'TJS', products: [],
      canSell: true, canCloseShift: true, canOpenShift: true, sell: mock(async () => undefined), closeShift, openShift: mock(async () => undefined)
    } as unknown as OfflineDesk;
    render(<I18nProvider><ToastProvider><OfflineDeskProvider value={desk}><OfflineCashScreen /></OfflineDeskProvider></ToastProvider></I18nProvider>);

    fireEvent.change(screen.getByLabelText('Наличные в ящике'), { target: { value: '150,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    expect(closeShift).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Точно закрыть/ }));

    await waitFor(() => expect(closeShift).toHaveBeenCalledWith(15050, ''));
  });

  // Приёмка 10.12.2026: касса вернулась на онлайн-экран раньше, чем дослался журнал, и показывала деньги
  // старой смены. После досылки syncedCount растёт, и касса перечитывает смену.
  it('связь вернулась: журнал уходит на сервер, подтверждённое убирается, экраны узнают о досылке', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client } = fakeClient();
    const originalFetch = globalThis.fetch;
    const uploaded: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        uploaded.push(...body.records.map((record) => record.id));
        return new Response(JSON.stringify({ results: body.records.map((record) => ({ id: record.id, status: 'applied', code: null })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const { result, rerender } = renderHook(({ isOffline }) => useOfflineDesk({ backend, isOffline, canSeat: true, client }),
        { wrapper, initialProps: { isOffline: true } });
      await waitFor(() => expect(result.current.ready).toBe(true));
      await act(() => result.current.seatGuest(seat, tariff, 60));
      expect(result.current.syncedCount).toBe(0);

      rerender({ isOffline: false });

      await waitFor(() => expect(result.current.syncedCount).toBe(1));
      expect(uploaded).toHaveLength(1);
      expect(client.acknowledge).toHaveBeenCalledWith(uploaded);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Касса вернулась на онлайн-экран раньше досылки и успела спросить список отклонённых пустым. Всё отклонено,
  // а список не перечитали бы: тост звал бы в «Смену», где пусто.
  it('все записи отклонены: экраны всё равно перечитывают, а отказ по смене не выдаёт себя за деньги', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client } = fakeClient();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        return new Response(JSON.stringify({ results: body.records.map((record) => ({ id: record.id, status: 'rejected', code: 'offline_shift_closed' })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const { result, rerender } = renderHook(({ isOffline }) => useOfflineDesk({ backend, isOffline, canSeat: true, client,
        cash: { sell: true, openShift: true, closeShift: true, closeOwnShift: true } }), { wrapper, initialProps: { isOffline: true } });
      await waitFor(() => expect(result.current.ready).toBe(true));
      await act(() => result.current.closeShift(0, ''));

      rerender({ isOffline: false });

      await waitFor(() => expect(result.current.syncedCount).toBe(1));
      expect(screen.getByText(/смену без связи/i)).toBeInTheDocument();
      expect(screen.queryByText(/операций без связи/)).not.toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Находка аудита 11: продление шло по сети к ПК, а запись в журнал после. Не легла запись, и ПК остаётся
  // продлённым бесплатно, а повтор падает по stale_lease. Теперь намерение пишется до команды, а отказ ПК
  // откатывает запись: гость не платит за время, которого не получил.
  it('продление: запись ложится до команды ПК, а отказ ПК убирает её из журнала', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.seatGuest(seat, tariff, 60));
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')).toBeDefined());
    const session = result.current.sessionsBySeat.get('seat-1')!;

    let journalAtSend: string[] = [];
    (client.sendLease as ReturnType<typeof mock>).mockImplementationOnce(async () => {
      journalAtSend = journal.map((row) => row.kind);
      return { accepted: false, reason: 'no', isLocked: false, activeSessionId: null, leaseExpiresAtUtc: null, reasonCode: 'pc_online' };
    });
    await act(async () => { await expect(result.current.extend(session, 30)).rejects.toBeInstanceOf(OfflineSeatRefusedError); });

    expect(journalAtSend).toEqual(['session_started', 'session_extended']);
    expect(journal.map((row) => row.kind)).toEqual(['session_started']);
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')?.paidMinorUnits).toBe(12000));
  });

  it('продление: принятое ПК остаётся в журнале с номером аренды', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.seatGuest(seat, tariff, 60));
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')).toBeDefined());

    await act(() => result.current.extend(result.current.sessionsBySeat.get('seat-1')!, 30));

    expect(journal.map((row) => row.kind)).toEqual(['session_started', 'session_extended']);
    expect(journal[1]).toMatchObject({ sequence: 2, minutes: 30, chargeMinorUnits: 6000 });
  });

  // Находка аудита 12: хост не дождался ответа ПК, а агент мог уже открыть или продлить машину. Запись не
  // трогаем (деньги за возможное время остаются), а при посадке гостя запираем ПК обратно.
  it('продление: ответа ПК не дождались — запись остаётся, кассир видит предупреждение', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.seatGuest(seat, tariff, 60));
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')).toBeDefined());
    (client.sendLease as ReturnType<typeof mock>).mockImplementationOnce(async () => {
      throw new HostBridgeRequestError('timeout', 'offline_pc_timeout', null);
    });

    await act(async () => { await expect(result.current.extend(result.current.sessionsBySeat.get('seat-1')!, 30)).rejects.toBeInstanceOf(HostBridgeRequestError); });

    expect(journal.map((row) => row.kind)).toEqual(['session_started', 'session_extended']);
  });

  it('посадка: ответа ПК не дождались — ПК запирается обратно, записи нет', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    (client.sendLease as ReturnType<typeof mock>).mockImplementationOnce(async () => {
      throw new HostBridgeRequestError('timeout', 'offline_pc_timeout', null);
    });
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => { await expect(result.current.seatGuest(seat, tariff, 60)).rejects.toBeInstanceOf(HostBridgeRequestError); });

    const states = (client.sendLease as ReturnType<typeof mock>).mock.calls.map((call) => (call[1] as { state: string }).state);
    expect(states).toEqual(['Active', 'Ended']);
    expect(journal).toHaveLength(0);
  });

  it('посадка: ПК недоступен по сети — запирать нечего, записи нет', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    (client.sendLease as ReturnType<typeof mock>).mockImplementationOnce(async () => {
      throw new HostBridgeRequestError('down', 'offline_pc_unreachable', null);
    });
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => { await expect(result.current.seatGuest(seat, tariff, 60)).rejects.toBeInstanceOf(HostBridgeRequestError); });

    expect(client.sendLease).toHaveBeenCalledTimes(1);
    expect(journal).toHaveLength(0);
  });

  // Находка аудита 16: цена и шаг округления тарифа пишутся в запись посадки.
  it('запись посадки несёт цену часа и шаг округления: продление не зависит от кэша тарифов', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(() => result.current.seatGuest(seat, tariff, 60));

    expect(journal[0]).toMatchObject({ pricePerHourMinorUnits: 12000, roundingIncrementMinutes: 15, branchId: 'branch-a' });
  });

  it('продление сессии с неизвестной ценой не считается по нулю', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    journal.push({
      id: 'old', kind: 'session_started', sessionId: 'sess-old', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', seatId: 'seat-1',
      deviceId: 'pc-1', deviceAddress: '192.168.1.21', tariffRuleVersionId: 'gone', chargeMinorUnits: 12000, currencyCode: 'TJS', sequence: 1,
      leaseExpiresAtUtc: new Date(Date.now() + 3_600_000).toISOString()
    });
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.sessionsBySeat.get('seat-1')).toBeDefined());

    await act(async () => { await expect(result.current.extend(result.current.sessionsBySeat.get('seat-1')!, 30)).rejects.toThrow('price-unknown'); });

    expect(client.sendLease).not.toHaveBeenCalled();
    expect(journal).toHaveLength(1);
  });

  // Находка аудита 16: без кэша валюта смены была бы 'TJS' по умолчанию.
  it('без кэша смену без связи не открыть: валюту взять неоткуда', async () => {
    const { client, journal } = fakeClient();
    const cash = { sell: true, openShift: true, closeShift: true, closeOwnShift: true };
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, cash, client }), { wrapper });
    await waitFor(() => expect(result.current.unavailableReason).toBe('no-cache'));

    expect(result.current.canOpenShift).toBe(false);
    await act(async () => { await expect(result.current.openShift(1000, '')).rejects.toThrow('not-ready'); });
    expect(journal).toHaveLength(0);
  });

  // Находка аудита 27: ключ отозван на сервере, а локальный файл ключа не менялся — стойка навсегда без офлайна.
  it('сервер отозвал ключ этого ПК: Панель выпускает новый и регистрирует его', async () => {
    const { client } = fakeClient();
    const registered: string[] = [];
    const revoked = new PlatformApiError(409, 'revoked', { body: JSON.stringify({ error: 'revoked', code: 'offline_key_revoked' }) });

    await registerDeskKey(client, async (request) => {
      registered.push(request.keyId);
      if (request.keyId === 'desk-1') throw revoked;
      return { keyId: request.keyId };
    });

    expect(registered).toEqual(['desk-1', 'desk-2']);
  });

  it('другой отказ сервера ключ не меняет', async () => {
    const { client } = fakeClient();
    const conflict = new PlatformApiError(409, 'conflict', { body: JSON.stringify({ error: 'x', code: 'offline_key_conflict' }) });

    await expect(registerDeskKey(client, async () => { throw conflict; })).rejects.toBe(conflict);

    expect((client.rotateKey as ReturnType<typeof mock>).mock.calls.length).toBe(0);
  });

  // Находка аудита 32: накопилось больше 500 записей — на сервер порциями, а не одним запросом с вечным 400.
  it('журнал больше 500 записей уходит порциями', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    for (let index = 0; index < 1201; index += 1) {
      journal.push({ id: `r${index}`, kind: 'sale', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', chargeMinorUnits: 100, currencyCode: 'TJS', lines: [] });
    }
    const sizes: number[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        sizes.push(body.records.length);
        return new Response(JSON.stringify({ results: body.records.map((record) => ({ id: record.id, status: 'applied', code: null })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const cash = { sell: true, openShift: true, closeShift: true, closeOwnShift: true };
      renderHook(() => useOfflineDesk({ backend, isOffline: false, canSeat: true, cash, client }), { wrapper });

      await waitFor(() => expect(sizes).toEqual([500, 500, 201]));
      await waitFor(() => expect(journal).toHaveLength(0));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Находка аудита 34: сотрудник без права сдал журнал, сервер ответил offline_not_allowed, а Панель стёрла
  // из журнала все ответы, включая этот отказ, и менеджер уже не мог их дослать.
  it('отказ offline_not_allowed не стирает запись из журнала и не зацикливает досылку', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    journal.push(
      { id: 'sale-a', kind: 'sale', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', chargeMinorUnits: 100, currencyCode: 'TJS', lines: [] },
      { id: 'close-a', kind: 'shift_closed', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', cashMinorUnits: 100 }
    );
    let uploads = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        uploads += 1;
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        return new Response(JSON.stringify({
          results: body.records.map((record) => record.id === 'close-a'
            ? { id: record.id, status: 'rejected', code: 'offline_not_allowed' }
            : { id: record.id, status: 'applied', code: null })
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const cash = { sell: true, openShift: true, closeShift: true, closeOwnShift: true };
      renderHook(() => useOfflineDesk({ backend, isOffline: false, canSeat: true, cash, client }), { wrapper });

      await waitFor(() => expect(journal.map((row) => row.id)).toEqual(['close-a']));
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(uploads).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('у кого нет права на запись, ту запись не шлёт: она ждёт менеджера', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    journal.push(
      { id: 'sale-a', kind: 'sale', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', chargeMinorUnits: 100, currencyCode: 'TJS', lines: [] },
      { id: 'start-a', kind: 'session_started', sessionId: 'sess-a', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', seatId: 'seat-1', deviceId: 'pc-1', deviceAddress: '192.168.1.21', tariffRuleVersionId: 'tariff-v1', minutes: 60, chargeMinorUnits: 12000, currencyCode: 'TJS' }
    );
    const sent: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        sent.push(...body.records.map((record) => record.id));
        return new Response(JSON.stringify({ results: body.records.map((record) => ({ id: record.id, status: 'applied', code: null })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const cash = { sell: false, openShift: false, closeShift: false, closeOwnShift: false };
      renderHook(() => useOfflineDesk({ backend, isOffline: false, canSeat: true, cash, client }), { wrapper });

      await waitFor(() => expect(sent).toEqual(['start-a']));
      await waitFor(() => expect(journal.map((row) => row.id)).toEqual(['sale-a']));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Журнал на диске один на все филиалы ПК: записи другого филиала в чужой филиал не уходят.
  it('записи другого филиала не уходят в этот филиал', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    journal.push(
      { id: 'mine', kind: 'sale', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-1', branchId: 'branch-a', lines: [] },
      { id: 'theirs', kind: 'sale', sessionId: '00000000-0000-0000-0000-000000000000', occurredAtUtc: new Date().toISOString(), shiftId: 'shift-9', branchId: 'branch-b', lines: [] }
    );
    const sent: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/offline-journal')) {
        const body = JSON.parse(String(init?.body)) as { records: { id: string }[] };
        sent.push(...body.records.map((record) => record.id));
        return new Response(JSON.stringify({ results: body.records.map((record) => ({ id: record.id, status: 'applied', code: null })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const cash = { sell: true, openShift: true, closeShift: true, closeOwnShift: true };
      renderHook(() => useOfflineDesk({ backend, isOffline: false, canSeat: true, cash, client }), { wrapper });

      await waitFor(() => expect(sent).toEqual(['mine']));
      await waitFor(() => expect(journal.map((row) => row.id)).toEqual(['theirs']));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  function seatCard(overrides: Partial<SeatSummary>) {
    const desk = {
      ready: true, unavailableReason: null, isOffline: true, sessionsBySeat: new Map(), pendingCount: 0, tariffsNow: [tariff],
      seatGuest: mock(async () => undefined), extend: mock(async () => undefined), end: mock(async () => undefined),
      priceFor: () => 12000, extensionPriceFor: () => 3000
    } as unknown as OfflineDesk;
    return render(<I18nProvider><OfflineDeskProvider value={desk}><OfflineSeatActions seat={{ ...seat, ...overrides }} /></OfflineDeskProvider></I18nProvider>);
  }

  // Находка аудита 30: на месте с истёкшей по таймеру онлайн-сессией кнопка пропадала, а на месте вне плана и
  // на обслуживании оставалась.
  it('место с вышедшей онлайн-сессией: посадить без связи можно', () => {
    seatCard({ activeSessionId: 'online-1', hasActiveSession: true, remainingSeconds: -30, remainingDeadlineMs: Date.now() - 30_000, sessionState: 'Active' });
    expect(screen.getByRole('button', { name: /Взял наличными/ })).toBeInTheDocument();
  });

  it('место с идущей онлайн-сессией: офлайн-посадки нет, есть строка, что делать', () => {
    seatCard({ activeSessionId: 'online-1', hasActiveSession: true, remainingSeconds: 900, remainingDeadlineMs: Date.now() + 900_000, sessionState: 'Active' });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/после этого гостя можно посадить заново/)).toBeInTheDocument();
  });

  // Пересменка без интернета: гость уходит или просит продлить, а новая смена ещё не открыта.
  it('смену сдали без связи: «закончить» работает, продление и посадка называют причину', async () => {
    writeOfflineDeskCache('branch-a', { tariffs: [tariff], shiftId: 'shift-1', cachedAtMs: Date.now() });
    const { client, journal } = fakeClient();
    const { result } = renderHook(() => useOfflineDesk({ backend, isOffline: true, canSeat: true, client }), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.seatGuest(seat, tariff, 60));
    await act(() => result.current.closeShift(12000, ''));

    expect(result.current.unavailableReason).toBe('shift-closed');
    const session = result.current.sessionsBySeat.get('seat-1')!;
    render(<I18nProvider initialLocale="ru"><OfflineDeskProvider value={result.current}><OfflineSeatActions seat={seat} /></OfflineDeskProvider></I18nProvider>);
    expect(screen.getByRole('button', { name: /15 мин/ })).toBeDisabled();
    expect(screen.getByText(/откройте новую смену/i)).toBeInTheDocument();
    await act(() => result.current.end(session));
    expect(journal.at(-1)).toMatchObject({ kind: 'session_ended', shiftId: 'shift-1' });
  });

  it('место вне плана и место на обслуживании: офлайн-посадки нет', () => {
    const outside = seatCard({ isOutsidePlan: true });
    expect(outside.container.innerHTML).toBe('');
    cleanup();
    const service = seatCard({ maintenanceSinceUtc: '2026-12-01T10:00:00Z' });
    expect(service.container.innerHTML).toBe('');
  });

  it('со связью карточка ничего не добавляет', () => {
    const desk = { isOffline: false } as unknown as OfflineDesk;
    const { container } = render(<I18nProvider><OfflineDeskProvider value={desk}><OfflineSeatActions seat={seat} /></OfflineDeskProvider></I18nProvider>);
    expect(container.innerHTML).toBe('');
  });
});
