import { BillingErrorCodeNames, CommonErrorCodeNames, PosErrorCodeNames, ShiftErrorCodeNames } from '@afk4/contracts';
import { nextStepIn } from './navigationIntent';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus, Search, UserRoundPlus, X } from 'lucide-react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { useClubSuspended } from './billing/clubStatus';
import { displayPhone } from '@afk4/formatting';
import { knownErrorMessage, projectOperatorError } from './apiErrors';
import type {
  PaymentPartDto,
  PackageOptionDto,
  PlayerSearchResultDto,
  PosProductDto,
  SettlePosSaleRequest,
  ShiftDto
} from './operatorApiClients';
import type { Feedback, LoadStatus, OperatorBackendContext } from './operatorTypes';
import { readCategoryDirectory, type PosCategoryDirectory } from './posCategoryDirectory';
import { hasPermission, permissionNames } from './operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
  formatMinorUnits,
  projectPlayerClient,
  requireBackend,
  type PlayerClientItem,
  workspaceLoadStatusLabel
} from './operatorHelpers';
import { EmptyState, Money } from './operatorPrimitives';
import { PaymentDialog, type PaymentBillLine } from './PaymentDialog';
import { PlatformApiError } from './platformApi';
import { isOutcomeUnknown } from '@afk4/http';
import { retryKeys } from './unsettledKeys';
import { matchByBarcode } from './barcodeScanner';
import { useBarcodeScanner } from './useBarcodeScanner';
import { useFeedbackToasts } from './useFeedbackToasts';
import { useBlockedReason, Button, IconButton, Dialog, useLoadable, useToast } from '@afk4/ui/react';
import { PackagePurchasePanel } from './PackagePurchasePanel';

type PosCatalogItem = {
  productId?: string;
  name: string;
  priceMinorUnits: number;
  categoryId?: string;
  /** Отображаемое имя категории из справочника филиала. */
  category: string;
  note: string;
  trackStock: boolean;
  stockOnHand: number;
  allowNegativeStock?: boolean;
  reorderThreshold: number;
  barcodes: string[];
  source: 'fixture' | 'backend';
};

export function isLowStock(item: Pick<PosCatalogItem, 'source' | 'trackStock' | 'stockOnHand' | 'reorderThreshold'>): boolean {
  return item.source === 'backend'
    && item.trackStock
    && (item.stockOnHand === 0 || (item.reorderThreshold > 0 && item.stockOnHand <= item.reorderThreshold));
}

/** Сколько штук можно положить в чек. Учёта нет или минус разрешён — сколько угодно. */
function sellableLimit(item: PosCatalogItem): number {
  return item.source === 'backend' && item.trackStock && !item.allowNegativeStock
    ? Math.max(0, item.stockOnHand)
    : Number.POSITIVE_INFINITY;
}

type PosCartItem = PosCatalogItem & {
  quantity: number;
};

function projectSettlementError(error: unknown, t: ReturnType<typeof useI18n>['t']): string {
  if (!(error instanceof PlatformApiError)) {
    return projectOperatorError(error, t).detail;
  }

  // Free text from the server is deliberately not shown to the operator: only known codes are.
  const code = error.error ?? '';

  switch (code) {
    case CommonErrorCodeNames.VersionConflict:
    case CommonErrorCodeNames.IdempotencyConflict:
    case PosErrorCodeNames.SaleNotPayable:
      return t('op.pos.error.settlementConflict');
    case ShiftErrorCodeNames.OpenShiftRequired:
      return t('op.pos.error.openShiftFirst');
    case PosErrorCodeNames.InvalidPaymentSplit:
      return t('op.pos.error.invalidPaymentSplit');
    case BillingErrorCodeNames.InsufficientFunds:
      return t('op.pos.error.insufficientFunds');
    case PosErrorCodeNames.PlayerRequiredForWallet:
      return t('op.pos.error.playerRequiredForWallet');
    case PosErrorCodeNames.OutOfStock:
    case PosErrorCodeNames.ProductUnavailable:
      return t('op.pos.error.outOfStock');
    default:
      // Код, незнакомый здесь, бывает знаком общему словарю: оплату по частям в разных валютах
      // он объясняет прямо («все части оплаты должны быть в одной валюте»), а касса на неё
      // отвечала общим «проверьте данные и повторите».
      return knownErrorMessage(error, t) ?? t('op.pos.error.settlementFailed');
  }
}

// Sentinel for the "All" category — never shown as a backend category name
const CATEGORY_ALL = '__all__';
const NO_PACKAGE_OPTIONS: PackageOptionDto[] = [];


function makeFixtureProducts(t: ReturnType<typeof useI18n>['t']): PosCatalogItem[] {
  return [
    { name: t('op.pos.fixture.cola'), priceMinorUnits: 1200, category: t('op.pos.fixture.drinks'), note: t('op.pos.fixture.note'), trackStock: false, stockOnHand: 0, reorderThreshold: 0, barcodes: [], source: 'fixture' },
    { name: t('op.pos.fixture.water'), priceMinorUnits: 600, category: t('op.pos.fixture.drinks'), note: t('op.pos.fixture.note'), trackStock: false, stockOnHand: 0, reorderThreshold: 0, barcodes: [], source: 'fixture' },
    { name: t('op.pos.fixture.hotdog'), priceMinorUnits: 2800, category: t('op.pos.fixture.food'), note: t('op.pos.fixture.note'), trackStock: false, stockOnHand: 0, reorderThreshold: 0, barcodes: [], source: 'fixture' },
    { name: t('op.pos.fixture.guestHour'), priceMinorUnits: 2500, category: t('op.pos.fixture.services'), note: t('op.pos.fixture.note'), trackStock: false, stockOnHand: 0, reorderThreshold: 0, barcodes: [], source: 'fixture' }
  ];
}

