import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from '@afk4/ui/react';
import type { OperatorBackendContext } from '../../../operatorTypes';
import { OfflineKeysSection } from './OfflineKeysSection';

afterEach(() => cleanup());

const backend = {
  branchId: 'branch-a',
  config: { platformBaseUrl: 'https://platform.test/', currencyCode: 'TJS', organizationId: 'org-1', branchId: 'branch-a' },
  session: { staffUserId: 'staff-1', organizationId: 'org-1', accessToken: 'token', permissions: [] }
} as unknown as OperatorBackendContext;

const wrap = (ui: React.ReactNode) => render(<I18nProvider initialLocale="ru"><ToastProvider>{ui}</ToastProvider></I18nProvider>);

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

// Находка аудита 28: сервер умел отдавать и отзывать ключи стоек, а в Панели не было ни списка, ни кнопки.
describe('ключи офлайн-кассы', () => {
  it('показывает ключи филиала и отзывает действующий после подтверждения', async () => {
    const calls: string[] = [];
    let revoked = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url.replace('https://platform.test', '')}`);
      if (init?.method === 'DELETE') {
        revoked = true;
        return new Response(null, { status: 204 });
      }
      return json([
        { keyId: 'desk-aaa', registeredByStaffUserId: 'staff-1', registeredAtUtc: '2026-12-01T10:00:00Z', revokedAtUtc: revoked ? '2026-12-12T09:00:00Z' : null },
        { keyId: 'desk-old', registeredByStaffUserId: 'staff-1', registeredAtUtc: '2026-11-01T10:00:00Z', revokedAtUtc: '2026-11-20T10:00:00Z' }
      ]);
    }) as unknown as typeof fetch;
    const onFeedback = mock(() => undefined);
    try {
      wrap(<OfflineKeysSection backend={backend} canManage onFeedback={onFeedback} />);

      expect(await screen.findByText('desk-aaa')).toBeInTheDocument();
      expect(screen.getByText('desk-old')).toBeInTheDocument();
      // Отозвать можно только действующий.
      const revokeButtons = screen.getAllByRole('button', { name: 'Отозвать' });
      expect(revokeButtons).toHaveLength(1);

      fireEvent.click(revokeButtons[0]);
      expect(calls.some((call) => call.startsWith('DELETE'))).toBe(false);
      // Подтверждение: вторая кнопка «Отозвать», в окне вопроса.
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Отозвать' })).toHaveLength(2));
      fireEvent.click(screen.getAllByRole('button', { name: 'Отозвать' })[1]);

      await waitFor(() => expect(calls).toContain('DELETE /api/organizations/org-1/branches/branch-a/offline-lease-keys/desk-aaa'));
      await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Отозвать' })).toHaveLength(0));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('без права управлять настройками филиала раздела нет', () => {
    const { container } = wrap(<OfflineKeysSection backend={backend} canManage={false} onFeedback={() => undefined} />);

    expect(container.querySelector('.mgmt-drawer-section')).toBeNull();
  });

  it('нет ключей — сказано, когда он появится', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => json([])) as unknown as typeof fetch;
    try {
      wrap(<OfflineKeysSection backend={backend} canManage onFeedback={() => undefined} />);

      expect(await screen.findByText('Ключей нет')).toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
