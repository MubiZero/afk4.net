import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { playersSnapshotCache } from './players/playersSnapshot';
import { ToastProvider } from '@afk4/ui/react';

// bun's mock.module is not hoisted above static imports — register before importing the workspace.
const people = [
  {
    playerAccountId: 'p1',
    displayName: 'Фаррух Азизов',
    phoneNumber: '+992937380070',
    walletBalanceMinorUnits: 1000,
    debtBalanceMinorUnits: 0,
    activePackageCount: 0,
    isActive: true,
    createdAtUtc: '2026-08-01T00:00:00Z',
    lastActivityAtUtc: null,
    activePackageName: null,
    activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false
  },
  {
    playerAccountId: 'p2',
    displayName: 'Фаррух Одинаев',
    phoneNumber: '+992937380071',
    walletBalanceMinorUnits: 2000,
    debtBalanceMinorUnits: 0,
    activePackageCount: 0,
    isActive: true,
    createdAtUtc: '2026-08-02T00:00:00Z',
    lastActivityAtUtc: null,
    activePackageName: null,
    activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false
  }
];

// Сигнатуру повторяем не для красоты: без неё TypeScript не знает, что у вызова есть
// аргументы, и проверка «искали по этой строке» не типизируется.
const searchPlayers = mock(async (_branchId: string, _query: string, _limit?: number) => people);

const actualHelpers = await import('./operatorHelpers');
mock.module('./operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    players: {
      searchPlayers,
      getWalletSummary: mock(async (playerAccountId: string) => ({
        playerAccountId,
        walletBalance: { currencyCode: 'TJS', minorUnits: 2000 },
        heldBalance: { currencyCode: 'TJS', minorUnits: 0 },
        debtBalance: { currencyCode: 'TJS', minorUnits: 0 },
        recentEntries: []
      })),
      getPlayerPackages: mock(async () => [])
    }
  })
}));

const { BackendPlayersWorkspace } = await import('./BackendPlayersWorkspace');
const { ClubSuspendedContext } = await import('./billing/clubStatus');

afterAll(() => {
  mock.module('./operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('./operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

// Права намеренно пустые: раздел грузит список клиентов и без них, а журнал, смены и брони
// в этом сценарии только мешали бы сети.
const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: { accessToken: 't', organizationId: 'org', permissions: [] },
  branchId: 'b1'
};

function renderWorkspace(openClient?: { playerAccountId: string; search: string }, state: { isOffline?: boolean; suspended?: boolean } = {}) {
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <ClubSuspendedContext.Provider value={state.suspended ?? false}>
          <BackendPlayersWorkspace currencyCode="TJS" backend={backend as never} openClient={openClient} isOffline={state.isOffline} />
        </ClubSuspendedContext.Provider>
      </ToastProvider>
    </I18nProvider>
  );
}

describe('BackendPlayersWorkspace · заход из палитры', () => {
  afterEach(() => {
    cleanup();
    searchPlayers.mockClear();
    // Снимок списка переживает уход из раздела — между тестами это чужие данные.
    playersSnapshotCache.clear();
  });

  // Обещание палитры — «отвези меня к нему». Открыть раздел на первом попавшемся тёзке значит
  // это обещание нарушить.
  it('открывает карточку того, кого выбрали, а не первого в списке', async () => {
    renderWorkspace({ playerAccountId: 'p2', search: 'Фаррух' });

    const drawerName = await screen.findByText('Фаррух Одинаев', { selector: '.ui-inspector-title' });
    expect(drawerName).toBeDefined();
    expect(searchPlayers.mock.calls[0]![1]).toBe('Фаррух');
  });

  it('без связи называет, от какого времени данные', async () => {
    renderWorkspace(undefined, { isOffline: true });

    await screen.findByText('Фаррух Азизов', { selector: '.ui-inspector-title' });
    expect(screen.getByText(/Нет связи, данные от \d\d:\d\d/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeDefined();
  });

  // Одиночный обрыв: карта связи не теряла, и «вернулась» сказать некому.
  it('после неудачной загрузки перечитывает список сам', async () => {
    searchPlayers.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    renderWorkspace();

    await screen.findByRole('button', { name: 'Повторить' });
    await screen.findByText('Фаррух Азизов', { selector: '.ui-inspector-title' }, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  }, 10_000);

  // Приостановленному клубу сервер откажет после того, как администратор возьмёт наличные.
  it('приостановленному клубу не даёт завести клиента и говорит почему', async () => {
    const before = backend.session.permissions;
    backend.session.permissions = ['organization.players.create' as never];
    try {
      renderWorkspace(undefined, { suspended: true });

      await screen.findByText('Фаррух Азизов', { selector: '.ui-inspector-title' });
      expect(screen.getByRole('button', { name: /Новый клиент/ })).toBeDisabled();
      expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeDefined();
    } finally {
      backend.session.permissions = before;
    }
  });

  // Обычный заход в раздел — как был: список без предвыбранного поиска.
  it('без выбора из палитры ищет по пустой строке', async () => {
    renderWorkspace();

    await screen.findByText('Фаррух Азизов', { selector: '.ui-inspector-title' });
    expect(searchPlayers.mock.calls[0]![1]).toBe('');
  });
});
