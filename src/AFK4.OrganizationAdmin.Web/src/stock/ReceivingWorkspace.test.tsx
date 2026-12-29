import { describe, it, expect, mock, afterEach, afterAll } from 'bun:test';
import { StrictMode } from 'react';
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from '@afk4/ui/react';

const getCatalog = mock(async () => ([
  { productId: 'p1', name: 'Cola 0.5', sku: 'COLA-05', trackStock: true, stockOnHand: 12, reorderThreshold: 6, avgCostMinorUnits: 400, barcodes: ['111'], price: { currencyCode: 'TJS', minorUnits: 1000 } },
  { productId: 'p2', name: 'Чипсы Lays', sku: 'CHIPS-LAYS', trackStock: true, stockOnHand: 3, reorderThreshold: 5, avgCostMinorUnits: 600, barcodes: ['222'], price: { currencyCode: 'TJS', minorUnits: 1200 } },
  { productId: 'p3', name: 'Время-услуга', sku: 'TIME', trackStock: false, stockOnHand: 0, reorderThreshold: 0, avgCostMinorUnits: 0, barcodes: [], price: { currencyCode: 'TJS', minorUnits: 0 } },
]));
const createStockMovement = mock(async (_branchId: string, _request: Record<string, unknown>) => ({ stockMovementId: 'm1' }));
const actual = (globalThis as Record<string, unknown>).__afk4RealOperatorHelpers as Record<string, unknown>;
mock.module('../operatorHelpers', () => ({ ...actual, createAuthenticatedOperatorClients: () => ({ pos: { getCatalog }, inventory: { createStockMovement } }) }));

const { ReceivingWorkspace } = await import('./ReceivingWorkspace');
const { clearStockDrafts } = await import('./stockDrafts');

const backend = { config: { platformBaseUrl: 'http://x' }, session: { accessToken: 't', organizationId: 'o' }, branchId: 'b' } as never;
const session = { permissions: ['organization.inventory.view', 'organization.inventory.stock.manage'], organizationId: 'o' } as never;

const view = (props: Record<string, unknown> = {}) =>
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <ReceivingWorkspace backend={backend} currencyCode="TJS" session={session} preload={null} onConsumePreload={() => {}} {...props} />
      </ToastProvider>
    </I18nProvider>
  );

