import { StrictMode, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PanelI18nProvider } from './PanelI18nProvider';
import { loadPanelLocale } from './panelCatalog';
import { App } from './App';
import { DemoNarrowGate } from './demo/DemoNarrowGate';
import { loadIntlPolyfills } from '@afk4/formatting/intl-polyfills';
import { adoptLinkedLocale, readStoredLocale } from '@afk4/i18n';
import { postHostWindowTheme } from '@afk4/host-bridge';
import { ThemeProvider } from '@afk4/ui/react';
import { getOperatorConfig } from './operatorConfig';
import { redeemSupportTicket, writeSupportSession } from './support/supportSession';
import { SupportAccessErrorScreen } from './support/SupportAccessErrorScreen';
import { clearStoredSession } from './auth/staffSessionStore';
import '@afk4/tokens/tokens.css';
import './styles.css';

function mount(children: ReactElement): void {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PanelI18nProvider>
        <ThemeProvider storageKey="afk4.organization-admin.theme" onApply={postHostWindowTheme}>
          {children}
        </ThemeProvider>
      </PanelI18nProvider>
    </StrictMode>
  );
}

function render(): void {
  mount(import.meta.env.VITE_AFK4_DEMO === '1' ? <DemoNarrowGate><App /></DemoNarrowGate> : <App />);
}

// Support links land on /support-access?ticket=<one-shot ticket>. The ticket is a secret that only
// works once and only lives 60 seconds server-side, so: exchange it for a support session, store the
// session, and — success or failure — always strip it from the address bar so it can't linger in
// browser history or the tab title. Returns false when the caller should render the error screen
// instead of the app (redeem failed, so there's neither a staff session nor a support session yet).
async function acceptSupportTicketIfPresent(): Promise<boolean> {
  if (window.location.pathname !== '/support-access') {
    return true;
  }

  const ticket = new URLSearchParams(window.location.search).get('ticket');
  if (!ticket) {
    window.history.replaceState(null, '', '/');
    return true;
  }

  try {
    const session = await redeemSupportTicket(getOperatorConfig().platformBaseUrl, ticket);
    // A support session replaces a staff login in this tab, not layers on top of it — the
    // transport already prefers the support grant header unconditionally, but leaving a stale
    // staff session in storage would let it silently take over again the moment the support
    // session is cleared/expires, well past whatever the support visit was scoped for.
    clearStoredSession();
    writeSupportSession(session);
    return true;
  } catch {
    return false;
  } finally {
    window.history.replaceState(null, '', '/');
  }
}

async function start(): Promise<void> {
  adoptLinkedLocale();
  // Строки активного языка ждём до первого кадра, как полифилы: экран не должен мигать ключами.
  await Promise.all([loadIntlPolyfills(), loadPanelLocale(readStoredLocale()).catch(() => undefined)]);
  const ticketAccepted = await acceptSupportTicketIfPresent();
  if (!ticketAccepted) {
    mount(<SupportAccessErrorScreen />);
    return;
  }

  render();
}

// In a plain-browser dev run the native WebView2 host bridge is absent, so install the dev-only
// stub before mounting. The dynamic import is gated on import.meta.env.DEV, so Vite drops both the
// branch and the module from the production build — the stub never ships in the MSI.
// Публичное демо (`bun run build:demo`) — тот же учебный бэкенд, что в превью, но в собранном виде.
// Флаг сборки подставляется константой: боевая сборка без него ветку и модуль выбрасывает.
if (import.meta.env.DEV || import.meta.env.VITE_AFK4_DEMO === '1') {
  void import('./devHostBridge').then(({ installDevHostBridge }) => {
    installDevHostBridge();
    void start();
  });
} else {
  void start();
}