function projectPosProduct(
  product: PosProductDto,
  t: ReturnType<typeof useI18n>['t'],
  directory: PosCategoryDirectory
): PosCatalogItem {
  const sku = product.sku || 'SKU';
  const stockOnHand = product.stockOnHand;
  const reorderThreshold = product.reorderThreshold ?? 0;
  const categoryId = product.categoryId;
  const trackStock = product.trackStock;
  return {
    productId: product.productId || undefined,
    name: product.name || t('op.pos.catalog.productFallback'),
    priceMinorUnits: product.price.minorUnits,
    categoryId: categoryId || undefined,
    category: directory.get(categoryId)?.name || t('op.pos.catalog.categoryFallback'),
    // Остаток — только у товара со складским учётом: «0 шт.» у гостевого часа читалось как «кончился».
    note: trackStock ? t('op.pos.catalog.note', { sku, count: stockOnHand }) : sku,
    trackStock,
    stockOnHand,
    allowNegativeStock: product.allowNegativeStock,
    reorderThreshold,
    barcodes: product.barcodes ?? [],
    // projectPosProduct обрабатывает только реальные бэкенд-продукты (фикстуры идут через
    // makeFixtureProducts с source:'fixture'), поэтому источник всегда 'backend'.
    source: 'backend'
  };
}

