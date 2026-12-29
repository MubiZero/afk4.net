import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { chooseOption } from '@afk4/ui/react/testing';
import { permissionNames } from '../../operatorPermissions';
import type { PosProductDto } from '../../operatorApiClients';
import { ToastProvider } from '@afk4/ui/react';
import { useState } from 'react';

const createProductCategory = mock(async () => ({ categoryId: 'cat-new' }));
const createProduct = mock(async () => ({
  productId: 'p-new',
  categoryId: 'cat-new',
  name: 'Chips',
  sku: 'CHIPS-01',
  price: { currencyCode: 'TJS', minorUnits: 500 },
  trackStock: true,
  isActive: true
}));
const updateProduct = mock(async () => ({ productId: 'p1' }));
const listProductCategories = mock(async () => [] as unknown[]);
const updateProductCategory = mock(async () => ({ categoryId: 'cat-new', name: 'Бар' }));
const reorderProductCategories = mock(async () => ([]));
const getProductBarcodes = mock(async () => []);

const actualHelpers = await import('../../operatorHelpers');
mock.module('../../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    settings: { createProductCategory, createProduct, updateProduct, getProductBarcodes, listProductCategories, updateProductCategory, reorderProductCategories }
  })
}));

const { GoodsDestination } = await import('./GoodsDestination');

afterAll(() => {
  mock.module('../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  createProductCategory.mockClear();
  createProduct.mockClear();
  updateProduct.mockClear();
  getProductBarcodes.mockClear();
  listProductCategories.mockClear();
  updateProductCategory.mockClear();
  reorderProductCategories.mockClear();
});

const wrap = (ui: React.ReactNode) =>
  render(<I18nProvider initialLocale="ru"><ToastProvider>{ui}</ToastProvider></I18nProvider>);

const session = (perms: string[]) => ({ permissions: perms, organizationId: 'o1', displayName: 'x' }) as never;

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: { accessToken: 't', organizationId: 'o1', permissions: [permissionNames.managePosCatalog] },
  branchId: 'b1'
} as never;

const productId = '11111111-1111-1111-1111-111111111111';

const cola: PosProductDto = {
  productId,
  categoryId: 'cat1',
  name: 'Cola 0.5',
  sku: 'COLA-05',
  price: { currencyCode: 'TJS', minorUnits: 1000 },
  trackStock: true,
  allowNegativeStock: false,
  availableInShell: false,
  isActive: true,
  stockOnHand: 5
} as never;

const manyProducts: PosProductDto[] = Array.from({ length: 12 }, (_, index) => ({
  productId: `p${index + 1}`,
  categoryId: 'cat1',
  name: `Product ${index + 1}`,
  sku: `SKU-${index + 1}`,
  price: { currencyCode: 'TJS', minorUnits: 100 },
  trackStock: true,
  isActive: true,
  stockOnHand: 1
} as never));

