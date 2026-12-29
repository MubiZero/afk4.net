import { render, screen } from '@testing-library/react';
import { it, expect, mock } from 'bun:test';
import { I18nProvider } from '@/i18n/I18nProvider';
import { OrganizationHealthSection } from './OrganizationHealthSection';
import type { OrganizationHealth } from '@/api/types';

const health: OrganizationHealth = {
  organizationId: 'o1', status: 'active', branchCount: 3, deviceCount: 12,
  activeStaffUserCount: 5, latestStaffSignInAtUtc: '2026-05-01T00:00:00Z',
  latestMigration: '20260501_Init', recentErrorCount: 1,
  recentErrors: [{ createdAtUtc: '2026-05-02T00:00:00Z', source: 'auth', action: 'sign_in', outcome: 'denied' }]
};

it('renders health metrics and the recent-errors row', async () => {
  const client = { getHealth: mock().mockResolvedValue(health) };
  render(<I18nProvider><OrganizationHealthSection client={client} organizationId="o1" /></I18nProvider>);
  expect(await screen.findByRole('table')).toBeInTheDocument();

  // Внутренняя телеметрия не место на бизнес-экране: имя миграции БД и сырой статус читаются
  // как случайный мусор и подрывают доверие к остальным цифрам.
  expect(screen.queryByText('20260501_Init')).toBeNull();
  expect(screen.queryByText('active')).toBeNull();
});

// «У клуба всё проходит» про отключённый клуб было неправдой.
it('says the club is suspended instead of a calm empty list', async () => {
  const client = { getHealth: mock().mockResolvedValue({ ...health, status: 'suspended', recentErrorCount: 0, recentErrors: [] }) };
  render(<I18nProvider><OrganizationHealthSection client={client} organizationId="o1" /></I18nProvider>);
  expect(await screen.findByText('Клуб приостановлен: новые действия сервер не принимает.')).toBeInTheDocument();
  expect(screen.queryByText(/у клуба всё проходит/)).toBeNull();
});

it('shows an error state with a retry button', async () => {
  const client = { getHealth: mock().mockRejectedValue(new Error('boom')) };
  render(<I18nProvider><OrganizationHealthSection client={client} organizationId="o1" /></I18nProvider>);
  expect(await screen.findByText('Повторить')).toBeInTheDocument();
});
