import { useState, type JSX } from 'react';
import { useI18n } from '@afk4/i18n';
import { cashReasonLabel, downloadTextFile, type TFunc } from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { ledgerTypeLabel } from '../players/playersModel';
import { EmptyState, PartialLoadFailure } from '../operatorPrimitives';
import { Money, useLoadable } from '@afk4/ui/react';
import type { CashOperationReportRowDto } from '@afk4/contracts';
import type { ReportShiftRowDto } from '../api/clients/reports';
import type { OperatorBackendContext } from '../operatorTypes';
import { ReportBody, ReportRangeControls, ReportScreen } from './ReportRangeControls';
import { SkeletonLine } from '../LoadingSkeleton';
import { todayReportRange, toReportQuery, type ReportDateRange } from './reportRange';
import { createDetailReportClients, createReportClients } from './reportClient';
import { useReportData } from './useReportData';

export function ShiftCashReport({ backend, currencyCode }: { backend: OperatorBackendContext | null; currencyCode: string }): JSX.Element {
  const { t, formatDate, locale } = useI18n();
  const [range, setRange] = useState<ReportDateRange>(() => todayReportRange());
  const [chosenId, setChosenId] = useState<string | null>(null);
  const { state, data, refreshing, error, reload } = useReportData(
    backend ? (signal) => createReportClients(backend, signal).getWorkspaceShiftCash(backend.branchId, toReportQuery(range)) : null,
    [backend, range]
  );
  // Выбранная смена переживает смену периода, если она есть и в новом ответе; иначе — первая.
  const selectedId = data?.shifts.some((row) => row.shiftId === chosenId) ? chosenId : data?.shifts[0]?.shiftId ?? null;
  const selected: ReportShiftRowDto | undefined = data?.shifts.find((row) => row.shiftId === selectedId);
  // Операции читаются по выбранной смене целиком: общий список периода обрезался, и смена
  // трёхдневной давности выглядела пустой.
  const operations = useLoadable(
    (signal) => createDetailReportClients(backend!, signal).shifts.getCashOperationReport(backend!.branchId, { shiftId: selectedId }),
    [backend, selectedId, data],
    { enabled: backend !== null && selectedId !== null, projectError: (reason) => projectOperatorError(reason, t) }
  );
  async function exportCsv() {
    if (!backend) return;
    const reports = createReportClients(backend);
    const csv = await reports.exportWorkspaceShiftCash(backend.branchId, { ...toReportQuery(range), locale });
    downloadTextFile(`shifts-cash-${range.from}-${range.to}.csv`, csv);
  }
  return <ReportScreen state={state} skeleton={<ShiftCashSkeleton />} failure={error} onRetry={reload}
    controls={<ReportRangeControls range={range} onChange={setRange} onRefresh={reload} onExport={() => void exportCsv()} refreshing={refreshing} />}>
    <ReportBody refreshing={refreshing}>{data ? <div className="reports-master-detail"><div className="reports-shift-list">{data.shifts.length ? data.shifts.map((shift) => <button key={shift.shiftId} type="button" className={shift.shiftId === selectedId ? 'active' : undefined} onClick={() => setChosenId(shift.shiftId)}><span>{formatDate(shift.openedAtUtc)}</span><strong>{shift.state === 'open' ? t('op.reports.shifts.open') : <Money minorUnits={shift.difference?.minorUnits ?? 0} currencyCode={shift.difference?.currencyCode ?? currencyCode} />}</strong></button>) : <EmptyState inline title={t('op.reports.empty')} next={{ kind: 'elsewhere', hint: t('op.reports.emptyHint') }} />}</div>{selected ? <aside className="reports-shift-inspector"><h2>{t('op.reports.shifts.inspector')}</h2><dl><div><dt>{t('op.reports.col.expectedCash')}</dt><dd><Money minorUnits={selected.expectedCash.minorUnits} currencyCode={selected.expectedCash.currencyCode} /></dd></div><div><dt>{t('op.reports.col.countedCash')}</dt><dd>{selected.countedCash ? <Money minorUnits={selected.countedCash.minorUnits} currencyCode={selected.countedCash.currencyCode} /> : t('op.reports.shifts.provisional')}</dd></div><div><dt>{t('common.difference')}</dt><dd>{selected.difference ? <Money minorUnits={selected.difference.minorUnits} currencyCode={selected.difference.currencyCode} /> : t('op.reports.shifts.provisional')}</dd></div></dl><h3>{t('op.reports.shifts.cashOperations')}</h3>{operations.status === 'error' ? <PartialLoadFailure text={operations.error.detail} failure={operations.error} onRetry={operations.retry} /> : operations.status === 'ready' ? <ShiftOperations rows={operations.data.rows} total={operations.data.totalRows ?? 0} /> : <SkeletonLine width="12em" />}</aside> : null}</div> : null}</ReportBody>
  </ReportScreen>;
}

function ShiftOperations({ rows, total }: { rows: CashOperationReportRowDto[]; total: number }): JSX.Element {
  const { t } = useI18n();
  return <>
    <ul>{rows.map((row) => <li key={row.operationId}><span>{cashReasonLabel(row.reason, t) || operationLabel(row, t)}</span><strong><Money minorUnits={row.cashImpact.minorUnits} currencyCode={row.cashImpact.currencyCode} /></strong></li>)}</ul>
    {total > rows.length ? <p className="mgmt-drawer-hint">{t('op.reports.shown', { shown: rows.length, total })}</p> : null}
  </>;
}

// Без комментария строка называет саму операцию словами, а не кодом.
function operationLabel(row: CashOperationReportRowDto, t: TFunc): string {
  if (row.operationType === 'cash_in') return t('op.helper.billing.cashOp.cashIn');
  if (row.operationType === 'cash_out') return t('op.helper.billing.cashOp.cashOut');
  if (row.operationType === 'payment') return t('op.reports.cashOp.payment');
  if (row.sourceType === 'ledger_entry') return ledgerTypeLabel(row.operationType, t);
  return t('op.helper.billing.cashOp.refund');
}

// Список смен слева и карточка выбранной справа — в тех же блоках, что и настоящий отчёт.
function ShiftCashSkeleton(): JSX.Element {
  return (
    <div className="reports-master-detail" data-skeleton="list" aria-hidden="true">
      <div className="reports-shift-list">
        {Array.from({ length: 5 }, (_, row) => (
          <button key={row} type="button" tabIndex={-1}><span><SkeletonLine width="8em" /></span><strong><SkeletonLine width="5em" /></strong></button>
        ))}
      </div>
      <aside className="reports-shift-inspector">
        <h2><SkeletonLine width="9em" /></h2>
        <dl>
          {[0, 1, 2].map((row) => <div key={row}><dt><SkeletonLine width="9em" /></dt><dd><SkeletonLine width="5em" /></dd></div>)}
        </dl>
      </aside>
    </div>
  );
}
