import { useCallback, useMemo, useRef, useState } from 'react';
import { nextStepIn } from '../navigationIntent';
import { useI18n } from '@afk4/i18n';
import { Boxes, Check, RotateCcw, Search } from 'lucide-react';
import { useDeferredFlag, Alert, Button, useLoadable, useToast } from '@afk4/ui/react';
import { useAdoptLoaded } from '../useAdoptLoaded';
import { useStockDraft } from './stockDrafts';
import { EmptyState, LoadFailureState, Money } from '../operatorPrimitives';
import { StockSkeleton } from './StockSkeleton';
import { StockHero } from './StockHero';
import { ScanSearchBar } from './ScanSearchBar';
import { signedCount } from './stockModel';
import { createAuthenticatedOperatorClients, requireBackend } from '../operatorHelpers';
import { projectOperatorError, type OperatorErrorProjection } from '../apiErrors';
import { PlatformApiError } from '../platformApi';
import { InventoryErrorCodeNames } from '@afk4/contracts';
import { retryKeys } from '../unsettledKeys';
import { hasPermission, permissionNames } from '../operatorPermissions';
import { matchByBarcode } from '../barcodeScanner';
import { useBarcodeScanner } from '../useBarcodeScanner';
import type { PosProductDto } from '../operatorApiClients';
import type { OperatorBackendContext } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';
import {
  setCounted, markFresh, resetCounts, markPosted,
  lineCounted, lineDiff, lineDiffSumMinorUnits, inventoryTotals, inventoryAdjustments, refreshCounts,
  type CountLine,
} from './inventoryModel';

type TrackedProduct = PosProductDto & { barcodes: string[] };
const NO_PRODUCTS: TrackedProduct[] = [];
const NO_LINES: CountLine[] = [];

type PostState = { kind: 'idle' } | { kind: 'posting' } | { kind: 'done'; count: number } | { kind: 'error'; detail: string };

