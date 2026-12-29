import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import type { SeatSummary } from '../operatorData';
import { MapSidePanel } from '../MapSidePanel';
import { CLUB_SUSPENDED_EVENT, PlatformApiClient, SUPPORT_REVOKED_EVENT } from '../platformApi';
import { ClubSuspendedContext } from './clubStatus';

afterEach(cleanup);

const freeSeat: SeatSummary = {
  id: 'seat-1', zone: 'Зал A', name: 'PC-07', tone: 'ready', stateLabel: 'Свободно', player: '', remaining: '',
  device: 'PC-07', command: '', app: '', deviceId: 'dev-1', deviceName: 'PC-07', isDeviceOnline: true, isDeviceLocked: true, activeSessionId: null, hasActiveSession: false
};

const operator = {
  config: { runtime: 'browser-test', shellMode: 'test', platformBaseUrl: 'http://platform.test/', currencyCode: 'TJS' },
  branchId: 'branch-1',
  session: {
    staffUserId: 'staff-1', organizationId: 'org-1', displayName: 'Operator', accessToken: 'token',
    accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z', refreshToken: 'refresh', refreshTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
    branchIds: ['branch-1'], activeBranchId: 'branch-1', permissions: ['organization.sessions.start']
  }
};

describe('приостановленный клуб', () => {
  // Кассир брал у гостя деньги и только потом узнавал об отказе.
  it('гасит посадку гостя', () => {
    render(
      <I18nProvider>
        <ClubSuspendedContext.Provider value>
          <MapSidePanel seat={freeSeat} seats={[freeSeat]} currencyCode="TJS" backend={operator} actionsEnabled canUsePcControl
            onSeatAction={async () => ({})} onPcControlAction={async () => ({ detail: '' })} />
        </ClubSuspendedContext.Provider>
      </I18nProvider>
    );
    expect(screen.getByRole('button', { name: 'Посадить гостя' })).toBeDisabled();
  });

  // Нажатие на свободную плитку открывало окно с ценой и мёртвой кнопкой: деньги успевали попросить.
  it('не открывает окно посадки по нажатию на плитку и объясняет почему', () => {
    const panel = (token: number) => (
      <I18nProvider>
        <ClubSuspendedContext.Provider value>
          <MapSidePanel seat={freeSeat} seats={[freeSeat]} currencyCode="TJS" backend={operator} actionsEnabled canUsePcControl
            startRequestToken={token} onSeatAction={async () => ({})} onPcControlAction={async () => ({ detail: '' })} />
        </ClubSuspendedContext.Provider>
      </I18nProvider>
    );
    const view = render(panel(0));
    view.rerender(panel(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeInTheDocument();
  });

  it('отказ сервера сразу сообщает оболочке, что клуб отключён', async () => {
    const heard = mock();
    window.addEventListener(CLUB_SUSPENDED_EVENT, heard);
    const api = new PlatformApiClient({
      baseUrl: 'http://platform.test/',
      getAccessToken: () => 'token',
      fetchImpl: async () => new Response(JSON.stringify({ error: 'OrganizationSuspended', status: 'suspended' }), { status: 403 })
    });
    await expect(api.post('sessions/start', {})).rejects.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(CLUB_SUSPENDED_EVENT, heard);
  });

  it('401 без режима поддержки не выдаётся за отозванный доступ', async () => {
    const heard = mock();
    window.addEventListener(SUPPORT_REVOKED_EVENT, heard);
    const api = new PlatformApiClient({
      baseUrl: 'http://platform.test/', getAccessToken: () => 'token', fetchImpl: async () => new Response(null, { status: 401 })
    });
    await expect(api.get('floor-map')).rejects.toThrow();
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener(SUPPORT_REVOKED_EVENT, heard);
  });
});

// «15 мин», «30 мин» и «Перенести» гасли без слова о причине.
it('приостановленный клуб: у занятого места погашенное объяснено, «Завершить» работает', () => {
  const playing = { ...freeSeat, tone: 'active' as const, activeSessionId: 's1', hasActiveSession: true, sessionState: 'Active', remainingSeconds: 3600 };
  render(
    <I18nProvider>
      <ClubSuspendedContext.Provider value>
        <MapSidePanel seat={playing} seats={[playing]} currencyCode="TJS"
          backend={{ ...operator, session: { ...operator.session, permissions: ['organization.sessions.extend', 'organization.sessions.end', 'organization.sessions.transfer'] } }}
          actionsEnabled canUsePcControl onSeatAction={async () => ({})} onPcControlAction={async () => ({ detail: '' })} />
      </ClubSuspendedContext.Provider>
    </I18nProvider>
  );
  expect(screen.getByRole('button', { name: /Завершить/ })).toBeEnabled();
  expect(screen.getByRole('button', { name: /15 мин/ })).toBeDisabled();
  expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeInTheDocument();
});
