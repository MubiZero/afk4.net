import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from '@afk4/ui/react';
import { createMockSession, devMockFetch } from '../devMockBackend';
import { CashWorkspace } from './CashWorkspace';

const realFetch = globalThis.fetch;
beforeAll(() => { globalThis.fetch = devMockFetch as typeof fetch; });
afterAll(() => { globalThis.fetch = realFetch; });
afterEach(cleanup);

// Шапка «Кассы» показывает деньги смены на любой вкладке: после оплаты они обязаны измениться там же,
// а не после ухода из раздела и обратно.
describe('CashWorkspace · деньги в шапке после продажи', () => {
  it('перечитывает кассу и выручку, когда чек оплачен', async () => {
    const session = createMockSession() as never as { activeBranchId: string };
    const backend = { config: { platformBaseUrl: 'https://platform.test', currencyCode: 'TJS' }, session, branchId: session.activeBranchId } as never;
    render(
      <I18nProvider initialLocale="ru">
        <ToastProvider>
          <CashWorkspace backend={backend} currencyCode="TJS" session={session as never} />
        </ToastProvider>
      </I18nProvider>
    );
    const header = () => (document.querySelector('.cash-screen')?.textContent ?? '').replace(/\s+/g, ' ');
    // Деньги учебного клуба общие на весь прогон: ждём не число, а прирост на цену колы.
    const drawer = () => Number(/В кассе([\d ,]+) с\./.exec(header())?.[1]?.replace(/ /g, '').replace(',', '.') ?? NaN);
    await waitFor(() => expect(drawer()).toBeGreaterThan(0));
    const before = drawer();

    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Принять 12/ }));

    await waitFor(() => expect(drawer()).toBe(before + 12));
  });
});
