import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAfterPosting, useStockDraft } from './stockDrafts';
import { useI18n } from '@afk4/i18n';
import { Boxes, Check, Minus, Plus, Search, X } from 'lucide-react';
import { useDeferredFlag, Alert, Button, Field, useLoadable, useToast } from '@afk4/ui/react';
import { EmptyState, LoadFailureState, Money } from '../operatorPrimitives';
import { StockSkeleton } from './StockSkeleton';
import { StockHero } from './StockHero';
import { ScanSearchBar } from './ScanSearchBar';
import { useBlockedReason } from '@afk4/ui/react';
import { createAuthenticatedOperatorClients, requireBackend } from '../operatorHelpers';
import { projectOperatorError, type OperatorErrorProjection } from '../apiErrors';
import { retryKeys } from '../unsettledKeys';
import { hasPermission, permissionNames } from '../operatorPermissions';
import { matchByBarcode } from '../barcodeScanner';
import { useBarcodeScanner } from '../useBarcodeScanner';
import type { PosProductDto } from '../operatorApiClients';
import type { OperatorBackendContext } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';
import {
  addOrAccumulate, removeLine, setQuantity, setUnitCostText,
  lineSubtotalMinorUnits, lineUnitCostMinorUnits, receiptTotals, receiptReason,
  type ReceiptLine,
} from './receivingModel';

// Проекция каталога с полем barcodes для matchByBarcode.
type TrackedProduct = PosProductDto & { barcodes: string[] };

const NO_PRODUCTS: TrackedProduct[] = [];
const NO_LINES: ReceiptLine[] = [];

type PostState = { kind: 'idle' } | { kind: 'posting' } | { kind: 'done'; count: number } | { kind: 'error'; detail: string; stale: boolean };

