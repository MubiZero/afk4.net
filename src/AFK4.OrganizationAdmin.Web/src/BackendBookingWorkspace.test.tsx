import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { toDateInputValue } from '@afk4/formatting';
import type { OperatorFloorMapState } from './floorMapState';
import type { SeatSummary } from './operatorData';
import type { OperatorBackendContext } from './operatorTypes';
import { BackendBookingWorkspace, buildReservationStartRequest } from './BackendBookingWorkspace';
import { createSessionStartSelection } from './session/SessionStartForm';
import { ToastProvider } from '@afk4/ui/react';
import { ClubSuspendedContext } from './billing/clubStatus';

const originalFetch = globalThis.fetch;

// Карточка брони — инспектор кита (<aside>, подписан именем клиента или «Новая бронь»), а не
// диалог: она не модальная и не перекрывает ленту. Поэтому ищется по своему классу.
const bookingCard = () => {
  const card = document.querySelector<HTMLElement>('.booking-inspector');
  if (!card) throw new Error('карточки брони нет');
  return card;
};
const findBookingCard = () => waitFor(bookingCard);
// Опасное и редкое карточки («Не приехал», «Отменить бронь») живёт в «⋯».
const chooseCardMenuItem = (name: string) => {
  fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Действия с бронью' }));
  fireEvent.click(screen.getByRole('menuitem', { name }));
};

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

function seat(id: string, name: string): SeatSummary {
  return {
    id, zone: 'Зал A', name, tone: 'ready', stateLabel: 'Свободен', player: '', remaining: '',
    device: name, command: '', app: '', activeSessionId: null
  };
}

const floorMap: OperatorFloorMapState = {
  branchId: 'branch-1', branchName: 'Тестовый клуб', seats: [seat('a', 'PC-01'), seat('b', 'PC-02')],
  zones: [], source: 'backend', loadStatus: 'ready', error: null,
  isOffline: false, cachedAtMs: null
};

function startBackend(): OperatorBackendContext {
  return {
    config: { runtime: 'browser-test', shellMode: 'test', platformBaseUrl: 'http://localhost:5074/', currencyCode: 'TJS' },
    branchId: 'branch-1',
    session: {
      staffUserId: 'staff-1', organizationId: 'org-1', displayName: 'Operator', accessToken: 'token',
      accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z', refreshToken: 'refresh-token',
      refreshTokenExpiresAtUtc: '2026-07-16T00:00:00Z',
      branchIds: ['branch-1'], activeBranchId: 'branch-1',
      permissions: ['organization.reservations.view', 'organization.reservations.manage', 'organization.sessions.start', 'organization.sessions.view', 'organization.tariffs.view', 'organization.billing.view']
    }
  };
}