export function BackendPosWorkspace({ currencyCode, backend, embedded = false, onMoneyChanged }: {
  currencyCode: string;
  backend: OperatorBackendContext | null;
  embedded?: boolean;
  /** Чек оплачен: шапке «Кассы» пора перечитать деньги смены. */
  onMoneyChanged?: () => void;
}) {
  const { t } = useI18n();
  const clubSuspended = useClubSuspended();
  const toast = useToast();

  const [activeCategory, setActiveCategory] = useState(CATEGORY_ALL);
  const [productSearch, setProductSearch] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // После пробитого чека фокус — в поиск товара: следующий покупатель набирается сразу.
  const focusSearchRef = useRef(false);
  useEffect(() => {
    if (payOpen || !focusSearchRef.current) return;
    focusSearchRef.current = false;
    searchRef.current?.focus();
  }, [payOpen]);
  const [paymentCloseLocked, setPaymentCloseLocked] = useState(false);
  // Попытка оплаты — два шага: завести продажу, потом оплатить. Номер продажи помним между
  // шагами, чтобы повтор не заводил вторую. Оплата, исход которой неизвестен, заморожена:
  // повтор уходит той же просьбой, и общий retryKeys даёт ей тот же ключ.
  const paymentAttemptRef = useRef<{
    saleId: string | null;
    settlement: Omit<SettlePosSaleRequest, 'idempotencyKey'> | null;
  } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>(backend === null ? 'fixture' : 'loading');
  const [currentShift, setCurrentShift] = useState<ShiftDto | null>(null);
  const [catalog, setCatalog] = useState<PosCatalogItem[]>(() => backend === null ? makeFixtureProducts(t) : []);
  const [playerSearch, setPlayerSearch] = useState('');
  const [posPlayers, setPosPlayers] = useState<PlayerClientItem[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState('');
  const [playerLoadStatus, setPlayerLoadStatus] = useState<LoadStatus>('fixture');
  const [clientPickerOpen, setClientPickerOpen] = useState(false);
  const [cartItems, setCartItems] = useState<PosCartItem[]>(() => {
    if (backend === null) {
      const fixtures = makeFixtureProducts(t);
      return [
        { ...fixtures[0], quantity: 1 },
        { ...fixtures[3], quantity: 1 }
      ];
    }

    return [];
  });

  const loadBackendPos = async (
    nextBackend = backend,
    { preserveCartSnapshot = false }: { preserveCartSnapshot?: boolean } = {}
  ) => {
    if (nextBackend === null) {
      const fixtures = makeFixtureProducts(t);
      setLoadStatus('fixture');
      setCatalog(fixtures);
      setCartItems((items) => items.length > 0 ? items : [
        { ...fixtures[0], quantity: 1 },
        { ...fixtures[3], quantity: 1 }
      ]);
      return;
    }

    setLoadStatus('loading');
    try {
      const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      // Смена и каталог независимы: отказ каталога не должен выглядеть закрытой сменой.
      const [shiftResult, catalogResult, categoryResult] = await Promise.allSettled([
        clients.shifts.getCurrentShift(nextBackend.branchId),
        clients.pos.getCatalog(nextBackend.branchId),
        clients.settings.listProductCategories(nextBackend.branchId)
      ]);
      if (shiftResult.status === 'fulfilled') setCurrentShift(shiftResult.value);
      for (const result of [shiftResult, catalogResult, categoryResult]) {
        if (result.status === 'rejected') throw result.reason;
      }
      const nextCatalog = (catalogResult as PromiseFulfilledResult<PosProductDto[]>).value;
      const nextCategories = (categoryResult as PromiseFulfilledResult<unknown>).value as Parameters<typeof readCategoryDirectory>[0];

      const directory = readCategoryDirectory(Array.isArray(nextCategories) ? nextCategories : []);
      const products = (Array.isArray(nextCatalog) ? nextCatalog : [])
        // Товары скрытой категории на стойке не показываются: сервер их всё равно не продаст,
        // а плитка, которая отказывает при нажатии, — обещание, которое нечем выполнить.
        .filter((product) => directory.get(product.categoryId)?.isActive !== false)
        .map((product) => projectPosProduct(product, t, directory));

      // Порядок чипсов идёт за порядком справочника: ниже они собираются через Set по первому
      // встреченному товару, и без этой сортировки ряд строился бы по алфавиту имён товаров.
      const sortOrderByCategory = new Map(
        [...directory].map(([categoryId, entry]) => [categoryId, entry.sortOrder] as const)
      );
      products.sort((left, right) => {
        const leftOrder = sortOrderByCategory.get(left.categoryId ?? '') ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = sortOrderByCategory.get(right.categoryId ?? '') ?? Number.MAX_SAFE_INTEGER;
        return leftOrder === rightOrder ? left.name.localeCompare(right.name) : leftOrder - rightOrder;
      });

      const backendProducts = products.filter((product) => product.source === 'backend' && product.productId);
      setCatalog(products);
      if (!preserveCartSnapshot) {
        // Пересобираем чек из свежего каталога: позиции, пропавшие из каталога, отваливаются.
        // Пустой результат так и остаётся пустым — класть сюда «первый попавшийся товар» нельзя,
        // кассир получит пробитую позицию, которую не выбирал.
        setCartItems((items) => {
          const productById = new Map(backendProducts.map((product) => [product.productId, product]));
          return items
            .filter((item) => item.source === 'backend' && item.productId && productById.has(item.productId))
            .map((item) => ({
              ...productById.get(item.productId!)!,
              quantity: item.quantity
            }))
            .map((item) => ({ ...item, quantity: Math.min(item.quantity, sellableLimit(item)) }))
            .filter((item) => item.quantity > 0);
        });
      }
      setLoadStatus('backend');
      return products;
    } catch (error) {
      setLoadStatus('failed');
      setFeedback({
        label: t('op.pos.feedback.pos'),
        state: 'failed',
        detail: projectOperatorError(error, t).detail
      });
    }
  };

  useEffect(() => {
    void loadBackendPos();
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, currencyCode]);

  useEffect(() => {
    let disposed = false;
    const query = playerSearch.trim();

    if (backend === null || query.length < 2 || !hasPermission(backend.session, permissionNames.viewPlayers)) {
      setPosPlayers([]);
      setSelectedPlayerId('');
      setPlayerLoadStatus(backend === null ? 'fixture' : 'backend');
      return undefined;
    }

    setPlayerLoadStatus('loading');
    const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
    clients.players.searchPlayers(backend.branchId, query, 8)
      .then((players: PlayerSearchResultDto[]) => {
        if (disposed) {
          return;
        }

        const projected = Array.isArray(players) ? players.map((p) => projectPlayerClient(p, t)) : [];
        setPosPlayers(projected);
        // Клиент выбирается явным кликом по кандидату — не авто-выбираем первого,
        // иначе свёрнутый пикер закрывается раньше, чем оператор успел выбрать.
        setSelectedPlayerId((current) => projected.some((player) => player.playerAccountId === current) ? current : '');
        setPlayerLoadStatus('backend');
      })
      .catch((error) => {
        if (disposed) {
          return;
        }

        setPosPlayers([]);
        setSelectedPlayerId('');
        setPlayerLoadStatus('failed');
        setFeedback({ label: t('op.pos.feedback.client'), state: 'failed', detail: projectOperatorError(error, t).detail });
      });

    return () => {
      disposed = true;
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, playerSearch]);

  const categoryAll = t('common.all');
  // Все категории каталога — без потолка: строка переносит чипы на новую линию
  // (flex-wrap), а отрезать категории молча значило бы спрятать часть фильтра.
  const categories = [CATEGORY_ALL, ...Array.from(new Set(catalog.map((product) => product.category)))];
  const catalogIsFiltered = catalog.length > 0 && (productSearch.trim() !== '' || activeCategory !== CATEGORY_ALL);
  const visibleProducts = catalog.filter((product) => {
    const categoryMatches = activeCategory === CATEGORY_ALL || product.category === activeCategory;
    const searchMatches = `${product.name} ${product.category} ${product.note}`.toLowerCase().includes(productSearch.trim().toLowerCase());
    return categoryMatches && searchMatches;
  });
  const selectedPosPlayer = posPlayers.find((player) => player.playerAccountId === selectedPlayerId) ?? null;
  const selectedPosPlayerId = selectedPosPlayer?.playerAccountId ?? null;
  const playerSearchQuery = playerSearch.trim();
  const cartTotalMinorUnits = cartItems.reduce((sum, item) => sum + item.priceMinorUnits * item.quantity, 0);
  const lowStockCount = catalog.filter(isLowStock).length;
  const shiftId = currentShift?.shiftId ?? '';

  const packageOptionsEnabled = backend !== null && selectedPosPlayer !== null && hasPermission(backend.session, permissionNames.purchasePackage);
  const loadedPackageOptions = useLoadable<PackageOptionDto[], string>(
    async () => {
      const options = await createAuthenticatedOperatorClients(backend!.config, backend!.session).settings.getPackageOptions(backend!.branchId);
      return Array.isArray(options) ? options : [];
    },
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, selectedPosPlayerId],
    { enabled: packageOptionsEnabled, projectError: (error) => projectOperatorError(error, t).detail }
  );
  const packageOptions = loadedPackageOptions.status === 'ready' ? loadedPackageOptions.data : NO_PACKAGE_OPTIONS;
  const packageOptionsLoading = packageOptionsEnabled && loadedPackageOptions.status === 'loading';
  const packageOptionsError = loadedPackageOptions.status === 'error' ? loadedPackageOptions.error : null;

  const refreshPlayerWallet = async () => {
    if (backend === null || selectedPosPlayerId === null) return;
    const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
    const wallet = await clients.players.getWalletSummary(selectedPosPlayerId);
    setPosPlayers((players) => players.map((player) => player.playerAccountId === selectedPosPlayerId
      ? {
          ...player,
          balanceMinorUnits: wallet.walletBalance.minorUnits,
          debtMinorUnits: wallet.debtBalance.minorUnits
        }
      : player));
  };
  const afterSale = async (nextBackend: OperatorBackendContext) => {
    onMoneyChanged?.();
    focusSearchRef.current = true;
    // Списали с кошелька — баланс клиента в чеке обязан измениться. Не прочитался — останется прежним.
    await Promise.all([loadBackendPos(nextBackend), refreshPlayerWallet().catch(() => undefined)]);
    setCartItems([]);
  };
  // Почему оплата недоступна — четыре разные причины, и чинятся они по-разному: позвать
  // старшего, открыть смену, дождаться каталога. Раньше всё это было одним серым прямоугольником
  // без объяснения, и кассир под очередью гадал.
  const paymentBlockedKey: MessageKey | null = clubSuspended
    ? 'op.shell.club.blocked'
    : backend === null
    ? 'op.pos.error.catalogNotLoaded'
    : !hasPermission(backend.session, permissionNames.createPosSale)
      || !hasPermission(backend.session, permissionNames.payPosSale)
      ? 'op.pos.error.noPermissionPayment'
      : shiftId.length === 0
        ? 'op.pos.error.openShiftFirst'
        : cartItems.length > 0 && !cartItems.every((item) => Boolean(item.productId) && item.source === 'backend')
          ? 'op.pos.error.catalogNotLoaded'
          : null;
  const canAcceptPayment = paymentBlockedKey === null && cartItems.length > 0;
  // Выбрать клиента нельзя без права смотреть клиентов — и кнопка гасла молча: кассир не понимал,
  // почему продажа на клиента недоступна, хотя продажа гостю работает.
  const clientPickBlocked = useBlockedReason(
    backend !== null && !hasPermission(backend.session, permissionNames.viewPlayers) ? t('op.pos.cart.clientNoPermission') : null
  );

  const addProduct = useCallback((product: PosCatalogItem) => {
    setCartItems((items) => {
      // Дедуп по productId — позволяет иметь в чеке два разных товара с одинаковым именем.
      // (Фикстуры без productId дедупятся по имени как запасной вариант.)
      const key = product.productId;
      const existing = key
        ? items.find((item) => item.productId === key)
        : items.find((item) => item.name === product.name);
      if (existing) {
        return items.map((item) => {
          const match = key ? item.productId === key : item.name === product.name;
          return match ? { ...item, quantity: Math.min(item.quantity + 1, sellableLimit(product)) } : item;
        });
      }

      return sellableLimit(product) > 0 ? [...items, { ...product, quantity: 1 }] : items;
    });
  }, []);

  // Ошиблись одной позицией из пяти — правится она одна. Раньше в корзине не было ни одной
  // кнопки у строки: единственным выходом была «Очистить корзину», то есть пробить весь чек
  // заново под очередью.
  const changeQuantity = useCallback((item: PosCartItem, delta: number) => {
    setCartItems((items) => items.flatMap((candidate) => {
      const match = item.productId
        ? candidate.productId === item.productId
        : candidate.productId === undefined && candidate.name === item.name;
      if (!match) return [candidate];
      const quantity = delta > 0 ? Math.min(candidate.quantity + delta, sellableLimit(candidate)) : candidate.quantity + delta;
      return quantity > 0 ? [{ ...candidate, quantity }] : [];
    }));
  }, []);

  // Весь остаток уже в чеке — говорим об этом, а не молчим и не пишем «добавлено».
  const pickProduct = useCallback((product: PosCatalogItem): boolean => {
    const inCart = cartItems.find((item) => product.productId ? item.productId === product.productId : item.name === product.name)?.quantity ?? 0;
    if (inCart >= sellableLimit(product)) {
      toast.info(sellableLimit(product) === 0
        ? t('op.pos.scan.outOfStock', { name: product.name })
        : t('op.pos.cart.allInCart', { name: product.name }));
      return false;
    }
    addProduct(product);
    return true;
  }, [cartItems, addProduct, toast, t]);

  const onScan = useCallback((code: string) => {
    const found = matchByBarcode(catalog, code);
    if (found) {
      if (pickProduct(found)) toast.success(t('op.pos.scan.added', { name: found.name }));
    } else if (catalog.length === 0) {
      // Каталог ещё едет: «штрих-код не привязан» здесь — неправда, товар может быть.
      toast.info(t('op.pos.scan.catalogLoading'));
    } else {
      toast.info(t('op.pos.scan.unknown'));
    }
  }, [catalog, pickProduct, toast, t]);

  useBarcodeScanner(!payOpen, onScan);




  /**
   * Узнать у сервера, прошла ли всё-таки оплата.
   *
   * Диалог заперт намеренно: после обрыва связи неизвестно, дошёл ли платёж, и отпустить кассира
   * пробивать чек заново — значит рискнуть списать деньги дважды. Но молчать об этом нельзя:
   * раньше единственным выходом из запертого окна было перезагрузить приложение.
   */
  const checkPaymentOutcome = async () => {
    const attempt = paymentAttemptRef.current;
    if (attempt?.saleId == null || backend === null) return;
    const label = t('op.pos.feedback.payment');
    setFeedback({ label, state: 'pending' });
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const sale = await clients.pos.getSale(attempt.saleId);
      const state = sale.state;
      if (state === 'paid') {
        paymentAttemptRef.current = null;
        setPaymentCloseLocked(false);
        setPayOpen(false);
        setFeedback({ label, state: 'confirmed', result: t('op.cash.done.paid') });
        await afterSale(backend);
        return;
      }
      // Продажа не оплачена — повторять безопасно, и окно можно отпустить.
      setPaymentCloseLocked(false);
      setFeedback({ label, state: 'failed', detail: t('op.pos.payment.notPaidYet') });
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectSettlementError(error, t) });
    }
  };

  const acceptPayment = async (payments: PaymentPartDto[]) => {
    setPaymentCloseLocked(true);
    setFeedback({ label: t('op.pos.feedback.payment'), state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.createPosSale) || !hasPermission(nextBackend.session, permissionNames.payPosSale)) {
        throw new Error(t('op.pos.error.noPermissionPayment'));
      }

      if (!shiftId) {
        throw new Error(t('op.pos.error.openShiftFirst'));
      }

      if (cartItems.length === 0 || cartItems.some((item) => !item.productId || item.source !== 'backend')) {
        throw new Error(t('op.pos.error.catalogNotLoaded'));
      }

      const clients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const attempt = paymentAttemptRef.current ?? { saleId: null, settlement: null };
      paymentAttemptRef.current = attempt;
      if (attempt.saleId === null) {
        const branchId = nextBackend.branchId;
        const draft = {
          organizationId: nextBackend.session.organizationId,
          shiftId,
          // Только товар и количество: имя, цену и сумму сервер берёт из каталога и присланному
          // не верит, а слать их значило бы делать вид, что стойка назначает цену.
          lines: cartItems.map((item) => ({
            productId: item.productId!,
            quantity: item.quantity
          })),
          playerAccountId: selectedPosPlayerId
        };
        const sale = await retryKeys.send('pos-sale', [branchId, draft], (idempotencyKey) =>
          clients.pos.createSale(branchId, { ...draft, idempotencyKey }));
        attempt.saleId = sale.posSaleId;
        if (!attempt.saleId) {
          throw new Error(t('op.pos.error.receiptNotConfirmed'));
        }
      }

      const saleId = attempt.saleId;
      const settlement = attempt.settlement ?? {
        organizationId: nextBackend.session.organizationId,
        payments: payments.map((part) => ({
          paymentMethod: part.paymentMethod,
          amount: {
            currencyCode: part.amount.currencyCode,
            minorUnits: part.amount.minorUnits
          }
        })),
        note: ''
      };
      attempt.settlement = settlement;
      const settle = () => retryKeys.send('pos-payment', [saleId, settlement], (idempotencyKey) =>
        clients.pos.settleSale(saleId, { ...settlement, idempotencyKey }));
      try {
        await settle();
      } catch (error) {
        if (!isOutcomeUnknown(error)) {
          throw error;
        }

        // The first request may have committed. Replay exactly once: same sale, same payload,
        // and retryKeys hands it the same idempotency key.
        await settle();
      }

      paymentAttemptRef.current = null;
      setPaymentCloseLocked(false);
      setPayOpen(false);
      setFeedback({ label: t('op.pos.feedback.payment'), state: 'confirmed', result: t('op.cash.done.paid') });
      await afterSale(nextBackend);
    } catch (error) {
      const attempt = paymentAttemptRef.current;
      // 409 — повод сверить чек; неизвестный исход — держать попытку; остальное — ответ сервера.
      let settlementOutcomeResolved = !isOutcomeUnknown(error) && !(error instanceof PlatformApiError && error.status === 409);
      if (error instanceof PlatformApiError && error.status === 409 && attempt?.saleId && backend !== null) {
        try {
          const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
          const authoritativeSale = await clients.pos.getSale(attempt.saleId);
          const authoritativeState = authoritativeSale.state;
          if (authoritativeState === 'paid') {
            paymentAttemptRef.current = null;
            setPaymentCloseLocked(false);
            setPayOpen(false);
            setFeedback({ label: t('op.pos.feedback.payment'), state: 'confirmed', result: t('op.cash.done.paid') });
            await afterSale(backend);
            return;
          }

          if (authoritativeState === 'voided' || authoritativeState === 'refunded') {
            paymentAttemptRef.current = null;
            setPaymentCloseLocked(false);
            setPayOpen(false);
            setFeedback({
              label: t('op.pos.feedback.payment'),
              state: 'failed',
              detail: t('op.pos.error.saleTerminal')
            });
            return;
          }

          const outOfStock = error.error === PosErrorCodeNames.OutOfStock;
          if (outOfStock && (authoritativeState === 'draft' || authoritativeState === 'pending_payment')) {
            // Пока чек стоял, товар разобрали: окно закрываем, чек приводим к остатку и называем товар.
            const fresh = await loadBackendPos(backend);
            const short = cartItems.filter((item) => {
              const product = fresh?.find((candidate) => candidate.productId === item.productId);
              return product !== undefined && item.quantity > sellableLimit(product);
            });
            paymentAttemptRef.current = null;
            setPaymentCloseLocked(false);
            setPayOpen(false);
            setFeedback({
              label: t('op.pos.feedback.payment'),
              state: 'failed',
              detail: short.length > 0
                ? t('op.pos.error.outOfStockNamed', { names: short.map((item) => item.name).join(', ') })
                : t('op.pos.error.outOfStock')
            });
            return;
          }

          if (authoritativeState === 'draft' || authoritativeState === 'pending_payment') {
            await loadBackendPos(backend, { preserveCartSnapshot: true });
            settlementOutcomeResolved = true;
          }
        } catch {
          // Reconciliation is best-effort, but the original settlement failure
          // remains actionable and the unresolved attempt must stay intact.
        }
      }
      if (attempt?.saleId && settlementOutcomeResolved) {
        // The next explicit click may carry corrected payment parts. Reuse the authoritative
        // sale; the server answered, so retryKeys has already let the old key go.
        attempt.settlement = null;
      }
      if (settlementOutcomeResolved) {
        setPaymentCloseLocked(false);
      }
      setFeedback({
        label: t('op.pos.feedback.payment'),
        state: 'failed',
        detail: projectSettlementError(error, t)
      });
    }
  };







  // Позиции чека для окна оплаты: товар (× кол-во, если больше одного) → сумма строки.
  const billLines: PaymentBillLine[] = cartItems.map((item) => ({
    label: item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name,
    amountMinorUnits: item.priceMinorUnits * item.quantity
  }));

  const Root = embedded ? 'section' : 'main';
  return (
    <Root className={embedded ? 'pos-screen pos-embed' : 'workspace-screen pos-screen'}>
      {!embedded && (
        <section className="screen-head pos-head">
          <div>
            <span>{t('op.pos.title')}</span>
            <h1>{t('op.pos.heading')}</h1>
          </div>
          <div className="screen-actions">
            <span className={`map-load-state ${loadStatus === 'backend' ? 'ready' : loadStatus}`}>{workspaceLoadStatusLabel(loadStatus, t('op.pos.platformConnected'), t)}</span>
          </div>
        </section>
      )}

      <section className="pos-layout">
        <section className="pos-panel pos-catalog-panel">
          <header className="pos-panel-title pos-panel-title--metrics">
            <div className="pos-panel-headings">
              <span>{t('op.pos.catalog.title')}</span>
            </div>
            <div className="pos-panel-metrics">
              {lowStockCount > 0 ? (
                <span className="warn">{t('op.pos.strip.stock')} <b>{t('op.pos.strip.stockLow', { count: lowStockCount })}</b></span>
              ) : (
                <span>{t('op.pos.strip.stock')} {t('op.pos.strip.stockOk')}</span>
              )}
              <span className="ui-scanner-badge" aria-label={t('op.pos.scan.active')}>
                <span className="ui-scanner-pulse" aria-hidden="true" />
                {t('op.pos.scan.active')}
              </span>
            </div>
          </header>
          <label className="ui-search-field pos-catalog-search">
            <Search size={14} />
            <input
              ref={searchRef}
              placeholder={t('op.pos.catalog.searchPlaceholder')}
              value={productSearch}
              onChange={(event) => setProductSearch(event.currentTarget.value)}
            />
          </label>
          <div className="pos-category-row" aria-label={t('op.pos.catalog.categoryLabel')}>
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                className={`ui-chip ui-chip--filter${activeCategory === category ? ' is-active' : ''}`}
                onClick={() => setActiveCategory(category)}
              >
                {category === CATEGORY_ALL ? categoryAll : category}
              </button>
            ))}
          </div>
          <div className="pos-catalog-grid">
            {loadStatus === 'failed' && catalog.length === 0 ? (
              <EmptyState
                className="pos-empty-state"
                title={t('op.pos.catalog.failedTitle')}
                next={{ kind: 'action', label: t('common.retry'), onClick: () => void loadBackendPos() }}
              />
            ) : visibleProducts.length === 0 ? (
              /* Опечатка в поиске читалась как «товар исчез из системы»: пустой результат
                 отбора выглядел ровно как пустой каталог. */
              catalogIsFiltered ? (
                <EmptyState
                  className="pos-empty-state"
                  title={t('op.pos.catalog.noMatchTitle')}
                  description={t('op.pos.catalog.noMatchHint')}
                  next={{ kind: 'action', label: t('op.empty.resetFilter'), onClick: () => { setProductSearch(''); setActiveCategory(CATEGORY_ALL); } }}
                />
              ) : loadStatus === 'backend' ? (
                // Товар в кассе не заводится: он приходит из каталога Управления.
                <EmptyState
                  className="pos-empty-state"
                  title={t('op.pos.catalog.emptyTitle')}
                  description={t('op.pos.catalog.emptyBackend')}
                  next={nextStepIn({ workspace: 'management', destination: 'goods' }, t('op.pos.catalog.emptyWhere'), t('op.nav.goto.goods'))}
                />
              ) : (
                <EmptyState className="pos-empty-state" title={t('op.pos.catalog.emptyTitle')} next={{ kind: 'elsewhere', hint: t('op.pos.catalog.emptyLoad') }} />
              )
            ) : (
              visibleProducts.map((product) => {
                const soldOut = sellableLimit(product) === 0;
                return (
                  <button key={`${product.productId ?? product.name}-${product.name}`} type="button" className="ui-card ui-card--interactive pos-product-card" title={product.name} disabled={soldOut} onClick={() => pickProduct(product)}>
                    <strong>{product.name}</strong>
                    <span>{product.category}</span>
                    <b><Money minorUnits={product.priceMinorUnits} currencyCode={currencyCode} /></b>
                    <em>{soldOut ? t('op.pos.catalog.outOfStock') : product.note}</em>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="pos-panel pos-sale-panel">
          <header className="pos-panel-title">
            <span>{t('op.pos.cart.title')}</span>
            {/* Открытая смена видна в шапке кассы; здесь говорим только о том, что мешает продать. */}
            {shiftId ? null : <strong className="pos-cart-shift-closed">{t('op.pos.cart.shiftClosed')}</strong>}
          </header>
          {/* КТО — клиент одной строкой; поиск разворачивается по «Выбрать» */}
          {selectedPosPlayer ? (
            <div className="pos-client-row">
              <UserRoundPlus size={17} />
              <div>
                <strong>{selectedPosPlayer.name}</strong>
                <em>{selectedPosPlayer.phoneNumber ? displayPhone(selectedPosPlayer.phoneNumber) : t('op.pos.cart.clientNoPhone')} · <span>{t('op.pos.cart.balanceLabel')}</span> <Money minorUnits={selectedPosPlayer.balanceMinorUnits} currencyCode={currencyCode} /></em>
              </div>
              <button
                type="button"
                className="pos-client-reset"
                aria-label={t('op.pos.cart.clientResetLabel')}
                onClick={() => {
                  setPlayerSearch('');
                  setSelectedPlayerId('');
                  setPosPlayers([]);
                  setClientPickerOpen(false);
                }}
              >
                <X size={15} />
              </button>
            </div>
          ) : clientPickerOpen ? (
            <div className="pos-client-pick">
              <label className="ui-search-field pos-client-search">
                <Search size={14} />
                <input
                  aria-label={t('op.pos.cart.clientSearchLabel')}
                  autoFocus
                  value={playerSearch}
                  disabled={backend !== null && !hasPermission(backend.session, permissionNames.viewPlayers)}
                  placeholder={t('op.pos.cart.clientSearchPlaceholder')}
                  onChange={(event) => setPlayerSearch(event.currentTarget.value)}
                />
                <button
                  type="button"
                  className="pos-client-reset"
                  aria-label={t('op.pos.cart.clientResetLabel')}
                  onClick={() => {
                    setPlayerSearch('');
                    setPosPlayers([]);
                    setClientPickerOpen(false);
                  }}
                >
                  <X size={15} />
                </button>
              </label>
              {playerSearchQuery.length > 1 && (
                <div className="pos-client-candidates" aria-label={t('op.pos.cart.clientsLabel')}>
                  {posPlayers.map((player) => (
                    <button
                      key={player.playerAccountId ?? player.name}
                      type="button"
                      className={player.playerAccountId === selectedPlayerId ? 'active' : undefined}
                      disabled={!player.playerAccountId || feedback.state === 'pending'}
                      onClick={() => {
                        setSelectedPlayerId(player.playerAccountId ?? '');
                        setClientPickerOpen(false);
                      }}
                    >
                      <strong>{player.name}</strong>
                      <span><Money minorUnits={player.balanceMinorUnits} currencyCode={currencyCode} /> · {t('op.pos.cart.clientDebt', { amount: formatMinorUnits(player.debtMinorUnits, currencyCode) })}</span>
                    </button>
                  ))}
                  {playerLoadStatus === 'loading' && <p>{t('op.pos.cart.clientSearching')}</p>}
                  {playerLoadStatus !== 'loading' && posPlayers.length === 0 && <p>{t('op.pos.cart.clientNotFound')}</p>}
                </div>
              )}
            </div>
          ) : (
            <>
            <div className="pos-client-row">
              <UserRoundPlus size={17} />
              <div>
                <strong>{t('op.pos.cart.clientGuest')}</strong>
                <em>{t('op.pos.cart.clientGuestSale')}</em>
              </div>
              <button
                type="button"
                className="pos-client-select"
                disabled={backend !== null && !hasPermission(backend.session, permissionNames.viewPlayers)}
                aria-describedby={clientPickBlocked.describedBy}
                onClick={() => setClientPickerOpen(true)}
              >
                {t('op.pos.cart.selectClientBtn')}
              </button>
            </div>
            {clientPickBlocked.hint}
            </>
          )}

          {backend !== null && selectedPosPlayer?.playerAccountId && hasPermission(backend.session, permissionNames.purchasePackage) && (
            <>
              {packageOptionsLoading && <p>{workspaceLoadStatusLabel('loading', '', t)}</p>}
              {packageOptionsError && <p role="alert">{packageOptionsError}</p>}
              {!packageOptionsLoading && !packageOptionsError && (
                <PackagePurchasePanel
                  // Своя панель на каждого клиента: «куплен» и ключ попытки принадлежат тому, кому
                  // продавали, и переходить на следующего клиента не должны.
                  key={selectedPosPlayerId}
                  backend={backend}
                  player={selectedPosPlayer as PlayerClientItem & { playerAccountId: string }}
                  options={packageOptions}
                  shiftOpen={shiftId.length > 0}
                  onPurchased={async () => {
                    onMoneyChanged?.();
                    await refreshPlayerWallet();
                  }}
                />
              )}
            </>
          )}

          {/* ЧТО — лента товаров */}
          <div className={cartItems.length === 0 ? 'pos-cart-list is-empty' : 'pos-cart-list'}>
            {cartItems.length === 0 ? (
              <article className="pos-cart-row empty">
                <div>
                  <strong>{t('op.pos.cart.emptyTitle')}</strong>
                  <span>{t('op.pos.cart.emptyHint')}</span>
                </div>
              </article>
            ) : (
              cartItems.map((item) => (
                <article key={`${item.productId ?? item.name}-${item.name}`} className="pos-cart-row interactive-row">
                  <div>
                    <strong>{item.name}</strong>
                    <span>{t('op.pos.cart.itemQty', { count: item.quantity })}</span>
                  </div>
                  <b><Money minorUnits={item.priceMinorUnits * item.quantity} currencyCode={currencyCode} /></b>
                  <span className="pos-cart-row-actions">
                    <IconButton
                      size="sm"
                      label={t('op.pos.cart.decrease', { name: item.name })}
                      onClick={() => changeQuantity(item, -1)}
                      icon={<Minus size={14} aria-hidden="true" />}
                    />
                    <IconButton
                      size="sm"
                      label={t('op.pos.cart.increase', { name: item.name })}
                      disabled={item.quantity >= sellableLimit(item)}
                      onClick={() => changeQuantity(item, 1)}
                      icon={<Plus size={14} aria-hidden="true" />}
                    />
                    <IconButton
                      size="sm"
                      label={t('op.pos.cart.remove', { name: item.name })}
                      onClick={() => changeQuantity(item, -item.quantity)}
                      icon={<X size={14} aria-hidden="true" />}
                    />
                  </span>
                </article>
              ))
            )}
          </div>

          {/* ИТОГ + ОПЛАТА — единый подвал расчёта */}
          <div className="pos-tender">
            <div className="pos-tender-total">
              <span>{t('op.pos.cart.total')}</span>
              <strong><Money minorUnits={cartTotalMinorUnits} currencyCode={currencyCode} /></strong>
            </div>
            <Button variant="primary" size="lg" className="pos-primary-action" disabled={!canAcceptPayment || feedback.state === 'pending'} onClick={() => {
              paymentAttemptRef.current = { saleId: null, settlement: null };
              setPayOpen(true);
            }}>{t('op.pos.payment.acceptBtn')}</Button>
            {paymentBlockedKey !== null && <p className="pos-tender-blocked" role="status">{t(paymentBlockedKey)}</p>}
            <Button className="pos-secondary-action" disabled={cartItems.length === 0} onClick={() => setCartItems([])}>{t('op.pos.payment.clearCartBtn')}</Button>
          </div>
        </section>
      </section>

      {payOpen && (
        <Dialog
          title={t('op.pos.checkout.title')}
          subtitle={selectedPosPlayer ? selectedPosPlayer.name : t('op.pos.cart.clientGuest')}
          closeDisabled={feedback.state === 'pending' || paymentCloseLocked}
          onClose={() => {
            if (feedback.state === 'pending' || paymentCloseLocked) {
              return;
            }
            paymentAttemptRef.current = null;
            setPayOpen(false);
          }}
        >
          <PaymentDialog
            intro={paymentCloseLocked && feedback.state === 'failed' ? t('op.pos.payment.ambiguous') : undefined}
            extraAction={paymentCloseLocked && feedback.state === 'failed'
              ? { label: t('op.pos.payment.checkOutcome'), onSelect: () => void checkPaymentOutcome() }
              : undefined}
            lines={billLines}
            dueLabel={t('op.pos.cart.total')}
            grandTotalMinorUnits={cartTotalMinorUnits}
            currencyCode={currencyCode}
            walletBalanceMinorUnits={selectedPosPlayer?.balanceMinorUnits ?? null}
            allowSplit
            disabled={feedback.state === 'pending'}
            draftDisabled={paymentCloseLocked}
            cancelDisabled={paymentCloseLocked}
            confirmVariant="accent"
            onCancel={() => {
              if (feedback.state === 'pending' || paymentCloseLocked) {
                return;
              }
              paymentAttemptRef.current = null;
              setPayOpen(false);
            }}
            onConfirm={acceptPayment}
          />
        </Dialog>
      )}
    </Root>
  );
}
