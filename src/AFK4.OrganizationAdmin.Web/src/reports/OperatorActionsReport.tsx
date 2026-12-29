import { useState, type JSX } from 'react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { MgmtTable } from '../management/kit/MgmtTable';
import { auditActionLabel, downloadTextFile, operatorDisplayNameLabel } from '../operatorHelpers';
import type { OperatorActionReportResultDto } from '../api/clients/shifts';
import type { OperatorBackendContext } from '../operatorTypes';
import { ReportBody, ReportFiguresSkeleton, ReportRangeControls, ReportScreen } from './ReportRangeControls';
import { SkeletonTable } from '../LoadingSkeleton';
import { todayReportRange, toReportQuery, type ReportDateRange } from './reportRange';
import { createDetailReportClients } from './reportClient';
import { useReportData } from './useReportData';

/**
 * Кто из сотрудников что делал за период.
 *
 * Как и «Время игры», этот отчёт можно было заказать письмом, но открыть в кабинете — нет.
 * Владельцу он нужен ровно тогда, когда что-то разошлось: видно, кто отменял брони, кому чаще
 * всего отказывали в правах и в какие часы это происходило.
 */
const ACTIONS_GRID = 'minmax(160px, 1fr) minmax(200px, 1.4fr) 140px 120px 160px';

export function OperatorActionsReport({ backend }: { backend: OperatorBackendContext | null }): JSX.Element {
  const { t, formatDate, formatNumber, locale } = useI18n();
  const [range, setRange] = useState<ReportDateRange>(() => todayReportRange());
  const { state, data, refreshing, error, reload } = useReportData(
    backend ? (signal) => createDetailReportClients(backend, signal).shifts.getOperatorActionReport(backend.branchId, { ...toReportQuery(range), limit: 200 }) : null,
    [backend, range]
  );

  async function exportCsv() {
    if (!backend) return;
    const clients = createDetailReportClients(backend);
    const csv = await clients.shifts.exportOperatorActionReportCsv(backend.branchId, { ...toReportQuery(range), locale });
    downloadTextFile(`operator-actions-${range.from}-${range.to}.csv`, csv);
  }

  return (
    <ReportScreen
      state={state}
      skeleton={
        <>
          <ReportFiguresSkeleton count={1} />
          <SkeletonTable gridTemplate={ACTIONS_GRID} />
        </>
      }
      failure={error}
      onRetry={reload}
      controls={<ReportRangeControls range={range} onChange={setRange} onRefresh={reload} onExport={() => void exportCsv()} refreshing={refreshing} />}
    >
      {data ? (
        <ReportBody refreshing={refreshing}>
          <dl className="reports-figures">
            <div><dt>{t('op.reports.actions.total')}</dt><dd>{formatNumber(data.totalActionCount)}</dd></div>
          </dl>
          <MgmtTable<OperatorActionReportResultDto['rows'][number]>
            columns={[
              { key: 'staff', header: t('op.reports.actions.col.staff'), render: (row) => operatorDisplayNameLabel(row.actorDisplayName, t) },
              { key: 'action', header: t('common.action'), render: (row) => <span title={row.action}>{auditActionLabel(row.action, t)}</span> },
              { key: 'outcome', header: t('op.reports.actions.col.outcome'), render: (row) => t(outcomeKey(row.outcome)) },
              { key: 'count', header: t('op.reports.actions.col.count'), align: 'end', render: (row) => formatNumber(row.count) },
              { key: 'last', header: t('op.reports.actions.col.last'), align: 'end', render: (row) => formatDate(row.lastAtUtc) }
            ]}
            rows={data.rows}
            rowKey={(row) => `${row.actorStaffUserId ?? 'system'}-${row.action}-${row.outcome}`}
            gridTemplate={ACTIONS_GRID}
            empty={{ title: t('op.reports.empty'), next: { kind: 'elsewhere', hint: t('op.reports.emptyHint') } }}
          />
          {(data.totalRows ?? 0) > data.rows.length
            ? <p className="mgmt-drawer-hint">{t('op.reports.shown', { shown: data.rows.length, total: data.totalRows ?? 0 })}</p>
            : null}
        </ReportBody>
      ) : null}
    </ReportScreen>
  );
}

function outcomeKey(outcome: string): MessageKey {
  const normalized = outcome.toLowerCase();
  if (normalized === 'denied') return 'op.reports.actions.outcome.denied';
  if (normalized === 'failed') return 'op.reports.actions.outcome.failed';
  return 'op.reports.actions.outcome.succeeded';
}