function confirmedReservation(overrides: Record<string, unknown> = {}) {
  return {
    reservationId: 'reservation-start', version: 3, state: 'confirmed', source: 'operator',
    startsAtUtc: new Date(Date.now() + 3_600_000).toISOString(), durationMinutes: 60, customerName: 'Reserved guest',
    phoneNumber: '+992900000000', playerAccountId: null, seatId: 'a', seatName: 'PC-01',
    zoneName: 'Зал A', note: '', startedSessionId: null, ...overrides
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

// Гость садится по тарифу, а тарифы приходят с сервера: кнопка оживает, когда форма дозагрузилась.
async function submitStart(scope: ReturnType<typeof within>) {
  const button = scope.getByRole('button', { name: 'Посадить за ПК' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

// Блок брони в ленте теперь называет себя читалке целиком: «имя, состояние, время» —
// раньше состояние несло только цвет. Поэтому блоки ищутся по вхождению имени гостя,
// а не по точному совпадению подписи.
// Гость садится по тарифу — без тарифа форма не даёт начать (раньше гость садился бесплатно).
const guestTariffs = [{
  tariffId: 'tariff-def-1', tariffVersionId: 'tariff-1', name: 'Standard', tariffRuleVersionId: 'rule-1',
  versionNumber: 1, currencyCode: 'TJS', pricePerHourMinorUnits: 3000, minimumBillableMinutes: 15,
  roundingIncrementMinutes: 5, effectiveFromUtc: '2026-01-01T00:00:00Z', appliesOnDaysMask: 0,
  appliesFromMinuteOfDay: null, appliesToMinuteOfDay: null, appliesNow: true
}];

describe('BackendBookingWorkspace modifier draft transitions', () => {
  it('builds distinct wallet, package, postpaid and comp payloads without changing reservation identity', () => {
    const base = createSessionStartSelection('prepaid_wallet');
    expect(buildReservationStartRequest('org-1', 7, { ...base, tariffVersionId: 'tariff-1' })).toMatchObject({
      organizationId: 'org-1', expectedVersion: 7, billingMode: 'prepaid_wallet', tariffVersionId: 'tariff-1'
    });
    expect(buildReservationStartRequest('org-1', 7, { ...base, billingMode: 'package', tariffVersionId: null, playerPackageId: 'pkg-1' })).toMatchObject({
      billingMode: 'package', playerPackageId: 'pkg-1'
    });
    expect(buildReservationStartRequest('org-1', 7, { ...base, billingMode: 'postpaid_debt', tariffVersionId: 'tariff-1' })).toMatchObject({
      billingMode: 'postpaid_debt', tariffVersionId: 'tariff-1'
    });
    expect(buildReservationStartRequest('org-1', 7, {
      ...base, billingMode: 'guest', tariffVersionId: 'tariff-1', durationMode: 'fixed', durationMinutes: 60,
      isComp: true, compReason: 'manager courtesy'
    })).toMatchObject({ billingMode: '', isComp: true, compReason: 'manager courtesy', tariffVersionId: 'tariff-1' });
    // Гость: на фиксированное время платит наличными вперёд (и называет сумму), открытый счёт — по факту.
    const guest = { ...createSessionStartSelection('guest'), tariffVersionId: 'tariff-1' };
    expect(buildReservationStartRequest('org-1', 7, guest, 3000)).toMatchObject({
      billingMode: 'prepaid_cash', durationMode: 'fixed', expectedChargeMinorUnits: 3000
    });
    expect(buildReservationStartRequest('org-1', 7, { ...guest, durationMode: 'open', durationMinutes: null })).toMatchObject({
      billingMode: '', durationMode: 'open', expectedChargeMinorUnits: null
    });
  });
  it('после закрытия старой формы Ctrl-click начинает чистый draft, а повторный click снимает место', async () => {
    const result = render(
      <I18nProvider>
        <ToastProvider>
          <BackendBookingWorkspace floorMap={floorMap} backend={null} currencyCode="TJS" onOpenSeat={() => {}} />
        </ToastProvider>
      </I18nProvider>
    );

    await waitFor(() => expect(result.container.querySelectorAll('.booking-row-track')).toHaveLength(2));
    const tracks = result.container.querySelectorAll<HTMLElement>('.booking-row-track');
    for (const track of tracks) {
      track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 2400, height: 38, right: 2400, bottom: 38, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    }

    // Старый закрытый draft A@10:00 с заполненным гостевым контактом.
    fireEvent.click(tracks[0], { clientX: 1000 });
    const oldDrawer = await findBookingCard();
    fireEvent.change(within(oldDrawer).getByRole('combobox', { name: 'Поиск клиентов' }), { target: { value: 'Старый клиент' } });
    fireEvent.change(within(oldDrawer).getByRole('textbox', { name: 'Телефон' }), { target: { value: '93 111 22 33' } });
    fireEvent.click(within(oldDrawer).getByRole('button', { name: 'Закрыть' }));

    // Ctrl-click B@15:00 вне create должен начать заново, не продолжить закрытый draft.
    fireEvent.click(tracks[1], { clientX: 1500, ctrlKey: true });
    const freshDrawer = await findBookingCard();
    const chips = freshDrawer.querySelectorAll('.booking-seat-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent('PC-02');
    expect(freshDrawer).not.toHaveTextContent('PC-01');
    expect(within(freshDrawer).getByRole<HTMLInputElement>('combobox', { name: 'Поиск клиентов' }).value).toBe('');
    expect(within(freshDrawer).getByRole<HTMLInputElement>('textbox', { name: 'Телефон' }).value).toBe('');
    expect(freshDrawer).toHaveTextContent(/15:00–16:00/);

    // В уже активном create drawer тот же modifier-click — именно toggle-off.
    fireEvent.click(tracks[1], { clientX: 1500, metaKey: true });
    expect(freshDrawer.querySelector('.booking-seat-chip')).toBeNull();
    expect(within(freshDrawer).getByRole('button', { name: 'Создать бронь' })).toBeDisabled();
  });

  // Бронь из командной палитры. Экран броней показывает один день, поэтому вместе с бронью
  // приезжает её время — иначе завтрашняя бронь просто не попала бы в загруженный список, и
  // палитра «открыла» бы пустоту.
  it('открывает бронь из палитры, переключив день на её дату', async () => {
    const requestedDays: string[] = [];
    const startsAtUtc = new Date();
    startsAtUtc.setDate(startsAtUtc.getDate() + 1);
    startsAtUtc.setHours(18, 0, 0, 0);
    // Сутки местные: запрос дня начинается в местную полночь выбранной даты.
    const day = toDateInputValue(startsAtUtc);
    const reservation = {
      reservationId: 'reservation-tomorrow', reservationGroupId: null, organizationId: 'org-1', branchId: 'branch-1',
      seatId: 'a', seatName: 'PC-01', zoneName: 'Зал A', customerName: 'Далер Назаров',
      phoneNumber: '+992900000002', startsAtUtc: startsAtUtc.toISOString(), durationMinutes: 60,
      state: 'confirmed', source: 'operator', note: '', version: 1
    };
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        const from = toDateInputValue(new Date(url.searchParams.get('fromUtc') ?? ''));
        requestedDays.push(from);
        return json({ reservations: from === day ? [reservation] : [], limit: 40 });
      }
      if (url.pathname.endsWith('/sessions/timeline')) {
        return json({ sessions: [], limit: 40 });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;

    render(
      <I18nProvider>
        <ToastProvider>
          <BackendBookingWorkspace
            floorMap={floorMap}
            backend={startBackend()}
            currencyCode="TJS"
            onOpenSeat={() => {}}
            openReservation={{ reservationId: 'reservation-tomorrow', startsAtUtc: startsAtUtc.toISOString() }}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const details = await findBookingCard();
    await waitFor(() => expect(within(details).getByText('Далер Назаров')).toBeInTheDocument());
    expect(requestedDays).toContain(day);
  });

  it('sends the selected version and refreshes authoritative reservations without closing details on conflict', async () => {
    let reservationReads = 0;
    const confirmBodies: Record<string, unknown>[] = [];
    const startsAtUtc = new Date();
    startsAtUtc.setHours(16, 0, 0, 0);
    const reservation = {
      reservationId: 'reservation-1',
      reservationGroupId: null,
      organizationId: 'org-1',
      branchId: 'branch-1',
      seatId: 'a',
      seatName: 'PC-01',
      zoneName: 'Зал A',
      customerName: 'Guest stale',
      phoneNumber: '+992900000001',
      startsAtUtc: startsAtUtc.toISOString(),
      durationMinutes: 60,
      state: 'pending',
      source: 'online',
      note: '',
      version: 7
    };
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        reservationReads += 1;
        const authoritative = {
          ...reservation,
          version: reservationReads === 1 ? 7 : reservationReads === 2 ? 8 : 9,
          state: reservationReads >= 3 ? 'confirmed' : 'pending'
        };
        return new Response(JSON.stringify({ reservations: [authoritative], limit: 40 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.pathname.endsWith('/sessions/timeline')) {
        return new Response(JSON.stringify({ sessions: [], limit: 40 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.pathname.endsWith('/reservations/reservation-1/confirm')) {
        confirmBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        if (confirmBodies.length === 1) {
          return new Response(JSON.stringify({
            error: 'Reservation changed since it was loaded.',
            code: 'version_conflict',
            currentVersion: 8
          }), {
            status: 409,
            statusText: 'Conflict',
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ ...reservation, state: 'confirmed', version: 9 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const backend: OperatorBackendContext = {
      config: {
        runtime: 'browser-test',
        shellMode: 'test',
        platformBaseUrl: 'http://localhost:5074/',
        currencyCode: 'TJS'
      },
      branchId: 'branch-1',
      session: {
        staffUserId: 'staff-1',
        organizationId: 'org-1',
        displayName: 'Operator',
        accessToken: 'test-token',
        accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
        refreshToken: 'refresh-token',
        refreshTokenExpiresAtUtc: '2026-07-16T00:00:00Z',
        branchIds: ['branch-1'],
        activeBranchId: 'branch-1',
        permissions: ['organization.reservations.view', 'organization.reservations.manage']
      }
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <BackendBookingWorkspace floorMap={floorMap} backend={backend} currencyCode="TJS" onOpenSeat={() => {}} />
        </ToastProvider>
      </I18nProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: /Guest stale/ }));
    const details = await findBookingCard();
    fireEvent.click(within(details).getByRole('button', { name: 'Принять' }));

    await waitFor(() => expect(confirmBodies[0]).toEqual({ organizationId: 'org-1', expectedVersion: 7 }));
    await waitFor(() => expect(reservationReads).toBe(2));
    const refreshedDetails = bookingCard();
    fireEvent.click(within(refreshedDetails).getByRole('button', { name: 'Принять' }));

    await waitFor(() => expect(confirmBodies[1]).toEqual({ organizationId: 'org-1', expectedVersion: 8 }));
    await waitFor(() => expect(reservationReads).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reservationReads).toBe(3);
    expect(bookingCard()).toBeInTheDocument();
  });

  it('starts a confirmed reservation once, opens its authoritative seat, and refreshes reservations', async () => {
    const startCalls: Record<string, unknown>[] = [];
    let reservationReads = 0;
    const startsAtUtc = new Date();
    startsAtUtc.setHours(12, 0, 0, 0);
    const reservation = {
      reservationId: 'reservation-start', version: 3, state: 'confirmed', source: 'operator',
      startsAtUtc: startsAtUtc.toISOString(), durationMinutes: 60, customerName: 'Reserved guest',
      phoneNumber: '+992900000000', playerAccountId: null, seatId: 'a', seatName: 'PC-01',
      zoneName: 'Зал A', note: '', startedSessionId: null
    };
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        reservationReads += 1;
        return new Response(JSON.stringify({ reservations: [reservation], limit: 40 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/sessions/timeline')) {
        return new Response(JSON.stringify({ sessions: [], limit: 40 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/tariffs/options')) {
        return new Response(JSON.stringify(guestTariffs), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/reservations/reservation-start/start-session')) {
        startCalls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({
          reservation: { ...reservation, version: 4, state: 'seated', startedSessionId: 'session-1' },
          session: { idempotencyKey: 'same', session: { sessionId: 'session-1', seatId: 'a' }, deviceCommands: [] }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const backend: OperatorBackendContext = {
      config: { runtime: 'browser-test', shellMode: 'test', platformBaseUrl: 'http://localhost:5074/', currencyCode: 'TJS' },
      branchId: 'branch-1',
      session: {
        staffUserId: 'staff-1', organizationId: 'org-1', displayName: 'Operator', accessToken: 'token',
        accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z', refreshToken: 'refresh-token',
        refreshTokenExpiresAtUtc: '2026-07-16T00:00:00Z',
        branchIds: ['branch-1'], activeBranchId: 'branch-1',
        permissions: ['organization.reservations.view', 'organization.reservations.manage', 'organization.sessions.start', 'organization.sessions.view', 'organization.tariffs.view', 'organization.billing.view']
      }
    };
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={backend} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);

    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    const startDialog = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    await submitStart(within(startDialog));

    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    expect(startCalls).toHaveLength(1);
    // Гость платит наличными вперёд (решение владельца 30.09.2026): час по тарифу и названная сумма.
    expect(startCalls[0]).toMatchObject({
      expectedVersion: 3, durationMode: 'fixed', durationMinutes: 60, billingMode: 'prepaid_cash',
      tariffVersionId: 'tariff-1', expectedChargeMinorUnits: 3000
    });
    await waitFor(() => expect(reservationReads).toBeGreaterThan(1));
  });

  // Посадка без запуска сессии (seated) — это отмеченный приход: человек у стойки, машина ещё не
  // запущена. Сервер и модель брони допускают старт из seated, и карточка показывала кнопку, но
  // окно не открывалось и отправка молча отбрасывалась: проверки в рабочем окне пускали только
  // confirmed.
  it('starts a seated reservation that has no session yet', async () => {
    const startCalls: Record<string, unknown>[] = [];
    let reads = 0;
    const reservation = confirmedReservation({ state: 'seated', version: 4 });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        reads += 1;
        return json({ reservations: [reservation], limit: 40 });
      }
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/reservations/free-seats')) return json({ startsAtUtc: url.searchParams.get('startsAtUtc'), endsAtUtc: url.searchParams.get('endsAtUtc'), freeSeatIds: ['b'] });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      if (url.pathname.endsWith('/start-session')) {
        startCalls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ reservation: { ...reservation, version: 5, state: 'seated', startedSessionId: 'session-1' }, session: { session: { sessionId: 'session-1', seatId: 'a' } } });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);

    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    const startDialog = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    // Подсказки «статус изменился» нет: бронь всё ещё годится для старта.
    expect(screen.queryByText(/Статус брони изменился/)).toBeNull();
    await submitStart(within(startDialog));

    await waitFor(() => expect(startCalls).toHaveLength(1));
    expect(startCalls[0]).toMatchObject({ expectedVersion: 4 });
    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    // Лента перечитана после старта: тест не оставляет запросов в полёте соседним тестам.
    await waitFor(() => expect(reads).toBeGreaterThan(1));
  });

  it('keeps an ambiguous start attempt immutable, blocks close routes, and creates a new key only after New attempt', async () => {
    const bodies: Record<string, unknown>[] = [];
    const reservation = confirmedReservation();
    let startCall = 0;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') return json({ reservations: [reservation], limit: 40 });
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      if (url.pathname.endsWith('/start-session')) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        startCall += 1;
        if (startCall <= 2) throw new TypeError('network lost after send');
        return json({ reservation: { ...reservation, version: 4, state: 'seated', startedSessionId: 'session-1' }, session: { session: { sessionId: 'session-1', seatId: 'a' } } });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);

    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    let modal = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    await submitStart(within(modal));
    await waitFor(() => expect(bodies).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Посадить за ПК' })).toBeInTheDocument());

    modal = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    expect(within(modal).getByRole('button', { name: /2 ч/ })).toBeDisabled();
    expect(within(modal).getAllByRole('button', { name: 'Отмена' }).every((button) => button.hasAttribute('disabled'))).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(modal.parentElement!);
    expect(screen.getByRole('dialog', { name: 'Посадить за ПК' })).toBeInTheDocument();

    await submitStart(within(modal));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual(bodies[0]);

    fireEvent.click(within(modal).getByRole('button', { name: 'Новая попытка' }));
    fireEvent.click(within(modal).getByRole('button', { name: /2 ч/ }));
    await submitStart(within(modal));
    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    expect(bodies).toHaveLength(3);
    expect(bodies[2].idempotencyKey).not.toBe(bodies[0].idempotencyKey);
    expect(bodies[2]).toMatchObject({ durationMode: 'fixed', durationMinutes: 120 });
  });

  it('keeps an HTTP 500 start unresolved and retries the exact immutable request', async () => {
    const bodies: Record<string, unknown>[] = [];
    const reservation = confirmedReservation();
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') return json({ reservations: [reservation], limit: 40 });
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      if (url.pathname.endsWith('/start-session')) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        if (bodies.length === 1) return json({ code: 'internal_error' }, 500);
        return json({ reservation: { ...reservation, version: 4, state: 'seated', startedSessionId: 'session-500' }, session: { session: { sessionId: 'session-500', seatId: 'a' } } });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    await submitStart(within(screen.getByRole('dialog', { name: 'Посадить за ПК' })));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const modal = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    expect(within(modal).getByRole('button', { name: /2 ч/ })).toBeDisabled();
    expect(within(modal).getAllByRole('button', { name: 'Отмена' }).every((button) => button.hasAttribute('disabled'))).toBe(true);
    await submitStart(within(modal));
    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it('recovers an ambiguously committed start from refreshed startedSessionId without a second start', async () => {
    const reservation = confirmedReservation();
    let reads = 0;
    let starts = 0;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        reads += 1;
        return json({ reservations: [{ ...reservation, ...(reads > 1 ? { version: 4, state: 'seated', startedSessionId: 'session-recovered' } : {}) }], limit: 40 });
      }
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      if (url.pathname.endsWith('/start-session')) { starts += 1; throw new TypeError('response lost'); }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    await submitStart(within(screen.getByRole('dialog', { name: 'Посадить за ПК' })));
    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    expect(starts).toBe(1);
  });

  it('refreshes a 409 conflict and submits the current reservation version with a fresh key', async () => {
    const initial = confirmedReservation();
    const bodies: Record<string, unknown>[] = [];
    let reads = 0;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') {
        reads += 1;
        return json({ reservations: [{ ...initial, version: reads > 1 ? 4 : 3 }], limit: 40 });
      }
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      if (url.pathname.endsWith('/start-session')) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        if (bodies.length === 1) return json({ code: 'version_conflict', currentVersion: 4 }, 409);
        return json({ reservation: { ...initial, version: 5, state: 'seated', startedSessionId: 'session-2' }, session: { session: { sessionId: 'session-2', seatId: 'a' } } });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    const onOpenSeat = mock(() => {});
    render(<I18nProvider><ToastProvider><BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={onOpenSeat} /></ToastProvider></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    await submitStart(within(screen.getByRole('dialog', { name: 'Посадить за ПК' })));
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    const modal = screen.getByRole('dialog', { name: 'Посадить за ПК' });
    await submitStart(within(modal));
    await waitFor(() => expect(onOpenSeat).toHaveBeenCalledWith('a'));
    expect(bodies[0]).toMatchObject({ expectedVersion: 3 });
    expect(bodies[1]).toMatchObject({ expectedVersion: 4 });
    expect(bodies[1].idempotencyKey).not.toBe(bodies[0].idempotencyKey);
  });
});

// Удержание — это деньги игрока, оставшиеся клубу. Сколько именно осталось, знает только сервер:
// по настройке филиала и по тому, была ли заморозка вообще. Считать это на стойке значит однажды
// назвать сумму, которой в кассе нет.
describe('BackendBookingWorkspace no-show', () => {
  function pastConfirmedReservation() {
    return confirmedReservation({
      reservationId: 'reservation-no-show',
      startsAtUtc: new Date(Date.now() - 3_600_000).toISOString(),
      customerName: 'Не приехавший гость'
    });
  }

  function mountWithNoShowResponse(noShowBody: Record<string, unknown>) {
    const calls: Record<string, unknown>[] = [];
    const reservation = pastConfirmedReservation();
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') return json({ reservations: [reservation], limit: 40 });
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json([]);
      if (url.pathname.endsWith('/no-show')) {
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json(noShowBody);
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    render(
      <I18nProvider><ToastProvider>
        <BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={() => {}} />
      </ToastProvider></I18nProvider>
    );
    return calls;
  }

  it('отмечает неявку с текущей версией брони и называет удержанную сумму', async () => {
    const calls = mountWithNoShowResponse({
      reservationId: 'reservation-no-show', version: 4, state: 'no_show', retainedAmountMinorUnits: 15000
    });

    fireEvent.click(await screen.findByRole('button', { name: /Не приехавший гость/ }));
    chooseCardMenuItem('Не приехал');
    fireEvent.click(screen.getByRole('button', { name: 'Отметить неявку' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ expectedVersion: 3 });
    expect(await screen.findByText(/Клуб удержал/)).toBeInTheDocument();
  });

  // Отметка прихода снимает взвод автоматической неявки: раньше её было нечем снять, кроме запуска сессии.
  it('отмечает приход текущей версией брони и говорит, что неявка отменена', async () => {
    const calls: Record<string, unknown>[] = [];
    const reservation = pastConfirmedReservation();
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') return json({ reservations: [reservation], limit: 40 });
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/tariffs/options')) return json([]);
      if (url.pathname.endsWith('/seat')) {
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ reservationId: 'reservation-no-show', version: 4, state: 'seated' });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
    render(
      <I18nProvider><ToastProvider>
        <BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={() => {}} />
      </ToastProvider></I18nProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: /Не приехавший гость/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Пришёл' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ expectedVersion: 3 });
    expect(await screen.findByText(/автоматическая неявка отменена/)).toBeInTheDocument();
  });

  // Пустое поле — это «не удерживали вовсе». Ноль читался бы как «удержали нисколько», а филиал,
  // который предоплату не держит, вообще ничего не удерживал.
  it('не выдаёт отсутствие удержания за нулевое удержание', async () => {
    mountWithNoShowResponse({
      reservationId: 'reservation-no-show', version: 4, state: 'no_show', retainedAmountMinorUnits: null
    });

    fireEvent.click(await screen.findByRole('button', { name: /Не приехавший гость/ }));
    chooseCardMenuItem('Не приехал');
    fireEvent.click(screen.getByRole('button', { name: 'Отметить неявку' }));

    expect(await screen.findByText(/Ничего не удерживали/)).toBeInTheDocument();
  });
});

// Сервер не ответил: пустая лента читалась бы как «всё свободно», и забронированный ПК отдали бы
// другому. На месте ленты причина и «Повторить».
describe('BackendBookingWorkspace без ответа сервера', () => {
  it('не рисует пустой день и даёт повторить', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; return new Response('', { status: 500 }); }) as unknown as typeof fetch;
    try {
      const view = render(
        <I18nProvider initialLocale="ru">
          <ToastProvider>
            <BackendBookingWorkspace
              floorMap={{ seats: [] } as never}
              backend={{ config: { platformBaseUrl: 'http://test' }, session: { accessToken: 't', organizationId: 'org', permissions: ['organization.reservations.manage'] }, branchId: 'b1' } as never}
              currencyCode="TJS"
              onOpenSeat={() => {}}
            />
          </ToastProvider>
        </I18nProvider>
      );
      const retry = await view.findByRole('button', { name: 'Повторить' }, { timeout: 10000 });
      expect(view.getByText('Брони не загрузились')).toBeTruthy();
      expect(view.container.querySelector('.booking-layout')).toBeNull();
      expect(view.queryByRole('button', { name: 'Добавить бронь' })).toBeNull();
      const before = calls;
      fireEvent.click(retry);
      await waitFor(() => expect(calls).toBeGreaterThan(before));
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 20000);
});

// Клуб в Душанбе работает ночью: бронь на 01:00 обязана быть на своём дне, а не на вчерашнем.
describe('BackendBookingWorkspace · сутки по часам клуба', () => {
  it('спрашивает брони с местной полуночи до местной полуночи', async () => {
    const realFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => { urls.push(String(input)); return new Response('', { status: 500 }); }) as unknown as typeof fetch;
    try {
      render(
        <I18nProvider initialLocale="ru">
          <ToastProvider>
            <BackendBookingWorkspace
              floorMap={{ seats: [] } as never}
              backend={{ config: { platformBaseUrl: 'http://test' }, session: { accessToken: 't', organizationId: 'org', permissions: [] }, branchId: 'b1' } as never}
              currencyCode="TJS"
              onOpenSeat={() => {}}
            />
          </ToastProvider>
        </I18nProvider>
      );
      await waitFor(() => expect(urls.some((url) => url.includes('/reservations'))).toBe(true));
      const query = new URL(urls.find((url) => url.includes('/reservations'))!).searchParams;
      const from = new Date(query.get('fromUtc')!);
      expect([from.getHours(), from.getMinutes()]).toEqual([0, 0]);
      expect(from.toDateString()).toBe(new Date().toDateString());
      expect(new Date(query.get('toUtc')!).toDateString()).toBe(new Date().toDateString());
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('BackendBookingWorkspace: отказ виден до нажатия', () => {
  function serve(reservations: unknown[]) {
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/reservations') && init?.method === 'GET') return json({ reservations, limit: 200 });
      if (url.pathname.endsWith('/sessions/timeline')) return json({ sessions: [], limit: 40 });
      if (url.pathname.endsWith('/reservations/free-seats')) return json({ freeSeatIds: ['b'] });
      if (url.pathname.endsWith('/tariffs/options')) return json(guestTariffs);
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;
  }

  const show = (extra: { shiftClosed?: boolean; suspended?: boolean } = {}) => render(
    <I18nProvider><ToastProvider><ClubSuspendedContext.Provider value={extra.suspended === true}>
      <BackendBookingWorkspace floorMap={floorMap} backend={startBackend()} currencyCode="TJS" onOpenSeat={() => {}} shiftClosed={extra.shiftClosed} />
    </ClubSuspendedContext.Provider></ToastProvider></I18nProvider>
  );

  const todayNoon = () => { const at = new Date(); at.setHours(12, 0, 0, 0); return at.toISOString(); };

  it('без смены окно посадки по брони говорит это сразу и не даёт нажать', async () => {
    serve([confirmedReservation({ startsAtUtc: todayNoon() })]);
    show({ shiftClosed: true });
    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    fireEvent.click(within(bookingCard()).getByRole('button', { name: 'Посадить за ПК' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Посадить за ПК' }));
    expect(dialog.getByText(/Смена не открыта/)).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Посадить за ПК' })).toBeDisabled());
  });

  it('бронь без места видна строкой «Без места», и из неё место назначается', async () => {
    serve([confirmedReservation({ startsAtUtc: todayNoon(), seatId: null, seatName: null, zoneName: null, customerName: 'Без ПК' })]);
    show();
    const lane = await screen.findByRole('region', { name: 'Без места' });
    fireEvent.click(within(lane).getByRole('button', { name: /Без ПК/ }));
    expect(within(bookingCard()).getByLabelText('Назначить место')).toBeInTheDocument();
  });

  it('приостановленному клубу не предлагают заводить и принимать брони', async () => {
    serve([confirmedReservation({ startsAtUtc: todayNoon() })]);
    show({ suspended: true });
    fireEvent.click(await screen.findByRole('button', { name: /Reserved guest/ }));
    expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить бронь' })).toBeNull();
    expect(within(bookingCard()).queryByRole('button', { name: 'Посадить за ПК' })).toBeNull();
  });

  it('если брони дня не загрузились, переход по дням остаётся', async () => {
    globalThis.fetch = (async () => json({ error: 'boom' }, 500)) as unknown as typeof fetch;
    show();
    await screen.findByText('Брони не загрузились', {}, { timeout: 8000 });
    expect(screen.getByRole('button', { name: 'Следующий день' })).toBeInTheDocument();
    expect(screen.getByLabelText('Выбрать дату')).toBeInTheDocument();
  });
});
