import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { chooseOption } from '@afk4/ui/react/testing';
import { optionLabels } from '@afk4/ui/react/testing';
import { BackendPosWorkspace } from './BackendPosWorkspace';
import { ToastProvider } from '@afk4/ui/react';

const originalFetch = globalThis.fetch;
const backendProduct = {
  productId: 'product-1',
  name: 'Cola',
  sku: 'COLA',
  // Именно categoryId: поля categoryName в PosProductDto нет, и имя категории стойка берёт из справочника.
  categoryId: 'category-1',
  price: { currencyCode: 'TJS', minorUnits: 10_000 },
  trackStock: true,
  stockOnHand: 4,
  reorderThreshold: 2,
  barcodes: []
};
const linkedPlayer = {
  playerAccountId: 'player-1',
  displayName: 'Амир Алиев',
  phoneNumber: '+992900000001',
  walletBalanceMinorUnits: 4_500,
  debtBalanceMinorUnits: 0,
  activePackageCount: 0,
  isActive: true,
  createdAtUtc: '2026-07-14T08:00:00Z',
  lastActivityAtUtc: null,
  activePackageName: null,
  activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false
};
const requestedUrls: string[] = [];
const requestedBodies: unknown[] = [];
let settlementFailuresRemaining = 0;
let openShiftInFixture = true;
// Каким отказом отвечает сервер на оплату. По умолчанию — конфликт версий; кассовые сценарии
// подменяют его на свой код.
let settlementFailureCode = 'version_conflict';
let settlementNetworkFailuresRemaining = 0;
let settlementResponseGate: Promise<Response> | null = null;
let saleReadState = 'draft';
let removeProductAfterSettlement = false;
let stockOnHandFixture = 4;
let barcodesFixture: string[] = [];
const fetchBackend = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  requestedUrls.push(url);
  if (init?.body) {
    requestedBodies.push(JSON.parse(String(init.body)));
  }
  if (url.endsWith('/api/organizations/organization-1/branches/branch-1/pos/catalog')) {
    return jsonResponse(removeProductAfterSettlement && requestedUrls.some((item) => item.endsWith('/settlements'))
      ? []
      : [{ ...backendProduct, stockOnHand: stockOnHandFixture, barcodes: barcodesFixture }]);
  }
  if (url.endsWith('/api/organizations/organization-1/branches/branch-1/shifts/current')) {
    // Часть сценариев начинается без открытой смены: оплата тогда недоступна, и касса обязана
    // сказать, почему именно.
    return jsonResponse(openShiftInFixture ? { shiftId: 'shift-1' } : null);
  }
  if (url.endsWith('/api/organizations/organization-1/branches/branch-1/pos/categories')) {
    return jsonResponse([{
      categoryId: 'category-1',
      organizationId: 'organization-1',
      branchId: 'branch-1',
      name: 'Напитки',
      isActive: true,
      sortOrder: 0,
      createdAtUtc: '2026-07-14T08:00:00Z'
    }]);
  }
  if (url.includes('/api/organizations/organization-1/branches/branch-1/players?')) {
    return jsonResponse([linkedPlayer]);
  }
  if (url.endsWith('/api/organizations/organization-1/branches/branch-1/packages/options')) {
    return jsonResponse([{
      packageDefinitionId: 'package-1',
      name: 'Ночной пакет',
      currencyCode: 'TJS',
      priceMinorUnits: 3_000,
      includedSeconds: 18_000,
      bonusSeconds: 0,
      expiresAfterDays: 30
    }]);
  }
  if (url.endsWith('/api/organizations/organization-1/players/player-1/packages/purchases') && init?.method === 'POST') {
    return jsonResponse({ playerPackageId: 'player-package-1', packageDefinitionId: 'package-1', state: 'active' });
  }
  if (url.endsWith('/api/organizations/organization-1/players/player-1/wallet-summary')) {
    return jsonResponse({ walletBalance: { currencyCode: 'TJS', minorUnits: 1_500 }, debtBalance: { currencyCode: 'TJS', minorUnits: 0 }, recentEntries: [] });
  }
  if (url.endsWith('/api/organizations/organization-1/players/player-1/packages')) {
    return jsonResponse([{ playerPackageId: 'player-package-1', packageDefinitionId: 'package-1', state: 'active' }]);
  }
  if (url.endsWith('/api/organizations/organization-1/branches/branch-1/pos/sales') && init?.method === 'POST') {
    return jsonResponse({ posSaleId: 'sale-1', state: 'draft' });
  }
  if (url.endsWith('/api/organizations/organization-1/pos/sales/sale-1/settlements') && init?.method === 'POST') {
    if (settlementResponseGate !== null) {
      return settlementResponseGate;
    }
    if (settlementNetworkFailuresRemaining > 0) {
      settlementNetworkFailuresRemaining -= 1;
      throw new TypeError('network connection dropped');
    }
    if (settlementFailuresRemaining > 0) {
      settlementFailuresRemaining -= 1;
      return new Response(JSON.stringify({ error: settlementFailureCode }), {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return jsonResponse({ posSaleId: 'sale-1', state: 'paid' });
  }
  if (url.endsWith('/api/organizations/organization-1/pos/sales/sale-1') && (!init?.method || init.method === 'GET')) {
    return jsonResponse({ posSaleId: 'sale-1', state: saleReadState });
  }

  return new Response('Not Found', { status: 404, statusText: 'Not Found' });
});

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  fetchBackend.mockClear();
  requestedUrls.length = 0;
  requestedBodies.length = 0;
  settlementFailuresRemaining = 0;
  openShiftInFixture = true;
  settlementFailureCode = 'version_conflict';
  settlementNetworkFailuresRemaining = 0;
  settlementResponseGate = null;
  saleReadState = 'draft';
  removeProductAfterSettlement = false;
  stockOnHandFixture = 4;
  barcodesFixture = [];
});