// Симулируем HID-сканер: символы приходят мгновенно (gap≈0 < 50ms), завершаются Enter.
function scan(code: string) {
  act(() => {
    for (const ch of code) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

afterEach(() => { createStockMovement.mockClear(); getCatalog.mockClear(); cleanup(); clearStockDrafts(); });
afterAll(() => { mock.restore(); mock.module('../operatorHelpers', () => actual); });

describe('ReceivingWorkspace', () => {
  it('поиск добавляет товар строкой с преподставленной себестоимостью (avgCost)', async () => {
    view();
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    // строка появилась; себестоимость преподставлена 4.00 (400 minor)
    const lines = await screen.findByLabelText('Позиции прихода');
    expect(within(lines).getByText('Cola 0.5')).toBeInTheDocument();
    const costInput = within(lines).getByLabelText('Себестоимость ед.') as HTMLInputElement;
    expect(costInput.value).toBe('4');
  });

  it('ввод себестоимости под React.StrictMode не падает (event читается синхронно, не в updater)', async () => {
    render(
      <StrictMode>
        <I18nProvider initialLocale="ru">
          <ToastProvider>
            <ReceivingWorkspace backend={backend} currencyCode="TJS" session={session} preload={null} onConsumePreload={() => {}} />
          </ToastProvider>
        </I18nProvider>
      </StrictMode>
    );
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    const lines = await screen.findByLabelText('Позиции прихода');
    const costInput = within(lines).getByLabelText('Себестоимость ед.') as HTMLInputElement;
    fireEvent.change(costInput, { target: { value: '5' } });
    expect(costInput.value).toBe('5');
  });

  it('товары без учёта остатка (trackStock=false) в поиск не попадают', async () => {
    view();
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'врем' } });
    expect(await screen.findByText('Товары не найдены')).toBeInTheDocument();
  });

  it('повторное добавление того же товара → +1 к количеству, не новая строка', async () => {
    view();
    const input = await screen.findByLabelText('Добавить товар');
    fireEvent.change(input, { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.change(input, { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    const lines = screen.getByLabelText('Позиции прихода');
    const qty = within(lines).getByLabelText('Кол-во') as HTMLInputElement;
    expect(qty.value).toBe('2');
  });

  it('preload добавляет товар при загрузке и зовёт onConsumePreload', async () => {
    const onConsumePreload = mock(() => {});
    view({ preload: { productId: 'p2' }, onConsumePreload });
    expect(await screen.findByText('Чипсы Lays')).toBeInTheDocument();
    expect(onConsumePreload).toHaveBeenCalled();
  });

  it('«Провести» шлёт по purchase-движению на строку и очищает накладную', async () => {
    view();
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Провести приёмку' }));
    await waitFor(() => expect(createStockMovement).toHaveBeenCalledTimes(1));
    const [, req] = createStockMovement.mock.calls[0];
    expect(req).toMatchObject({ productId: 'p1', movementType: 'purchase', quantityDelta: 1 });
    expect(req.unitCost).toMatchObject({ currencyCode: 'TJS', minorUnits: 400 });
    // успех: накладная очищена
    expect(await screen.findByText('Накладная пуста')).toBeInTheDocument();
  });

  it('частичный сбой оставляет непроведённые строки', async () => {
    // p1 успех, p2 — падение
    createStockMovement.mockImplementation(async (_branchId: string, request: Record<string, unknown>) => {
      if (request.productId === 'p2') throw new Error('boom');
      return { stockMovementId: 'ok' };
    });
    view();
    const input = await screen.findByLabelText('Добавить товар');
    fireEvent.change(input, { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.change(input, { target: { value: 'чипсы' } });
    fireEvent.click(await screen.findByRole('button', { name: /Чипсы Lays/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Провести приёмку' }));
    // p1 ушёл, p2 остался строкой; показано предупреждение
    await waitFor(() => expect(screen.getByText(/Проведено 1 из 2/)).toBeInTheDocument());
    const lines = screen.getByLabelText('Позиции прихода');
    expect(within(lines).queryByText('Cola 0.5')).not.toBeInTheDocument();
    expect(within(lines).getByText('Чипсы Lays')).toBeInTheDocument();
  });

  it('без права управления — экран отказа', () => {
    render(<I18nProvider initialLocale="ru"><ToastProvider><ReceivingWorkspace backend={backend} currencyCode="TJS" session={{ permissions: ['organization.inventory.view'], organizationId: 'o' } as never} preload={null} onConsumePreload={() => {}} /></ToastProvider></I18nProvider>);
    expect(screen.getByText('Недостаточно прав для приёмки')).toBeInTheDocument();
  });

  it('каталог без учётных товаров → пустое состояние «нет товаров с учётом остатка»', async () => {
    getCatalog.mockImplementationOnce(async () => ([
      { productId: 'x1', name: 'Время-услуга', sku: 'TIME', trackStock: false, stockOnHand: 0, reorderThreshold: 0, avgCostMinorUnits: 0, barcodes: [], price: { currencyCode: 'TJS', minorUnits: 0 } },
    ]));
    view();
    expect(await screen.findByText('Нет товаров с учётом остатка')).toBeInTheDocument();
    // «Добавьте товары сверху» звало бы к поиску, в котором ничего нет: называем, где учёт включают.
    expect(screen.getByText('Здесь считаются товары с включённым «Учётом остатков». Его включают в карточке товара: Управление → Товары.')).toBeInTheDocument();
  });

  it('пустая накладная говорит, откуда берутся строки', async () => {
    view();
    expect(await screen.findByText('Найдите товар в поиске выше, он встанет строкой накладной.')).toBeInTheDocument();
  });

  it('бейдж «Сканер активен» отображается в полосе добавления товара', async () => {
    view();
    // Дождаться завершения загрузки каталога
    await screen.findByLabelText('Добавить товар');
    expect(screen.getByLabelText('Сканер активен')).toBeInTheDocument();
  });

  it('скан известного штриха добавляет строку прихода (qty=1)', async () => {
    view();
    await screen.findByLabelText('Добавить товар');
    // Убедимся, что каталог загрузился — Cola должна быть trackedCatalog
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());

    scan('111');

    const lines = await screen.findByLabelText('Позиции прихода');
    expect(within(lines).getByText('Cola 0.5')).toBeInTheDocument();
    const qty = within(lines).getByLabelText('Кол-во') as HTMLInputElement;
    expect(qty.value).toBe('1');
  });

  it('скан того же штриха повторно увеличивает qty до 2 (addOrAccumulate)', async () => {
    view();
    await screen.findByLabelText('Добавить товар');
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());

    scan('111');
    await screen.findByLabelText('Позиции прихода');

    scan('111');

    const lines = screen.getByLabelText('Позиции прихода');
    const qty = within(lines).getByLabelText('Кол-во') as HTMLInputElement;
    await waitFor(() => expect(qty.value).toBe('2'));
  });

  it('скан неизвестного штриха показывает тост, строк не добавляет', async () => {
    view();
    await screen.findByLabelText('Добавить товар');
    await waitFor(() => expect(getCatalog).toHaveBeenCalled());

    scan('999');

    await waitFor(() => expect(screen.getByText('Штрих-код не привязан')).toBeInTheDocument());
    // Накладная пуста — пустое сообщение присутствует
    expect(screen.getByText('Накладная пуста')).toBeInTheDocument();
  });
});

// Администратора позвали за стойку, он ушёл на Карту и вернулся: накладная из двадцати позиций не пропадает.
describe('ReceivingWorkspace: черновик накладной', () => {
  it('переживает уход с экрана и возврат', async () => {
    const first = view();
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.change(screen.getByLabelText('Поставщик'), { target: { value: 'Барака' } });
    first.unmount();

    view();
    const lines = await screen.findByLabelText('Позиции прихода');
    expect(within(lines).getByText('Cola 0.5')).toBeInTheDocument();
    expect(screen.getByLabelText('Поставщик')).toHaveValue('Барака');
  });

  it('проведённое, пока экран был закрыт, в накладную не возвращается', async () => {
    let release = () => {};
    createStockMovement.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ stockMovementId: 'm1' }); }));
    const first = view();
    fireEvent.change(await screen.findByLabelText('Добавить товар'), { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Провести приёмку' }));
    first.unmount();

    view();
    // Пока проведение идёт, второй раз провести нельзя.
    expect(await screen.findByRole('button', { name: 'Проведение…' })).toBeDisabled();
    await act(async () => { release(); });
    await waitFor(() => expect(within(screen.getByLabelText('Позиции прихода')).queryByText('Cola 0.5')).toBeNull());
    expect(createStockMovement).toHaveBeenCalledTimes(1);
  });
});

describe('ReceivingWorkspace: добавление во время проведения', () => {
  it('не открывает вторую отправку той же накладной', async () => {
    let release = () => {};
    createStockMovement.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ stockMovementId: 'm1' }); }));
    view();
    const search = await screen.findByLabelText('Добавить товар');
    fireEvent.change(search, { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Провести приёмку' }));
    fireEvent.change(search, { target: { value: 'cola' } });
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5 COLA/ }));
    expect(screen.getByRole('button', { name: 'Проведение…' })).toBeDisabled();
    await act(async () => { release(); });
  });
});

describe('ReceivingWorkspace: отказ загрузки', () => {
  it('предлагает повторить', async () => {
    getCatalog.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByLabelText('Добавить товар')).toBeInTheDocument();
  });
});