export function ReceivingWorkspace({
  backend,
  currencyCode,
  session,
  preload,
  onConsumePreload,
  onStockChanged,
  refreshNonce = 0,
  active = true,
}: {
  backend: OperatorBackendContext | null;
  currencyCode: string;
  session: OperatorAuthSession | null;
  preload: { productId: string } | null;
  onConsumePreload: () => void;
  onStockChanged?: () => void;
  refreshNonce?: number;
  active?: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const canManage = hasPermission(session, permissionNames.manageInventoryStock);

  const clients = useMemo(
    () => (backend && canManage ? createAuthenticatedOperatorClients(backend.config, backend.session) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session, canManage]
  );

  const draftKey = `receiving:${session?.staffUserId ?? ''}:${backend?.branchId ?? ''}`;
  const [lines, setLines] = useStockDraft<ReceiptLine[]>(`${draftKey}:lines`, NO_LINES);
  const [search, setSearch] = useState('');
  const [supplier, setSupplier] = useStockDraft(`${draftKey}:supplier`, '');
  const [invoiceNo, setInvoiceNo] = useStockDraft(`${draftKey}:invoice`, '');
  const [post, setPost] = useStockDraft<PostState>(`${draftKey}:post`, { kind: 'idle' });
  // Пустую накладную провести нельзя — и кнопка говорит почему, а не гаснет молча.
  const postBlocked = useBlockedReason(lines.length === 0 ? t('op.stock.receiving.postNeedsLines') : null);

  const [reloadNonce, setReloadNonce] = useState(0);
  useAfterPosting(post.kind === 'posting', post.kind === 'done' || (post.kind === 'error' && post.stale), useCallback(() => {
    setReloadNonce((n) => n + 1);
    onStockChanged?.();
  }, [onStockChanged]));

  const enabled = canManage && clients !== null && backend !== null;
  const loaded = useLoadable<TrackedProduct[], OperatorErrorProjection>(
    async () => (await clients!.pos.getCatalog(backend!.branchId)).map((p) => ({ ...p, barcodes: p.barcodes ?? [] })),
    [clients, backend?.branchId],
    { enabled, quietDeps: [reloadNonce, refreshNonce], projectError: (error) => projectOperatorError(error, t) }
  );
  const loading = enabled && loaded.status === 'loading';
  const loadError = loaded.status === 'error' ? loaded.error : null;
  const catalog = loaded.status === 'ready' ? loaded.data : NO_PRODUCTS;

  // Только товары с учётом остатка — приходовать имеет смысл только их.
  const trackedCatalog = useMemo(() => catalog.filter((p) => p.trackStock), [catalog]);

  const onScan = useCallback((code: string) => {
    const found = matchByBarcode(trackedCatalog, code);
    if (found) {
      setLines((cur) => addOrAccumulate(cur, found));
    } else {
      toast.info(t('op.pos.scan.unknown'));
    }
  }, [trackedCatalog, toast, t]);

  useBarcodeScanner(active && canManage && !loading, onScan);

  // Преднабор товара (переход с Остатков по ＋). Срабатывает один раз, когда каталог загружен.
  useEffect(() => {
    if (!preload || loading) return;
    const product = trackedCatalog.find((p) => p.productId === preload.productId);
    if (product) setLines((current) => addOrAccumulate(current, product));
    onConsumePreload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preload, loading, trackedCatalog]);

  const showSkeleton = useDeferredFlag(loading);

  if (!canManage) {
    return <section className="stock-receiving"><Alert spaced role="status">{t('op.stock.receiving.noPermission')}</Alert></section>;
  }
  if (loading && catalog.length === 0) {
    return showSkeleton
      ? <StockSkeleton sectionClass="stock-receiving" label={t('op.stock.receiving.loading')} />
      : <div className="stock-layout" />;
  }
  if (loadError) {
    return <div className="stock-layout"><section className="stock-receiving"><LoadFailureState title={t('op.management.state.errorTitle')} failure={loadError} onRetry={loaded.retry} /></section></div>;
  }

  const query = search.trim().toLowerCase();
  const results = query
    ? trackedCatalog.filter((p) => p.name.toLowerCase().includes(query) || p.sku.toLowerCase().includes(query)).slice(0, 6)
    : [];

  const addProduct = (product: TrackedProduct) => {
    setLines((current) => addOrAccumulate(current, product));
    setSearch('');
    // Идущее проведение не сбрасывается: иначе кнопка ожила бы и отправила накладную второй раз.
    setPost((current) => (current.kind === 'posting' ? current : { kind: 'idle' }));
  };

  const totals = receiptTotals(lines);

  const postReceipt = async () => {
    if (lines.length === 0 || post.kind === 'posting') return;
    const nextBackend = requireBackend(backend, t);
    const api = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
    const reason = receiptReason(t('op.stock.receiving.reasonBase'), supplier, invoiceNo);
    setPost({ kind: 'posting' });
    let posted = 0;
    try {
      for (const line of lines) {
        const movement = {
          organizationId: nextBackend.session.organizationId,
          productId: line.productId,
          movementType: 'purchase',
          quantityDelta: line.quantity,
          unitCost: { currencyCode, minorUnits: lineUnitCostMinorUnits(line) },
          reason
        };
        // Строка остаётся в приёмке при сбое — повтор с тем же ключом не оприходует её дважды.
        await retryKeys.send('stock-movement-create', [nextBackend.branchId, movement], (idempotencyKey) =>
          api.inventory.createStockMovement(nextBackend.branchId, { ...movement, idempotencyKey }));
        // Проведённая строка уходит из накладной сразу: если экран в это время закроют, в черновике
        // не останется того, что уже на складе.
        setLines((current) => current.filter((item) => item.productId !== line.productId));
        posted += 1;
      }
      setSupplier('');
      setInvoiceNo('');
      setPost({ kind: 'done', count: posted });
    } catch (error) {
      setPost(posted > 0
        ? { kind: 'error', detail: t('op.stock.partial', { posted, total: lines.length }), stale: true }
        : { kind: 'error', detail: projectOperatorError(error, t).detail, stale: false });
    }
  };

  const posting = post.kind === 'posting';

  return (
    <div className="stock-layout">
      {/* ── Документ прихода ── */}
      <section className="stock-receiving">
        <ScanSearchBar
          icon={<Search size={14} aria-hidden="true" />}
          value={search}
          onChange={setSearch}
          placeholder={t('op.stock.receiving.search')}
          ariaLabel={t('op.stock.receiving.addLabel')}
        />
        {trackedCatalog.length === 0 && (
          <p className="recv-noresults">{t('op.stock.noTracked')}</p>
        )}
        {query && trackedCatalog.length > 0 && (
          <ul className="recv-results">
            {results.length === 0
              ? <li className="recv-noresults">{t('op.stock.receiving.noResults')}</li>
              : results.map((product) => (
                <li key={product.productId}>
                  <button type="button" onClick={() => addProduct(product)}>
                    <Plus size={14} aria-hidden="true" />
                    <strong>{product.name}</strong>
                    <em>{product.sku}</em>
                  </button>
                </li>
              ))}
          </ul>
        )}

        <div className="recv-doc" aria-label={t('op.stock.receiving.linesTitle')}>
          <h2>{t('op.stock.receiving.linesTitle')}</h2>
          {lines.length === 0 ? (
            <EmptyState
              icon={<Boxes size={28} aria-hidden="true" />}
              title={t('op.stock.receiving.empty')}
              // Без товаров с учётом остатков поиск выше пуст, и звать к нему — тупик.
              next={{ kind: 'elsewhere', hint: trackedCatalog.length === 0 ? t('op.empty.trackStockWhere') : t('op.stock.receiving.emptyHint') }}
            />
          ) : (
            <>
              <div className="recv-cols" aria-hidden="true">
                <span />
                <span>{t('op.stock.receiving.colItem')}</span>
                <span>{t('op.stock.receiving.colQty')}</span>
                <span className="r">{t('op.stock.receiving.colCost')}</span>
                <span className="r">{t('op.stock.receiving.colSum')}</span>
                <span />
              </div>
              <ul className="recv-lines">
                {lines.map((line) => (
                  <li key={line.productId} className={`recv-row${line.fresh ? ' fresh' : ''}`}>
                    <Boxes size={15} aria-hidden="true" />
                    <div className="recv-name">
                      <strong>{line.name}</strong>
                      <em>{line.sku}</em>
                    </div>
                    <div className="recv-step">
                      <button type="button" aria-label="−" onClick={() => setLines((c) => setQuantity(c, line.productId, line.quantity - 1))}><Minus size={14} aria-hidden="true" /></button>
                      <input
                        inputMode="numeric"
                        aria-label={t('op.stock.receiving.colQty')}
                        value={String(line.quantity)}
                        onChange={(event) => {
                          const next = Number(event.currentTarget.value);
                          if (Number.isFinite(next)) setLines((c) => setQuantity(c, line.productId, next));
                        }}
                      />
                      <button type="button" aria-label="+" onClick={() => setLines((c) => setQuantity(c, line.productId, line.quantity + 1))}><Plus size={14} aria-hidden="true" /></button>
                    </div>
                    <div className="recv-cost">
                      <input
                        inputMode="decimal"
                        aria-label={t('op.stock.receiving.colCost')}
                        value={line.unitCostText}
                        onChange={(event) => {
                          const text = event.currentTarget.value;
                          setLines((c) => setUnitCostText(c, line.productId, text));
                        }}
                      />
                      <span className="recv-cost-cur">{currencyCode}</span>
                    </div>
                    <div className="recv-sum"><Money minorUnits={lineSubtotalMinorUnits(line)} currencyCode={currencyCode} /></div>
                    <Button variant="danger" size="sm" aria-label={t('op.stock.receiving.remove')} onClick={() => setLines((c) => removeLine(c, line.productId))}>
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>

      {/* ── Накладная (правая колонка) ── */}
      <aside className="stock-summary">
        <section className="stock-section">
          <h3 className="ctx-title">{t('op.stock.receiving.invoiceTitle')}</h3>
          <Field label={t('op.stock.receiving.supplier')}>
            <input value={supplier} disabled={posting} onChange={(event) => setSupplier(event.currentTarget.value)} />
          </Field>
          <Field label={t('op.stock.receiving.invoiceNo')}>
            <input value={invoiceNo} disabled={posting} placeholder={t('op.stock.receiving.invoiceNoHint')} onChange={(event) => setInvoiceNo(event.currentTarget.value)} />
          </Field>
        </section>

        <StockHero
          label={t('op.stock.receiving.totalSum')}
          value={<Money minorUnits={totals.sumMinorUnits} currencyCode={currencyCode} />}
          tone={lines.length > 0 ? 'neutral' : 'muted'}
        />

        <section className="stock-section">
          <div className="mv"><span>{t('op.stock.receiving.totalPositions')}</span><b>{totals.positions}</b></div>
          <div className="mv"><span>{t('op.stock.receiving.totalUnits')}</span><b>{totals.units}</b></div>
          <Button variant="primary" block disabled={lines.length === 0 || posting} aria-describedby={postBlocked.describedBy} onClick={postReceipt}>
            <Check size={16} aria-hidden="true" />
            {posting ? t('op.stock.receiving.posting') : t('op.stock.receiving.post')}
          </Button>
          {postBlocked.hint}
          {post.kind === 'done' && <p className="recv-status ok">{t('op.stock.receiving.posted', { count: post.count })}</p>}
          {post.kind === 'error' && <p className="recv-status err" role="alert">{post.detail}</p>}
        </section>
      </aside>
    </div>
  );
}
