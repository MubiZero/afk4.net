import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import type { BranchOfflineLeaseKeyDto } from '@afk4/contracts';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from '@afk4/ui/react';
import type { OperatorBackendContext } from '../../../operatorTypes';

// Клиенты подменяются модулем, как в соседних разделах зала: подмена операторских помощников
// живёт на весь процесс bun, и раздел, который ходит в сеть через глобальный fetch, в общем
// прогоне получал чужих клиентов без offlineDesk.
let keys: BranchOfflineLeaseKeyDto[] = [];
const listKeys = mock(async (_branchId: string) => keys);
const revokeKey = mock(async (_branchId: string, keyId: string) => {
  keys = keys.map((key) => key.keyId === keyId ? { ...key, revokedAtUtc: '2026-12-12T09:00:00Z' } : key);
});

const actualHelpers = await import('../../../operatorHelpers');
mock.module('../../../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({ offlineDesk: { listKeys, revokeKey } })
}));

const { OfflineKeysSection } = await import('./OfflineKeysSection');

afterAll(() => {
  mock.module('../../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  listKeys.mockClear();
  revokeKey.mockClear();
});

const backend = {
  branchId: 'branch-a',
  config: { platformBaseUrl: 'https://platform.test/', currencyCode: 'TJS', organizationId: 'org-1', branchId: 'branch-a' },
  session: { staffUserId: 'staff-1', organizationId: 'org-1', accessToken: 'token', permissions: [] }
} as unknown as OperatorBackendContext;

const wrap = (ui: React.ReactNode) => render(<I18nProvider initialLocale="ru"><ToastProvider>{ui}</ToastProvider></I18nProvider>);

// Находка аудита 28: сервер умел отдавать и отзывать ключи стоек, а в Панели не было ни списка, ни кнопки.
describe('ключи офлайн-кассы', () => {
  it('показывает ключи филиала и отзывает действующий после подтверждения', async () => {
    keys = [
      { keyId: 'desk-aaa', registeredByStaffUserId: 'staff-1', registeredAtUtc: '2026-12-01T10:00:00Z', revokedAtUtc: null },
      { keyId: 'desk-old', registeredByStaffUserId: 'staff-1', registeredAtUtc: '2026-11-01T10:00:00Z', revokedAtUtc: '2026-11-20T10:00:00Z' }
    ] as BranchOfflineLeaseKeyDto[];
    const onFeedback = mock(() => undefined);
    wrap(<OfflineKeysSection backend={backend} canManage onFeedback={onFeedback} />);

    expect(await screen.findByText('desk-aaa')).toBeInTheDocument();
    expect(screen.getByText('desk-old')).toBeInTheDocument();
    expect(listKeys).toHaveBeenCalledWith('branch-a');
    // Отозвать можно только действующий.
    const revokeButtons = screen.getAllByRole('button', { name: 'Отозвать' });
    expect(revokeButtons).toHaveLength(1);

    fireEvent.click(revokeButtons[0]);
    expect(revokeKey).not.toHaveBeenCalled();
    // Подтверждение: вторая кнопка «Отозвать», в окне вопроса.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Отозвать' })).toHaveLength(2));
    fireEvent.click(screen.getAllByRole('button', { name: 'Отозвать' })[1]);

    await waitFor(() => expect(revokeKey).toHaveBeenCalledWith('branch-a', 'desk-aaa'));
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Отозвать' })).toHaveLength(0));
  });

  it('без права управлять настройками филиала раздела нет', () => {
    const { container } = wrap(<OfflineKeysSection backend={backend} canManage={false} onFeedback={() => undefined} />);

    expect(container.querySelector('.mgmt-drawer-section')).toBeNull();
  });

  it('нет ключей — сказано, когда он появится', async () => {
    keys = [];
    wrap(<OfflineKeysSection backend={backend} canManage onFeedback={() => undefined} />);

    expect(await screen.findByText('Ключей нет')).toBeInTheDocument();
  });
});