// backend=null → fixture-режим: каталог/корзина из заглушек, без сетевых запросов.
function renderPos(embedded: boolean) {
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <BackendPosWorkspace currencyCode="TJS" backend={null} embedded={embedded} />
      </ToastProvider>
    </I18nProvider>
  );
}

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: {
    accessToken: 'token',
    accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
    organizationId: 'organization-1',
    permissions: ['organization.players.view', 'organization.pos.sales.create', 'organization.pos.sales.pay']
  },
  branchId: 'branch-1'
};

function renderBackendPos(nextBackend = backend) {
  globalThis.fetch = fetchBackend as unknown as typeof fetch;
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <BackendPosWorkspace currencyCode="TJS" backend={nextBackend as never} embedded />
      </ToastProvider>
    </I18nProvider>
  );
}

// Чек начинается пустым (см. тест ниже), поэтому денежные сценарии сначала кладут товар руками —
// кликом по карточке каталога, ровно как кассир.
function addColaToCart() {
  // Именно плитка каталога: у строки чека тоже есть кнопки с именем товара («Убрать из чека: Cola»).
  const catalog = document.querySelector('.pos-catalog-grid') as HTMLElement;
  fireEvent.click(within(catalog).getByRole('button', { name: /Cola/ }));
}

describe('BackendPosWorkspace', () => {
  // Отказ «не хватает на складе» приходил после «Принять», когда наличные уже у кассира.
  it('товар с остатком 0 не кладётся в чек', async () => {
    stockOnHandFixture = 0;
    renderBackendPos();
    const tile = await waitFor(() => within(document.querySelector('.pos-catalog-grid') as HTMLElement).getByRole('button', { name: /Cola/ }));
    expect(tile).toBeDisabled();
    expect(within(tile).getByText('Нет в наличии')).toBeInTheDocument();
  });

  it('в чек не кладётся больше, чем есть на складе', async () => {
    stockOnHandFixture = 1;
    renderBackendPos();
    await waitFor(() => expect(document.querySelector('.pos-catalog-grid button')).not.toBeNull());
    addColaToCart();
    addColaToCart();
    const cart = document.querySelector('.pos-cart-list') as HTMLElement;
    expect(within(cart).getByText('1 шт.')).toBeInTheDocument();
    expect(within(cart).getByRole('button', { name: /Добавить ещё одну/ })).toBeDisabled();
  });

  it('не пишет «добавлено», когда весь остаток уже в чеке, и стирает первый символ кода из поиска', async () => {
    stockOnHandFixture = 1;
    barcodesFixture = ['4600000000017'];
    renderBackendPos();
    await waitFor(() => expect(document.querySelector('.pos-catalog-grid button')).not.toBeNull());
    const search = screen.getByPlaceholderText('Товар, услуга, SKU') as HTMLInputElement;
    const scan = () => {
      fireEvent.keyDown(search, { key: '4' });
      fireEvent.change(search, { target: { value: '4' } });
      for (const key of '600000000017') fireEvent.keyDown(search, { key });
      fireEvent.keyDown(search, { key: 'Enter' });
    };

    scan();
    expect(search.value).toBe('');
    await screen.findByText('Добавлено в чек: Cola');
    scan();

    await screen.findByText('Cola: всё, что есть на складе, уже в чеке');
    expect(screen.getAllByText('Добавлено в чек: Cola')).toHaveLength(1);
  });

  it('товар разобрали, пока чек стоял: окно закрывается, товар назван, чек приведён к остатку', async () => {
    renderBackendPos();
    await waitFor(() => expect(document.querySelector('.pos-catalog-grid button')).not.toBeNull());
    addColaToCart();
    addColaToCart();
    fireEvent.click(screen.getByRole('button', { name: 'Принять оплату' }));
    stockOnHandFixture = 1;
    settlementFailuresRemaining = 1;
    settlementFailureCode = 'out_of_stock';
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Принять/ }));

    await screen.findByText(/Не хватает на складе: Cola/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(document.querySelector('.pos-cart-list') as HTMLElement).getByText('1 шт.')).toBeInTheDocument();
  });

  it('standalone: рендерит шапку «Продажи» и панели каталог + продажа (корзина+оплата)', () => {
    renderPos(false);
    expect(screen.getByRole('heading', { name: /Продажи/ })).toBeInTheDocument();
    expect(document.querySelector('main.pos-screen')).not.toBeNull();
    expect(screen.getByText('Каталог')).toBeInTheDocument();
    expect(screen.getByText('Корзина')).toBeInTheDocument();
    // Оплата слита в колонку «продажи» — отдельной панели нет, остаётся действие.
    expect(document.querySelector('.pos-sale-panel')).not.toBeNull();
    expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeInTheDocument();
  });

  it('embedded: без собственного <main>/heading, корень — section.pos-embed, панели на месте', () => {
    renderPos(true);
    // Заголовок «Продажи» даёт сегмент-вкладка, не сам POS → собственного heading нет.
    expect(screen.queryByRole('heading', { name: /Продажи/ })).toBeNull();
    expect(document.querySelector('main.pos-screen')).toBeNull();
    expect(document.querySelector('section.pos-embed')).not.toBeNull();
    expect(screen.getByText('Каталог')).toBeInTheDocument();
    expect(document.querySelector('.pos-sale-panel')).not.toBeNull();
  });

  // Смена начинается с пустого чека. Каталог, приехавший с бэкенда, ничего в корзину не кладёт:
  // иначе кассир открывает Кассу с уже пробитым случайным товаром и рискует продать лишнее.
  it('оставляет чек пустым после загрузки каталога с бэкенда', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');

    expect(screen.getByText('Корзина пуста')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Оплатить' })).toBeNull();
  });

  it('labels backend product price and selected client balance', async () => {
    renderBackendPos();
    await waitFor(() => expect(requestedUrls.length).toBeGreaterThanOrEqual(2));
    expect(requestedUrls).toContain('http://test/api/organizations/organization-1/branches/branch-1/pos/catalog');
    expect((await screen.findAllByText('Cola')).length).toBeGreaterThanOrEqual(1);


    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Клиент' }), { target: { value: 'Амир' } });
    await waitFor(() => expect(requestedUrls.some((url) => url.includes('/players?'))).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: /Амир Алиев/ }));

    expect(screen.getByText('Баланс:')).toBeInTheDocument();
  });

  it('purchases a package from the wallet without creating a POS sale and refreshes client state', async () => {
    renderBackendPos({
      ...backend,
      session: { ...backend.session, permissions: [...backend.session.permissions, 'organization.packages.purchase'] }
    });
    await screen.findAllByText('Cola');

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Клиент' }), { target: { value: 'Амир' } });
    fireEvent.click(await screen.findByRole('button', { name: /Амир Алиев/ }));

    expect(await screen.findByRole('combobox', { name: 'Пакет' })).toHaveTextContent(/Ночной пакет/);
    fireEvent.click(screen.getByRole('button', { name: 'Купить пакет' }));

    await waitFor(() => expect(requestedUrls).toContain('http://test/api/organizations/organization-1/players/player-1/packages/purchases'));
    const purchaseBody = requestedBodies.find((body) =>
      typeof body === 'object' && body !== null && 'packageDefinitionId' in body) as Record<string, unknown>;
    expect(purchaseBody).toMatchObject({ organizationId: 'organization-1', packageDefinitionId: 'package-1' });
    expect(purchaseBody.idempotencyKey).toEqual(expect.any(String));
    expect(requestedUrls.some((url) => url.endsWith('/api/organizations/organization-1/branches/branch-1/pos/sales'))).toBe(false);
    expect(requestedUrls.some((url) => url.endsWith('/settlements'))).toBe(false);
    await waitFor(() => expect(requestedUrls).toContain('http://test/api/organizations/organization-1/players/player-1/wallet-summary'));
    // Список пакетов касса не показывает: запрос за ним ничего не обновлял и был лишней точкой
    // отказа сразу после списания денег.
    expect(requestedUrls).not.toContain('http://test/api/organizations/organization-1/players/player-1/packages');
    expect(await screen.findByRole('status')).toHaveTextContent('куплен');
    await waitFor(() => expect(screen.getByText('15 с.')).toBeInTheDocument());
  });

  // Ошиблись одной позицией из пяти — правится она одна. Раньше у строки чека не было ни одной
  // кнопки, и единственным выходом была «Очистить корзину»: весь чек заново, под очередью.
  it('позицию в чеке можно убавить и убрать по одной', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();
    addColaToCart();

    const cart = document.querySelector('.pos-cart-list') as HTMLElement;
    expect(within(cart).getByText('2 шт.')).toBeInTheDocument();

    fireEvent.click(within(cart).getByRole('button', { name: 'Убрать одну штуку: Cola' }));
    expect(within(cart).getByText('1 шт.')).toBeInTheDocument();

    fireEvent.click(within(cart).getByRole('button', { name: 'Убрать из чека: Cola' }));
    expect(within(cart).getByText('Корзина пуста')).toBeInTheDocument();
  });

  // Приёмка 30.09.2026: «Очистить корзину» горела при пустой корзине и ничего не делала.
  it('«Очистить корзину» неактивна, пока корзина пуста, и очищает непустую', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');
    const clear = screen.getByRole('button', { name: 'Очистить корзину' });
    expect(clear).toBeDisabled();

    addColaToCart();
    expect(clear).toBeEnabled();

    fireEvent.click(clear);
    const cart = document.querySelector('.pos-cart-list') as HTMLElement;
    expect(within(cart).getByText('Корзина пуста')).toBeInTheDocument();
    expect(clear).toBeDisabled();
  });

  it('убавление последней штуки убирает строку, а не оставляет ноль', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    const cart = document.querySelector('.pos-cart-list') as HTMLElement;
    fireEvent.click(within(cart).getByRole('button', { name: 'Убрать одну штуку: Cola' }));

    expect(within(cart).getByText('Корзина пуста')).toBeInTheDocument();
    expect(within(cart).queryByText('0 шт.')).toBeNull();
  });

  it('keeps wallet, cash, cart, and client after a stable settlement failure', async () => {
    settlementFailuresRemaining = 1;
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Клиент' }), { target: { value: 'Амир' } });
    fireEvent.click(await screen.findByRole('button', { name: /Амир Алиев/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));

    fireEvent.click(screen.getByRole('tab', { name: 'Смешанно' }));
    const methodSelects = screen.getAllByRole('combobox', { name: 'Способ оплаты' });
    chooseOption(methodSelects[0]!, 'Баланс');
    fireEvent.change(screen.getByRole('textbox', { name: 'Сумма' }), { target: { value: '20.00' } });
    fireEvent.click(screen.getByRole('button', { name: /Ещё способ/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Получено' }), { target: { value: '80.00' } });

    const confirm = screen.getByRole('button', { name: /Принять 100/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(1));

    expect(screen.getByRole('dialog', { name: 'Оплата' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Сумма' })).toHaveValue('20.00');
    expect(screen.getByRole('textbox', { name: 'Получено' })).toHaveValue('80.00');
    expect(screen.getAllByText('Амир Алиев').length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Данные продажи изменились. Проверьте корзину и повторите оплату.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Карта' }));
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));
    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(2));
    const settlementBodies = requestedBodies.filter((body) =>
      typeof body === 'object' && body !== null && 'payments' in body) as Array<Record<string, unknown>>;
    expect(settlementBodies[1].idempotencyKey).not.toBe(settlementBodies[0].idempotencyKey);
    expect(settlementBodies[1].payments).toEqual([
      { paymentMethod: 'card_manual', amount: { currencyCode: 'TJS', minorUnits: 10_000 } }
    ]);
    expect(requestedUrls.filter((url) => url.endsWith('/pos/sales'))).toHaveLength(1);
  });

  // Оплату разбили на сомони и доллары — сервер отвечает mixed_currency, и фраза для него в
  // каталоге есть с самого появления оплаты по частям. Касса о ней не знала и на месте точной
  // причины говорила «проверьте данные и повторите» — кассир перебирал всё подряд.
  it('называет причину, когда части оплаты в разных валютах', async () => {
    settlementFailuresRemaining = 1;
    settlementFailureCode = 'mixed_currency';
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));

    expect(await screen.findByText('Все части оплаты должны быть в одной валюте.')).toBeInTheDocument();
  });

  // Просьба «часть наличными, часть картой» не зависит от того, есть ли у гостя карта клуба:
  // клиент нужен только для списания с кошелька, и сервер это принимает. Вкладку «Смешанно»
  // при этом прятали от всех гостей без карты.
  it('оплату можно разбить и без карты клуба', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();
    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));

    fireEvent.click(screen.getByRole('tab', { name: 'Смешанно' }));
    const methods = screen.getAllByRole('combobox', { name: 'Способ оплаты' });
    const options = optionLabels(methods[0]!);

    // Кошелька у гостя нет — списывать не с чего, и в списке способов его быть не должно.
    expect(options).toEqual(['Наличные', 'Карта']);
  });

  // Серая кнопка без объяснения заставляла кассира гадать: нет смены? нет прав? не тот каталог?
  it('говорит, почему оплата недоступна', async () => {
    openShiftInFixture = false;
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeDisabled();
    expect(screen.getByText('Откройте смену перед оплатой.')).toBeInTheDocument();
  });

  // Опечатка в поиске читалась как «товар исчез из системы»: пустой результат отбора выглядел
  // ровно как пустой каталог.
  it('пустой поиск не выдаёт себя за пустой каталог', async () => {
    renderBackendPos();
    await screen.findAllByText('Cola');

    fireEvent.change(screen.getByPlaceholderText('Товар, услуга, SKU'), { target: { value: 'шоколадный самовар' } });

    expect(screen.getByText('Ничего не нашлось')).toBeInTheDocument();
    expect(screen.queryByText('Каталог пуст')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Сбросить фильтр' }));
    expect((screen.getByPlaceholderText('Товар, услуга, SKU') as HTMLInputElement).value).toBe('');
    expect(screen.getAllByText('Cola').length).toBeGreaterThan(0);
  });

  it('replays an ambiguous multipart settlement once with the same idempotency key', async () => {
    settlementNetworkFailuresRemaining = 1;
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Клиент' }), { target: { value: 'Амир' } });
    fireEvent.click(await screen.findByRole('button', { name: /Амир Алиев/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Смешанно' }));
    chooseOption(screen.getByRole('combobox', { name: 'Способ оплаты' }), 'Баланс');
    fireEvent.change(screen.getByRole('textbox', { name: 'Сумма' }), { target: { value: '20.00' } });
    fireEvent.click(screen.getByRole('button', { name: /Ещё способ/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Получено' }), { target: { value: '80.00' } });
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));

    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(2));
    const settlementBodies = requestedBodies.filter((body) =>
      typeof body === 'object' && body !== null && 'payments' in body) as Array<Record<string, unknown>>;
    expect(settlementBodies).toHaveLength(2);
    expect(settlementBodies[0].payments).toEqual([
      { paymentMethod: 'wallet', amount: { currencyCode: 'TJS', minorUnits: 2_000 } },
      { paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 8_000 } }
    ]);
    expect(settlementBodies[1]).toEqual(settlementBodies[0]);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Оплата' })).toBeNull());
    expect(screen.getByText('Корзина пуста')).toBeInTheDocument();
  });

  it('blocks every close path while settlement is pending and reconciles an already-paid sale without a second charge', async () => {
    let releaseSettlement!: (response: Response) => void;
    settlementResponseGate = new Promise<Response>((resolve) => {
      releaseSettlement = resolve;
    });
    saleReadState = 'paid';
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));
    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(1));

    const dialog = screen.getByRole('dialog', { name: 'Оплата' });
    const closeButton = dialog.querySelector<HTMLButtonElement>('[data-dialog-close]');
    expect(closeButton).not.toBeNull();
    expect(closeButton).toBeDisabled();
    fireEvent.click(closeButton!);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(dialog.parentElement!);
    expect(screen.getByRole('dialog', { name: 'Оплата' })).toBeInTheDocument();

    releaseSettlement(new Response(JSON.stringify({ error: 'version_conflict' }), {
      status: 409,
      statusText: 'Conflict',
      headers: { 'Content-Type': 'application/json' }
    }));

    await waitFor(() => expect(requestedUrls).toContain('http://test/api/organizations/organization-1/pos/sales/sale-1'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Оплата' })).toBeNull());
    expect(requestedUrls.filter((url) => url.endsWith('/pos/sales'))).toHaveLength(1);
    expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(1);
    expect(screen.getByText('Корзина пуста')).toBeInTheDocument();
  });

  it('keeps the cart snapshot when conflict refresh no longer contains its product', async () => {
    settlementFailuresRemaining = 1;
    removeProductAfterSettlement = true;
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));

    await waitFor(() => expect(requestedUrls).toContain('http://test/api/organizations/organization-1/pos/sales/sale-1'));
    expect(screen.getByRole('dialog', { name: 'Оплата' })).toBeInTheDocument();
    expect(screen.getAllByText('Cola')).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: 'Получено' })).toHaveValue('100');
    expect(await screen.findByText('Данные продажи изменились. Проверьте корзину и повторите оплату.')).toBeInTheDocument();
  });

  it('keeps an ambiguous attempt locked and retries the same sale and key after close attempts', async () => {
    settlementNetworkFailuresRemaining = 2;
    renderBackendPos();
    await screen.findAllByText('Cola');
    addColaToCart();

    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));
    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(2));

    const dialog = screen.getByRole('dialog', { name: 'Оплата' });
    const closeButton = dialog.querySelector<HTMLButtonElement>('[data-dialog-close]')!;
    expect(closeButton).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Отмена' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(dialog.parentElement!);
    expect(screen.getByRole('dialog', { name: 'Оплата' })).toBeInTheDocument();

    // The unresolved attempt owns an immutable cash snapshot. Even if the
    // operator tries to switch the visible draft to card, retry must not pair
    // a changed payload with the original idempotency key.
    const cardTab = screen.getByRole('tab', { name: 'Карта' });
    expect(cardTab).toBeDisabled();
    fireEvent.click(cardTab);
    fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));
    await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(3));
    const saleBodies = requestedBodies.filter((body) =>
      typeof body === 'object' && body !== null && 'lines' in body) as Array<Record<string, unknown>>;
    const settlementBodies = requestedBodies.filter((body) =>
      typeof body === 'object' && body !== null && 'payments' in body) as Array<Record<string, unknown>>;
    expect(saleBodies).toHaveLength(1);
    expect(settlementBodies).toHaveLength(3);
    expect(settlementBodies[1]).toEqual(settlementBodies[0]);
    expect(settlementBodies[2]).toEqual(settlementBodies[0]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Оплата' })).toBeNull());
  });

  for (const terminalState of ['voided', 'refunded']) {
    it(`closes the ${terminalState} sale attempt after 409 reconciliation without a retry loop`, async () => {
      settlementFailuresRemaining = 1;
      saleReadState = terminalState;
      renderBackendPos();
      await screen.findAllByText('Cola');
      addColaToCart();

      fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
      fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));

      await waitFor(() => expect(requestedUrls).toContain('http://test/api/organizations/organization-1/pos/sales/sale-1'));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Оплата' })).toBeNull());
      expect(requestedUrls.filter((url) => url.endsWith('/settlements'))).toHaveLength(1);
      expect(screen.getByText('Продажа уже завершена или отменена. Проверьте чек и создайте новую продажу.')).toBeInTheDocument();
      expect(screen.getAllByText('Cola').length).toBeGreaterThanOrEqual(1);

      fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));
      fireEvent.click(screen.getByRole('button', { name: /Принять 100/ }));
      await waitFor(() => expect(requestedUrls.filter((url) => url.endsWith('/pos/sales'))).toHaveLength(2));
      const createBodies = requestedBodies.filter((body) =>
        typeof body === 'object' && body !== null && 'lines' in body) as Array<Record<string, unknown>>;
      expect(createBodies[1].idempotencyKey).not.toBe(createBodies[0].idempotencyKey);
    });
  }
});
