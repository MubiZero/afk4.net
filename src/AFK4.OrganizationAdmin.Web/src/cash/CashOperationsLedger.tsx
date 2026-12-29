import { useMemo, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { Download, Search } from 'lucide-react';
import { Button, Select, useLoadable } from '@afk4/ui/react';
import {
  cashOperationTypeLabel,
  cashReasonLabel,
  createAuthenticatedOperatorClients,
  downloadTextFile,
  lastMonthExportQuery,
  formatDateTime,
  formatTime
} from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { EmptyState, Money, PartialLoadFailure } from '../operatorPrimitives';
import type { OperatorBackendContext } from '../operatorTypes';
import type { CashOperationReportResultDto, CashOperationReportRowDto } from '../operatorApiClients';
import { CashMetricStrip, CashRegisterRows, CashTerminalSkeleton, CashTerminalSplit } from './CashTerminalFrame';
import { DeferredSkeleton, SkeletonLine } from '../LoadingSkeleton';
import { filterCashOperationRows } from './cashTerminalModel';

interface LedgerReports {
  getCashOperationReport(branchId: string, query?: { limit?: number }): Promise<CashOperationReportResultDto>;
}

// Поисковая лента приходно-расходных кассовых операций (cash_in/cash_out) поверх getCashOperationReport.
// Сетку методов оплаты НЕ дублируем — она в кокпите «Смена» (inflow). Действия (внести/изъять) — в шапке.
export function CashOperationsLedger({
  backend,
  branchId,
  currencyCode,
  shiftNonce = 0,
  reports: injectedReports
}: {
  backend: OperatorBackendContext | null;
  branchId: string;
  currencyCode: string;
  shiftNonce?: number;
  reports?: LedgerReports;
}) {
  const { t, locale } = useI18n();
  const reports = useMemo(
    () => injectedReports ?? (backend ? createAuthenticatedOperatorClients(backend.config, backend.session).shifts : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session, injectedReports]
  );

  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [query, setQuery] = useState('');
  const [operationType, setOperationType] = useState('all');
  const [selectedId, setSelectedId] = useState('');

  const loaded = useLoadable(
    (signal) => (injectedReports ?? createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).shifts).getCashOperationReport(branchId, { limit: 50 }),
    [reports, branchId, shiftNonce],
    { enabled: reports !== null, projectError: (error) => projectOperatorError(error, t) }
  );
  const report = loaded.status === 'ready' ? loaded.data : null;
  const loading = loaded.status === 'loading';
  const loadError = loaded.status === 'error' ? loaded.error : null;

  const rows: CashOperationReportRowDto[] = report?.rows ?? [];
  const filtered = filterCashOperationRows(rows, query, operationType, (type) => cashOperationTypeLabel(type, t));
  const selected = filtered.find((row) => row.operationId === selectedId) ?? null;

  const exportCsv = async () => {
    if (backend === null) return;
    setExporting(true);
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const period = lastMonthExportQuery(locale);
      downloadTextFile(`afk4-cash-operations-${period.fromDate}-${period.toDate}.csv`, await clients.shifts.exportCashOperationReportCsv(branchId, period), 'text/csv;charset=utf-8');
      setExportError(null);
    } catch (error) {
      setExportError(projectOperatorError(error, t).detail);
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <DeferredSkeleton>
        <CashTerminalSkeleton
          className="cash-operations-terminal"
          metrics={3}
          search
          inspectorHint={t('op.cash.journal.selectHint')}
          row={
            <div className="ui-ledger-row cash-operation-row">
              <span className="ui-ledger-time"><SkeletonLine width="3em" /></span>
              <div className="ui-ledger-body"><span className="ui-ledger-title"><SkeletonLine width="7em" /></span><span className="ui-ledger-detail"><SkeletonLine width="12em" /></span></div>
              <span className="ui-ledger-aside"><SkeletonLine width="4em" /></span>
            </div>
          }
        />
      </DeferredSkeleton>
    );
  }
  if (loadError) return <section className="cash-ledger-failure"><PartialLoadFailure text={loadError.detail} failure={loadError} onRetry={loaded.retry} /></section>;

  return (
    <section className="cash-operations-terminal">
      <CashMetricStrip ariaLabel={t('op.cash.journal.metricsAria')} items={[
        { label: t('op.cash.journal.net'), value: <Money minorUnits={report?.netCashTotal.minorUnits ?? 0} currencyCode={currencyCode} /> },
        { label: t('op.cash.journal.cashIn'), value: <Money minorUnits={report?.cashInTotal.minorUnits ?? 0} currencyCode={currencyCode} /> },
        { label: t('op.cash.journal.cashOut'), value: <Money minorUnits={report?.cashOutTotal.minorUnits ?? 0} currencyCode={currencyCode} /> }
      ]} />
      <CashTerminalSplit
          inspectorLabel={t('op.cash.inspector.aria')}
        inspectorOpen={selected !== null}
        onCloseInspector={() => setSelectedId('')}
        register={<>
          <div className="cash-ledger-search">
            <Search size={14} aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder={t('op.cash.journal.searchPlaceholder')} aria-label={t('op.cash.journal.searchPlaceholder')} />
            <Select
              value={operationType}
              onChange={setOperationType}
              aria-label={t('op.cash.journal.typeFilter')}
              options={[
                { value: 'all', label: t('op.cash.journal.typeAll') },
                { value: 'cash_in', label: t('op.cash.journal.cashIn') },
                { value: 'cash_out', label: t('op.cash.journal.cashOut') }
              ]}
            />
            <span className="cash-ledger-result-count">{t('op.cash.journal.operationCount', { count: filtered.length })}</span>
            <Button size="sm" busy={exporting} onClick={() => void exportCsv()}><Download size={14} aria-hidden="true" />{t('op.cash.journal.export')}</Button>
          </div>
          {exportError && <p className="cash-export-error" role="alert">{exportError}</p>}
          {filtered.length === 0 ? (rows.length === 0
            ? <EmptyState inline className="cash-shift-empty-note cash-ledger-empty" title={t('op.cash.journal.empty')} next={{ kind: 'calm', hint: t('op.cash.journal.emptyHint') }} />
            : <EmptyState inline className="cash-shift-empty-note cash-ledger-empty" title={t('op.cash.journal.noMatch')} next={{ kind: 'action', label: t('op.empty.resetFilter'), onClick: () => { setQuery(''); setOperationType('all'); } }} />) : <CashRegisterRows rows={filtered} selectedId={selectedId} getId={(row) => row.operationId} onSelect={setSelectedId} ariaLabel={t('op.cash.journal.registerAria')} renderRow={(row) => {
            return <div className="ui-ledger-row cash-operation-row">
                <span className="ui-ledger-time">{formatTime(row.createdAtUtc)}</span>
                <div className="ui-ledger-body">
                  <span className="ui-ledger-title">{cashOperationTypeLabel(row.operationType || 'cash', t)}</span>
                  <span className="ui-ledger-detail">{cashReasonLabel(row.reason, t)}</span>
                </div>
                <span className="ui-ledger-aside">
                  <Money minorUnits={row.cashImpact.minorUnits} currencyCode={currencyCode} signed />
                </span>
              </div>;
          }} />}
        </>}
        inspector={selected ? <div className="cash-operation-inspector">
          <p>{cashOperationTypeLabel(selected.operationType || 'cash', t)}</p>
          <h2>{cashReasonLabel(selected.reason, t) || '—'}</h2>
          <strong><Money minorUnits={selected.cashImpact.minorUnits} currencyCode={currencyCode} signed /></strong>
          <dl>
            {/* Полный номер нужен поддержке, а не кассиру: на виду короткий, целиком — по наведению. */}
            <div><dt>{t('op.cash.journal.operationId')}</dt><dd title={selected.operationId}>{selected.operationId.slice(0, 8).toUpperCase()}</dd></div>
            <div><dt>{t('common.time')}</dt><dd>{formatDateTime(selected.createdAtUtc)}</dd></div>
            <div><dt>{t('common.staff')}</dt><dd>{selected.createdByDisplayName || '—'}</dd></div>

          </dl>
        </div> : <p className="cash-inspector-empty">{t('op.cash.journal.selectHint')}</p>}
      />
    </section>
  );
}
