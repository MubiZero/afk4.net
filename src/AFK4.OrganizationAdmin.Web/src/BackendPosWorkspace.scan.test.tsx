import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from './operatorToast';

// bun's mock.module is not hoisted above static imports — register before importing the component.
// Мокаем createAuthenticatedOperatorClients, чтобы отдать каталог с barcodes без сети.
const getCatalog = mock(async () => ([
  {
    productId: 'p1',
    name: 'Cola',
    sku: 'SKU-1',
    categoryId: 'c1',
    stockOnHand: 10,
    barcodes: ['111'],
    price: { currencyCode: 'TJS', minorUnits: 1200 }
  },
  {
    productId: 'p2',
    name: 'Water',
    sku: 'SKU-2',
    categoryId: 'c1',
    stockOnHand: 5,
    barcodes: ['222'],
    price: { currencyCode: 'TJS', minorUnits: 600 }
  }
]));
const getCurrentShift = mock(async () => ({ shiftId: 'shift-1' }));
// Имя категории стойка берёт из справочника филиала, а не из товара: у PosProductDto такого поля нет.
const listProductCategories = mock(async () => ([
  { categoryId: 'c1', name: 'Напитки', isActive: true, sortOrder: 0 }
]));

const actualHelpers = await import('./operatorHelpers');
mock.module('./operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    pos: { getCatalog, createSale: mock(async () => ({})), settleSale: mock(async () => ({})) },
    shifts: { getCurrentShift },
    settings: { listProductCategories },
    players: { searchPlayers: mock(async () => []) }
  })
}));

const { BackendPosWorkspace } = await import('./BackendPosWorkspace');

// Restore the real helpers after this file finishes to avoid leaking into App.test.tsx.
afterAll(() => {
  mock.module('./operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('./operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: { accessToken: 't', organizationId: 'org', permissions: [] },
  branchId: 'b1'
};

function renderPos() {
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <BackendPosWorkspace currencyCode="TJS" backend={backend as never} embedded />
      </ToastProvider>
    </I18nProvider>
  );
}

// Отправляем символы быстро (gap≈0 < 50ms) — feedScanner детектирует как сканер.
// act() оборачивает диспатч, чтобы React обработал все setState-обновления синхронно.
function scan(code: string) {
  act(() => {
    for (const ch of code) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

describe('BackendPosWorkspace — barcode scanner', () => {
  afterEach(() => {
    cleanup();
    mock.restore();
    getCatalog.mockClear();
  });

  it('бейдж «Сканер активен» отображается в метриках каталога', async () => {
    renderPos();
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());
    expect(screen.getByLabelText('Сканер активен')).toBeInTheDocument();
  });

  it('скан известного штриха кладёт товар в чек', async () => {
    renderPos();
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());
    // Ждём рендер каталога (товар в каталоге)
    await waitFor(() => expect(screen.getAllByText('Cola').length).toBeGreaterThan(0));

    scan('111');

    // Тост подтверждения
    await waitFor(() => screen.getByText('Добавлено в чек: Cola'));
    // Cola присутствует как в каталоге, так и в корзине
    expect(screen.getAllByText('Cola').length).toBeGreaterThanOrEqual(2);
  });

  it('скан неизвестного штриха показывает тост «Штрих-код не привязан»', async () => {
    renderPos();
    // Ждём загрузки каталога (2 товара в каталоге)
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByText('Cola').length).toBeGreaterThan(0));

    scan('999');

    await waitFor(() => screen.getByText('Штрих-код не привязан'));
  });

  it('скан одного штриха дважды увеличивает quantity до 2', async () => {
    renderPos();
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());
    // Ждём каталога: Cola должна быть в каталоге
    await waitFor(() => expect(screen.getAllByText('Cola').length).toBeGreaterThan(0));

    // Чек после загрузки каталога пуст, так что счёт идёт с нуля: первый скан кладёт позицию,
    // второй наращивает количество той же строки, а не добавляет вторую.
    scan('111');
    await waitFor(() => screen.getByText('1 шт.'));

    scan('111');
    await waitFor(() => screen.getByText('2 шт.'));
  });
});
