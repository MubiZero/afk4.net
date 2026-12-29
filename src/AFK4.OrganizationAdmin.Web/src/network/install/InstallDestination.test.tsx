import { afterAll, describe, it, expect, mock, afterEach } from 'bun:test';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';

afterEach(() => cleanup());

mock.module('../../operatorHelpers', () => ({
  createAuthenticatedOperatorClients: () => ({
    orgBranches: { getOwnerBranches: mock(async () => [{ branchId: 'b1', name: 'Центр' }]) },
    installCodes: { list: mock(async () => []), issue: mock(), revoke: mock() }
  })
}));

function backend(setupInstallerUrl?: string) {
  return { config: { platformBaseUrl: 'x', currencyCode: 'TJS', setupInstallerUrl }, session: { organizationId: 'org', accessToken: 't' }, branchId: 'b1' };
}

afterAll(() => {
  mock.module('../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

describe('InstallDestination', () => {
  it('enables download when url is configured', async () => {
    const { InstallDestination } = await import('./InstallDestination');
    render(<I18nProvider initialLocale="ru"><InstallDestination backend={backend('https://dl/afk4.exe') as never} /></I18nProvider>);
    const link = await screen.findByRole('link', { name: /скач/i });
    expect(link).toHaveAttribute('href', 'https://dl/afk4.exe');
  });

  // Сборка без VITE_SETUP_INSTALLER_URL: владельцу нужен адрес, а не «получите у IT».
  it('points to the public download page in the browser when url is missing', async () => {
    const { InstallDestination } = await import('./InstallDestination');
    const web = backend(undefined);
    render(<I18nProvider initialLocale="ru"><InstallDestination backend={{ ...web, config: { ...web.config, shellMode: 'web' } } as never} /></I18nProvider>);
    const link = await screen.findByRole('link', { name: /страницу загрузки/i });
    expect(link).toHaveAttribute('href', 'https://afk4.net/download.html');
    expect(link).toHaveAttribute('target', '_blank');
  });

  // Окно Windows внешние ссылки блокирует: кнопка там была бы мёртвой.
  it('shows only the address inside the Windows app', async () => {
    const { InstallDestination } = await import('./InstallDestination');
    render(<I18nProvider initialLocale="ru"><InstallDestination backend={backend(undefined) as never} /></I18nProvider>);
    await waitFor(() => expect(screen.getByText(/afk4\.net\/download\.html/)).toBeInTheDocument());
    expect(screen.queryByRole('link')).toBeNull();
    // Один абзац про скачивание, а не два.
    expect(screen.queryByText(/запустите его на новом ПК/)).toBeNull();
  });
});