export function InventoryWorkspace({
  backend,
  currencyCode,
  session,
  onStockChanged,
  refreshNonce = 0,
  active = true,
}: {
  backend: OperatorBackendContext | null;
  currencyCode: string;
  session: OperatorAuthSession | null;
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

  const draftKey = `inventory:${session?.staffUserId ?? ''}:${backend?.branchId ?? ''}`;
  const [lines, setLines] = useStockDraft<CountLine[]>(`${draftKey}:lines`, NO_LINES);
  const [search, setSearch] = useState('');
  const [post, setPost] = useStockDraft<PostState>(`${draftKey}:post`, { kind: 'idle' });
  const [reloadNonce, setReloadNonce] = useState(0);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  const enabled = canManage && clients !== null && backend !== null;
  // Пересчёт — черновик поверх каталога: свежий каталог (после списания на других вкладках, продажи в
  // баре) обновляет учётные остатки, а введённое не стирает.
  const loaded = useLoadable<TrackedProduct[], OperatorErrorProjection>(
    async () => (await clients!.pos.getCatalog(backend!.branchId)).map((p) => ({ ...p, barcodes: p.barcodes ?? [] })),
    [clients, backend?.branchId],
    { enabled, quietDeps: [reloadNonce, refreshNonce], projectError: (error) => projectOperatorError(error, t) }
  );
  const loading = enabled && loaded.status === 'loading';
  const loadError = loaded.status === 'error' ? loaded.error : null;
  const catalog = loaded.status === 'ready' ? loaded.data : NO_PRODUCTS;
  useAdoptLoaded(loaded.status === 'ready' ? loaded.data : null, (projected) => {
    setLines((current) => refreshCounts(current, projected));
    // Отказ проведения остаётся на виду: каталог перечитан именно из-за него.
    setPost((current) => (current.kind === 'error' || current.kind === 'posting' ? current : { kind: 'idle' }));
  });

  const trackedCatalog = useMemo(() => catalog.filter((p) => p.trackStock), [catalog]);

  const onScan = useCallback((code: string) => {
    const found = matchByBarcode(trackedCatalog, code);
    if (!found) { toast.info(t('op.pos.scan.unknown')); return; }
    const productId = found.productId;
    setLines((cur) => markFresh(cur, productId));
    setSearch(''); // снять фильтр, чтобы отсканированная строка точно была видна и подсвечена
    const el = inputRefs.current.get(productId);
    if (el) { el.focus(); el.scrollIntoView?.({ block: 'nearest' }); el.select?.(); }
  }, [trackedCatalog, toast, t]);

  useBarcodeScanner(active && canManage && !loading, onScan);

  const showSkeleton = useDeferredFlag(loading);

  if (!canManage) {
    return <section className="stock-inventory"><Alert spaced role="status">{t('op.stock.inventory.noPermission')}</Alert></section>;
  }
  if (loading && lines.length === 0) {
    return showSkeleton
      ? <StockSkeleton sectionClass="stock-inventory" label={t('op.stock.inventory.loading')} />
      : <div className="stock-layout" />;
  }
  if (loadError) {
    return <div className="stock-layout"><section className="stock-inventory"><LoadFailureState title={t('op.management.state.errorTitle')} failure={loadError} onRetry={loaded.retry} /></section></div>;
  }

  const totals = inventoryTotals(lines);
  const adjustments = inventoryAdjustments(lines);
  const posting = post.kind === 'posting';
  const pct = totals.trackedCount === 0 ? 0 : Math.round((totals.countedCount / totals.trackedCount) * 100);
  const unit = t('op.stock.col.unit');
  const hasCounts = lines.some((l) => lineCounted(l) !== null);

  const query = search.trim().toLowerCase();
  const visibleLines = query
    ? lines.filter((l) => l.name.toLowerCase().includes(query) || l.sku.toLowerCase().includes(query))
    : lines;


  const postInventory = async () => {
    if (adjustments.length === 0 || posting) return;
    const nextBackend = requireBackend(backend, t);
    const api = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
    const reason = t('op.stock.inventory.reasonBase');
    setPost({ kind: 'posting' });
    let posted = 0;
    try {
      for (const adj of adjustments) {
        const movement = {
          organizationId: nextBackend.session.organizationId,
          productId: adj.productId,
          movementType: 'adjustment',
          quantityDelta: adj.quantityDelta,
          unitCost: { currencyCode, minorUnits: adj.unitCostMinorUnits },
          reason,
          expectedStockOnHand: adj.expectedStockOnHand
        };
        // Строка, ответ на которую потерялся, при повторе уйдёт с тем же ключом и не проведётся дважды.
        await retryKeys.send('stock-movement-create', [nextBackend.branchId, movement], (idempotencyKey) =>
          api.inventory.createStockMovement(nextBackend.branchId, { ...movement, idempotencyKey }));
        // Учётный := факт, чтобы ретрай при сбое не провёл строку дважды.
        setLines((cur) => markPosted(cur, adj.productId));
        posted += 1;
      }
      setPost({ kind: 'done', count: posted });
      setLines(resetCounts); // пересчёт проведён, черновик пуст
      toast.info(t('op.stock.inventory.posted', { count: posted })); // переживёт сброс post-состояния при рефетче
      setReloadNonce((n) => n + 1); // свежие учётные остатки + сброс пересчёта
      onStockChanged?.(); // обновить метрики в шапке раздела
    } catch (error) {
      const stockChanged = error instanceof PlatformApiError && error.code === InventoryErrorCodeNames.StockChanged;
      const partial = posted > 0 ? t('op.stock.partial', { posted, total: adjustments.length }) : null;
      const reason = stockChanged || partial === null ? projectOperatorError(error, t).detail : null;
      setPost({ kind: 'error', detail: [partial, reason].filter(Boolean).join(' ') });
      // Остаток изменился (продажа в баре): берём свежий, такие строки просим пересчитать.
      if (stockChanged) {
        setReloadNonce((n) => n + 1);
        onStockChanged?.();
      }
    }
  };

  return (
    <div className="stock-layout">
      <section className="stock-inventory">
        <ScanSearchBar
          icon={<Search size={14} aria-hidden="true" />}
          value={search}
          onChange={setSearch}
          placeholder={t('op.stock.inventory.search')}
          ariaLabel={t('op.stock.inventory.search')}
          trailing={hasCounts ? (
            <Button variant="ghost" size="sm" disabled={posting} onClick={() => setLines((c) => resetCounts(c))}>
              <RotateCcw size={13} aria-hidden="true" />
              {t('op.stock.inventory.reset')}
            </Button>
          ) : undefined}
        />

        <div className="recv-doc" aria-label={t('op.stock.inventory.title')}>
          <h2>{t('op.stock.inventory.title')}</h2>
          {lines.length === 0 ? (
            <EmptyState
              icon={<Boxes size={28} aria-hidden="true" />}
              title={t('op.stock.noTracked')}
              next={nextStepIn({ workspace: 'management', destination: 'goods' }, t('op.empty.trackStockWhere'), t('op.nav.goto.goods'))}
            />
          ) : (
            <>
              <div className="inv-cols" aria-hidden="true">
                <span />
                <span>{t('op.stock.inventory.colItem')}</span>
                <span className="r">{t('op.stock.inventory.colSystem')}</span>
                <span className="r">{t('op.stock.inventory.colFact')}</span>
                <span className="r">{t('common.difference')}</span>
                <span className="r">{t('common.amount')}</span>
              </div>
              <ul className="inv-lines">
                {visibleLines.length === 0 && (
                  <li>
                    <EmptyState
                      inline
                      className="recv-noresults"
                      title={t('op.stock.levels.emptyFiltered')}
                      next={{ kind: 'action', label: t('op.empty.resetFilter'), onClick: () => setSearch('') }}
                    />
                  </li>
                )}
                {visibleLines.map((line) => {
                  const diff = lineDiff(line);
                  const sum = lineDiffSumMinorUnits(line);
                  const pending = diff === null;
                  const hasDiff = diff !== null && diff !== 0;
                  const diffClass = pending ? 'none' : diff === 0 ? 'zero' : diff < 0 ? 'minus' : 'plus';
                  return (
                    <li key={line.productId} className={`inv-row${line.fresh ? ' fresh' : ''}${hasDiff ? ' diff' : ''}${pending ? ' pending' : ''}`}>
                      <Boxes size={15} aria-hidden="true" />
                      <div className="inv-name">
                        <strong>{line.name}</strong>
                        <em>{line.sku}{line.movedCount !== undefined ? ` · ${t('op.stock.inventory.moved', { was: line.movedCount })}` : ''}</em>
                      </div>
                      <div className="inv-sys">{line.systemQty}</div>
                      <div className={`inv-fact${pending ? ' empty' : ''}`}>
                        <input
                          inputMode="numeric"
                          aria-label={`${t('op.stock.inventory.colFact')}: ${line.name}`}
                          placeholder="—"
                          value={line.countedText}
                          ref={(el) => { if (el) inputRefs.current.set(line.productId, el); else inputRefs.current.delete(line.productId); }}
                          onChange={(event) => { const v = event.currentTarget.value; setLines((c) => setCounted(c, line.productId, v)); }}
                        />
                      </div>
                      <div className={`inv-diff ${diffClass}`}>
                        {pending ? t('op.stock.inventory.notCounted') : signedCount(diff)}
                      </div>
                      <div className={`inv-sum ${diffClass}`}>
                        {pending || diff === 0
                          ? '—'
                          : <Money minorUnits={sum} currencyCode={currencyCode} signed />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </section>

      <aside className="stock-summary">
        <section className="stock-section">
          <h3 className="ctx-title">{t('op.stock.inventory.progressTitle')}</h3>
          <div className="inv-prog"><i style={{ width: `${pct}%` }} /></div>
          <div className="inv-progtxt"><span>{t('op.stock.inventory.counted')}</span><b>{totals.countedCount} / {totals.trackedCount} · {pct}%</b></div>
        </section>

        <StockHero
          label={t('op.stock.inventory.netCost')}
          // Ничего не пересчитано — итога ещё нет: «—», а не «0 с.», которое читалось бы как «сошлось».
          value={<Money minorUnits={totals.countedCount === 0 ? null : totals.netSumMinorUnits} currencyCode={currencyCode} signed={totals.netSumMinorUnits !== 0} />}
          tone={totals.netSumMinorUnits < 0 ? 'attention' : totals.netSumMinorUnits > 0 ? 'ok' : 'muted'}
        />

        <section className="stock-section">
          <div className="mv"><span>{t('op.stock.inventory.discrepancies')}</span><b>{totals.discrepancies}</b></div>
          {/* Нулевая недостача — прочерк, а не «−0 шт. · 0 с.». */}
          <div className="mv"><span>{t('op.stock.inventory.shortage')}</span>{totals.shortageUnits > 0 ? <b className="warning-text">{signedCount(-totals.shortageUnits)} {unit} · <Money minorUnits={totals.shortageSumMinorUnits} currencyCode={currencyCode} /></b> : <b className="ui-money--muted">—</b>}</div>
          <div className="mv"><span>{t('op.stock.inventory.surplus')}</span>{totals.surplusUnits > 0 ? <b className="inv-pos">{signedCount(totals.surplusUnits)} {unit} · <Money minorUnits={totals.surplusSumMinorUnits} currencyCode={currencyCode} /></b> : <b className="ui-money--muted">—</b>}</div>
          <Button variant="primary" block disabled={adjustments.length === 0 || posting} onClick={postInventory}>
            <Check size={16} aria-hidden="true" />
            {posting ? t('op.stock.inventory.posting') : t('op.stock.inventory.post')}
          </Button>
          <p className="ctx-note">{t('op.stock.inventory.willCreate', { count: adjustments.length })}</p>
          {post.kind === 'done' && <p className="recv-status ok">{t('op.stock.inventory.posted', { count: post.count })}</p>}
          {post.kind === 'error' && <p className="recv-status err" role="alert">{post.detail}</p>}
        </section>
      </aside>
    </div>
  );
}