describe('GoodsDestination', () => {
  it('renders the ManagementScreen title and subtitle', () => {
    const { container } = wrap(
      <GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[]} />
    );

    // Шапка раздела — одно название, без мелкой строки-пояснения над ним (решение владельца 29.09).
    expect(container.querySelector('.ui-section-header h1')?.textContent).toBe('Товары');
  });

  it('renders the catalog passed in from ManagementWorkspace state', () => {
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.getByText('Cola 0.5')).toBeTruthy();
  });

  // Имени категории у товара нет — без справочника экран честно показывает заглушку с началом
  // идентификатора, а не выдуманное имя.
  it('renders the product category placeholder when the directory is unavailable', () => {
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.getByText('Категория')).toBeTruthy();
    expect(screen.getByText('Категория cat1')).toBeTruthy();
  });

  it('renders the whole catalog beyond 8 items — the old settings-section cap is gone', () => {
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={manyProducts} />);
    for (const product of manyProducts) {
      expect(screen.getByText(product.name)).toBeTruthy();
    }
  });

  it('does not render the stock-movement control — that lives in Склад now', () => {
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.queryByRole('button', { name: 'Записать движение' })).toBeNull();
  });

  it('renders the price via the neutral Money primitive, not amber', () => {
    const { container } = wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} />);
    const priceEl = container.querySelector('.ui-money');
    expect(priceEl).toBeTruthy();
    expect(priceEl!.textContent).toContain('10');
    expect(priceEl!.className).toBe('ui-money');
  });

  it('calls onDirtyChange(false) on mount since the section saves per-action', () => {
    const onDirtyChange = mock(() => {});
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[]} onDirtyChange={onDirtyChange} />);
    expect(onDirtyChange).toHaveBeenCalledWith(false);
  });

  // Категории и каталог — два списка одного вида, и заглушка повторяет оба; каталог в шесть
  // колонок, без права на каталог — без меню строки.
  it('shows the categories list and a six-column catalog table as its loading shape', async () => {
    const { container } = wrap(
      <GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} loadStatus="loading" />
    );
    await waitFor(() => expect(container.querySelector('[data-skeleton="table"]')).toBeTruthy());
    expect(container.querySelectorAll('[data-skeleton="table"]')).toHaveLength(2);
    expect(container.querySelectorAll('.mgmt-master-detail [data-skeleton="table"] .ctable-head > span')).toHaveLength(6);
    expect(screen.queryByText('Cola 0.5')).toBeNull();
  });

  it('shows the concrete error detail and retries via onRetry when loadStatus is failed', () => {
    const onRetry = mock(() => {});
    wrap(
      <GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} loadStatus="failed" failure={{ title: '', detail: 'boom', retryCanHelp: true }} onRetry={onRetry} />
    );
    expect(screen.getByText('boom')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('clicking a row opens the drawer with the product form and the embedded barcodes widget', async () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));

    expect(screen.getByRole('textbox', { name: 'Товар' })).toHaveValue('Cola 0.5');
    expect(screen.getByRole('textbox', { name: 'Артикул' })).toHaveValue('COLA-05');
    await waitFor(() => expect(getProductBarcodes).toHaveBeenCalledWith('b1', productId));
    expect(await screen.findByText('Штрих-коды')).toBeTruthy();
  });

  // «Доступно в оболочке игрока» решает, увидит ли товар игрок на своём ПК — флаг обязан
  // доезжать до сервера и подниматься из карточки товара (покрытие перенесено сюда с мёртвого
  // экрана настроек, который этот же редактор когда-то хостил).
  it('поднимает флаг «доступно в оболочке игрока» из товара и шлёт его при сохранении', async () => {
    const inShell = { ...cola, availableInShell: true } as PosProductDto;
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[inShell]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));

    const checkbox = await screen.findByLabelText('Доступно в оболочке игрока');
    expect((checkbox as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith(
      'b1',
      productId,
      expect.objectContaining({ availableInShell: true })
    ));
  });

  it('снятый флаг «доступно в оболочке игрока» тоже доезжает до сервера', async () => {
    const inShell = { ...cola, availableInShell: true } as PosProductDto;
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[inShell]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));

    fireEvent.click(await screen.findByLabelText('Доступно в оболочке игрока'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith(
      'b1',
      productId,
      expect.objectContaining({ availableInShell: false })
    ));
  });

  it('отметка «на экране ПК» доезжает до сервера вместе с фото товара', async () => {
    const withPhoto = { ...cola, imageUrl: 'https://media.example/cola.webp' } as PosProductDto;
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[withPhoto]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));

    fireEvent.click(await screen.findByLabelText('Выделить на экране ПК'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({
      featuredOnPcs: true,
      imageUrl: 'https://media.example/cola.webp'
    })));
  });

  // Снятие и возврат шлют тело товара целиком: забытое поле стёрло бы фото и отметку витрины.
  it('возврат в продажу не стирает фото и отметку витрины', async () => {
    const featured = { ...cola, isActive: false, featuredOnPcs: true, imageUrl: 'https://media.example/cola.webp' } as PosProductDto;
    const { container } = wrap(
      <GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[featured]} />
    );
    fireEvent.click(within(container).getAllByRole('button', { name: 'Действия' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Вернуть в продажу' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({
      isActive: true,
      featuredOnPcs: true,
      imageUrl: 'https://media.example/cola.webp'
    })));
  });

  it('hides the "+ Товар" primary action and row menu without canManagePosCatalog', () => {
    wrap(<GoodsDestination backend={null} session={session([])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.queryByRole('button', { name: '+ Товар' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Действия' })).toBeNull();
  });

  it('shows a create-first-product empty state when there are no products', () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[]} />);
    expect(screen.getByText('Нет товаров')).toBeTruthy();
  });

  // У пустого каталога кнопка создания одна — в шапке раздела, прямо над пустым состоянием; вторая
  // такая же в самом пустом состоянии её только повторяла. Заголовков колонок над пустотой нет.
  it('the empty catalog has a single create button — in the section header', () => {
    const { container } = wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[]} />);
    expect(container.querySelector('.mgmt-master-detail .empty-state button')).toBeNull();
    expect(container.querySelector('.mgmt-master-detail .ctable-head')).toBeNull();
    expect(screen.getAllByRole('button', { name: '+ Товар' })).toHaveLength(1);
    fireEvent.click(within(container.querySelector('.ui-section-header') as HTMLElement).getByRole('button', { name: '+ Товар' }));
    expect(screen.getByRole('dialog', { name: 'Новый товар' })).toBeTruthy();
  });

  // Раздел открыт и старшему смены — ради склада. Товары он не заводит: кнопки нет, но сказано,
  // кто заводит, вместо «добавьте первый товар», которое ему не выполнить.
  it('with stock rights only: no create button, and it says who adds products', () => {
    const { container } = wrap(<GoodsDestination backend={backend} session={session([permissionNames.manageInventoryStock])} currencyCode="TJS" catalog={[]} />);
    expect(container.querySelector('.empty-state button')).toBeNull();
    expect(screen.getByText('Это делает управляющий или владелец клуба.')).toBeTruthy();
  });

  it('"+ Товар" opens the create modal and submits createProductCategory then createProduct', async () => {
    const onCatalogChange = mock(() => {});
    wrap(
      <GoodsDestination
        backend={backend}
        session={session([permissionNames.managePosCatalog])}
        currencyCode="TJS"
        catalog={[cola]}
        onCatalogChange={onCatalogChange}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    expect(screen.getByRole('dialog', { name: 'Новый товар' })).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Новая категория' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Категория' }), { target: { value: 'Бар' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Товар' }), { target: { value: 'Chips' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Артикул' }), { target: { value: 'CHIPS-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Цена' }), { target: { value: '5.00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Создать товар' }));

    await waitFor(() => expect(createProductCategory).toHaveBeenCalledTimes(1));
    expect(createProductCategory).toHaveBeenCalledWith('b1', expect.objectContaining({ organizationId: 'o1', name: 'Бар' }));
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1));
    expect(createProduct).toHaveBeenCalledWith('b1', expect.objectContaining({
      organizationId: 'o1',
      categoryId: 'cat-new',
      name: 'Chips',
      sku: 'CHIPS-01',
      price: { currencyCode: 'TJS', minorUnits: 500 }
    }));
    await waitFor(() => expect(onCatalogChange).toHaveBeenCalledWith([cola, expect.objectContaining({ productId: 'p-new' })]));
  });

  it('reuses an existing category without creating a duplicate category', async () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Существующая категория' }));
    chooseOption(screen.getByRole('combobox', { name: 'Категория' }), 'Категория cat1');
    fireEvent.change(screen.getByRole('textbox', { name: 'Товар' }), { target: { value: 'Water' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Артикул' }), { target: { value: 'WATER-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Цена' }), { target: { value: '3.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать товар' }));

    await waitFor(() => expect(createProduct).toHaveBeenCalledWith('b1', expect.objectContaining({ categoryId: 'cat1' })));
    expect(createProductCategory).not.toHaveBeenCalled();
  });

  it('«5 шт» в остатке — отказ до создания товара, а не товар с нулём', async () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog, permissionNames.manageInventoryStock])} currencyCode="TJS" catalog={[cola]} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Существующая категория' }));
    chooseOption(screen.getByRole('combobox', { name: 'Категория' }), 'Категория cat1');
    fireEvent.change(screen.getByRole('textbox', { name: 'Товар' }), { target: { value: 'Water' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Артикул' }), { target: { value: 'WATER-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Цена' }), { target: { value: '3.00' } });
    fireEvent.change(screen.getByLabelText('Сколько сейчас на складе'), { target: { value: '5 шт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать товар' }));

    expect((await screen.findByRole('alert')).textContent).toContain('целое число');
    expect(screen.getByLabelText(/Сколько сейчас на складе/)).toHaveAttribute('aria-invalid', 'true');
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('allows changing a product category in the edit drawer', async () => {
    const snacks = { ...cola, productId: '22222222-2222-2222-2222-222222222222', categoryId: 'cat2', name: 'Chips' } as never;
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola, snacks]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));
    chooseOption(screen.getByRole('combobox', { name: 'Категория' }), 'Категория cat2');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({ categoryId: 'cat2' })));
  });

  it('delisting a product via the row menu asks for confirmation before calling updateProduct with isActive:false', async () => {
    const onReload = mock(async () => {});
    const { container } = wrap(
      <GoodsDestination
        backend={backend}
        session={session([permissionNames.managePosCatalog])}
        currencyCode="TJS"
        catalog={[cola]}
        onReload={onReload}
      />
    );
    fireEvent.click(within(container).getAllByRole('button', { name: 'Действия' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Снять с продажи' }));

    expect(updateProduct).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Снять с продажи' }));
    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({ isActive: false, name: 'Cola 0.5', sku: 'COLA-05' })));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it('an active product shows "Снять с продажи" but not "Вернуть в продажу" in the row menu', () => {
    const { container } = wrap(
      <GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />
    );
    fireEvent.click(within(container).getAllByRole('button', { name: 'Действия' })[0]);
    expect(screen.getByRole('menuitem', { name: 'Снять с продажи' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Вернуть в продажу' })).toBeNull();
  });

  it('a delisted product shows "Вернуть в продажу" in the row menu and re-lists it without confirmation', async () => {
    const delisted: PosProductDto = { ...cola, isActive: false } as never;
    const onReload = mock(async () => {});
    const { container } = wrap(
      <GoodsDestination
        backend={backend}
        session={session([permissionNames.managePosCatalog])}
        currencyCode="TJS"
        catalog={[delisted]}
        onReload={onReload}
      />
    );
    fireEvent.click(within(container).getAllByRole('button', { name: 'Действия' })[0]);
    expect(screen.queryByRole('menuitem', { name: 'Снять с продажи' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Вернуть в продажу' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({
      isActive: true,
      categoryId: 'cat1',
      name: 'Cola 0.5',
      sku: 'COLA-05',
      price: { currencyCode: 'TJS', minorUnits: 1000 }
    })));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it('saving an edit from the drawer keeps the product active and calls updateProduct', async () => {
    const onReload = mock(async () => {});
    wrap(
      <GoodsDestination
        backend={backend}
        session={session([permissionNames.managePosCatalog])}
        currencyCode="TJS"
        catalog={[cola]}
        onReload={onReload}
      />
    );
    fireEvent.click(screen.getByText('Cola 0.5'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Цена' }), { target: { value: '12.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateProduct).toHaveBeenCalledWith('b1', productId, expect.objectContaining({
      categoryId: 'cat1',
      price: { currencyCode: 'TJS', minorUnits: 1200 },
      isActive: true
    })));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });
});

// Переименования категории не существовало ни на сервере, ни в интерфейсе: опечатка, сделанная
// при заведении первого товара, оставалась в меню бара навсегда — завести заново и перевесить на
// новую категорию каждый товар по одному было единственным выходом.
// Категории — строки общего списка: переименовать и скрыть живут в «⋯» строки, на виду только стрелки
// порядка. Список категорий на экране первый, раньше каталога.
async function openCategoryMenu() {
  const list = (await screen.findByText('Категории')).closest('.mgmt-table') as HTMLElement;
  fireEvent.click((await within(list).findAllByRole('button', { name: 'Действия' }))[0]);
}

describe('GoodsDestination categories', () => {
  it('переименовывает категорию и перечитывает справочник', async () => {
    listProductCategories.mockImplementation(async () => [{ categoryId: 'cat1', name: 'Напитки', isActive: true, sortOrder: 0 }]);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    await openCategoryMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Переименовать' }));
    fireEvent.change(screen.getByLabelText('Новое название категории'), { target: { value: ' Напитки и соки ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    // Имя идёт без isActive: переименование не должно заодно менять видимость.
    await waitFor(() => expect(updateProductCategory).toHaveBeenCalledWith('b1', 'cat1', {
      organizationId: 'o1',
      name: 'Напитки и соки'
    }));
    // Справочник перечитывается: без этого переименованная категория осталась бы со старым именем
    // до перезагрузки страницы.
    await waitFor(() => expect(listProductCategories.mock.calls.length).toBeGreaterThan(1));
  });

  // В справочнике показывается то, что на сервере действительно есть. Категория, известная лишь по
  // товару, переименованию не подлежит, и кнопка рядом с ней обещала бы несуществующее.
  it('не предлагает переименовать категорию, которой нет в справочнике', async () => {
    listProductCategories.mockImplementation(async () => []);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    await screen.findByText('Категорий пока нет.');
    expect(screen.getByText('Первая заводится вместе с товаром.')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Переименовать' })).toBeNull();
  });

  // Удаления нет и не будет: скрытие убирает категорию со стойки, но оставляет товары и историю чеков.
  it('скрывает категорию одним полем, не трогая имя', async () => {
    listProductCategories.mockImplementation(async () => [{ categoryId: 'cat1', name: 'Напитки', isActive: true, sortOrder: 0 }]);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    await openCategoryMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Скрыть' }));

    await waitFor(() => expect(updateProductCategory).toHaveBeenCalledWith('b1', 'cat1', {
      organizationId: 'o1',
      isActive: false
    }));
  });

  // Скрытая категория остаётся на экране с пометкой: иначе вернуть её было бы нечем.
  it('показывает скрытую категорию с кнопкой возврата', async () => {
    listProductCategories.mockImplementation(async () => [{ categoryId: 'cat1', name: 'Напитки', isActive: false, sortOrder: 0 }]);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    expect(await screen.findByText('скрыта', { exact: false })).toBeTruthy();
    await openCategoryMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Показать' }));
    await waitFor(() => expect(updateProductCategory).toHaveBeenCalledWith('b1', 'cat1', {
      organizationId: 'o1',
      isActive: true
    }));
  });

  // Перестановка шлёт весь список целиком — сервер не принимает частичный.
  it('переставляет категорию вверх и шлёт полный порядок', async () => {
    listProductCategories.mockImplementation(async () => [
      { categoryId: 'cat1', name: 'Батарейки', isActive: true, sortOrder: 0 },
      { categoryId: 'cat2', name: 'Напитки', isActive: true, sortOrder: 1 }
    ]);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Переместить «Напитки» выше' }));

    await waitFor(() => expect(reorderProductCategories).toHaveBeenCalledWith('b1', {
      organizationId: 'o1',
      categoryIds: ['cat2', 'cat1']
    }));
  });

  // У крайних строк двигаться некуда, и кнопка об этом говорит сама, а не молча ничего не делает.
  it('гасит стрелки на краях списка', async () => {
    listProductCategories.mockImplementation(async () => [
      { categoryId: 'cat1', name: 'Батарейки', isActive: true, sortOrder: 0 },
      { categoryId: 'cat2', name: 'Напитки', isActive: true, sortOrder: 1 }
    ]);
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);

    expect(await screen.findByRole('button', { name: 'Переместить «Батарейки» выше' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Переместить «Напитки» ниже' })).toBeDisabled();
  });

  it('без права на каталог кнопки переименования нет', async () => {
    listProductCategories.mockImplementation(async () => [{ categoryId: 'cat1', name: 'Напитки', isActive: true, sortOrder: 0 }]);
    wrap(<GoodsDestination backend={backend} session={session([])} currencyCode="TJS" catalog={[cola]} />);

    await screen.findAllByText('Напитки');
    expect(screen.queryByRole('button', { name: 'Переименовать' })).toBeNull();
  });
});

// Раздел открыт и тому, у кого есть только право на остатки: товары и категории у него серые, и
// экран говорит об этом одной строкой, а не молчит.
describe('GoodsDestination view-only', () => {
  it('says the catalog is view-only for someone who may only manage stock', () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.manageInventoryStock])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.getByRole('note')).toHaveTextContent('Только просмотр: товары и категории меняют управляющий и владелец клуба.');
  });

  it('says nothing to someone who may change the catalog', () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);
    expect(screen.queryByText(/Только просмотр/)).toBeNull();
  });
});

// Первый товар с новой категорией: вместо названия стояло «Категория c0e858f3».
describe('GoodsDestination: новая категория', () => {
  it('после создания товара показывает введённое название, а не код', async () => {
    listProductCategories.mockImplementation(async () => (createProductCategory.mock.calls.length > 0
      ? [{ categoryId: 'cat-new', name: 'Напитки', sortOrder: 10, isActive: true }]
      : []));
    const Host = () => {
      const [catalog, setCatalog] = useState<PosProductDto[]>([]);
      return <GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={catalog} onCatalogChange={setCatalog} />;
    };
    wrap(<Host />);
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый товар' });
    fireEvent.change(within(dialog).getByLabelText('Категория'), { target: { value: 'Напитки' } });
    fireEvent.change(within(dialog).getByLabelText('Товар'), { target: { value: 'Chips' } });
    fireEvent.change(within(dialog).getByLabelText('Артикул'), { target: { value: 'CHIPS-01' } });
    fireEvent.change(within(dialog).getByLabelText('Цена'), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать товар' }));
    await waitFor(() => expect(createProduct).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/Категория cat-new/)).toBeNull());
    expect(screen.queryByText('Категорий пока нет')).toBeNull();
    expect(screen.getAllByText('Напитки').length).toBeGreaterThan(0);
    listProductCategories.mockImplementation(async () => []);
  });

  it('цена не подставлена: пустое поле с примером', () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[]} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Цена')).toHaveValue('');
  });

  it('cancelled «+ Товар» leaves the selected product form untouched', async () => {
    wrap(<GoodsDestination backend={backend} session={session([permissionNames.managePosCatalog])} currencyCode="TJS" catalog={[cola]} />);
    fireEvent.click(screen.getByText('Cola 0.5'));
    fireEvent.click(screen.getByRole('button', { name: '+ Товар' }));
    const dialog = screen.getByRole('dialog');
    for (const field of within(dialog).getAllByRole('textbox')) fireEvent.change(field, { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(updateProduct).toHaveBeenCalled());
    expect(updateProduct.mock.calls[0]).toMatchObject(['b1', productId, { name: 'Cola 0.5', sku: 'COLA-05', price: { minorUnits: 1000 }, categoryId: 'cat1' }]);
  });
});
