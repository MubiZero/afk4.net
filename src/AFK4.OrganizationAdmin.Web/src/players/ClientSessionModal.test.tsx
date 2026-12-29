import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { ClientSessionModal } from './ClientSessionModal';

let shift: unknown = null;
let fetchSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    const body = path.endsWith('/floor-map')
      ? { branchId: 'b1', branchName: 'A', zones: [], seats: [{ seatId: 's1', seatName: 'PC-01', zoneName: 'Зал', sortOrder: 1, state: 'Free', deviceId: 'd1', isDeviceOnline: true, isDeviceLocked: true, activeSessionId: null }] }
      : path.endsWith('/current') ? shift : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch);
});

afterEach(() => {
  fetchSpy.mockRestore();
  cleanup();
});

const backend = {
  config: { platformBaseUrl: 'http://api.test', currencyCode: 'TJS' },
  session: { organizationId: 'org', accessToken: 't', permissions: ['organization.shifts.view', 'organization.sessions.start'] },
  branchId: 'b1'
} as never;

const open = () => render(
  <I18nProvider initialLocale="ru">
    <ClientSessionModal backend={backend} currencyCode="TJS" onClose={() => {}} onStarted={() => {}}
      player={{ playerAccountId: 'p1', name: 'Амир', phoneNumber: '+992900000000', balanceMinorUnits: 10000, debtMinorUnits: 0 } as never} />
  </I18nProvider>
);

describe('Посадить клиента из карточки', () => {
  // Та же дыра, что на Карте: без смены окно давало всё заполнить и отказывало после нажатия.
  it('without an open shift says so before the press and keeps the start closed', async () => {
    shift = null;
    open();
    await waitFor(() => expect(screen.getByText('Смена не открыта: деньги принять нельзя.')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Посадить за ПК' })).toBeDisabled();
  });

  it('stays quiet when the shift is open', async () => {
    shift = { shiftId: 'sh1' };
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Посадить за ПК' })).toBeInTheDocument());
    await waitFor(() => expect(fetchSpy.mock.calls.some(([url]: [unknown]) => String(url).endsWith('/current'))).toBe(true));
    expect(screen.queryByText('Смена не открыта: деньги принять нельзя.')).toBeNull();
  });
});
