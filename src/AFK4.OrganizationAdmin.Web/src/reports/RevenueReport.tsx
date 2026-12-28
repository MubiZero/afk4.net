import { useState, type JSX } from 'react';
import { useI18n } from '@afk4/i18n';
import { downloadTextFile, operatorDisplayNameLabel, type TFunc } from '../operatorHelpers';
import { Money } from '@afk4/ui/react';
import type { OperatorBackendContext } from '../operatorTypes';
import { ReportBody, ReportFiguresSkeleton, ReportRangeControls, ReportScreen } from './ReportRangeControls';
import { SkeletonLine } from '../LoadingSkeleton';
import { todayReportRange, toReportQuery, type ReportDateRange } from './reportRange';
import { createReportClients } from './reportClient';
import { useReportData } from './useReportData';

export function RevenueReport({ backend }: { backend: OperatorBackendContext | null; currencyCode: string }): JSX.Element {
  const { t, formatNumber, locale } = useI18n();
  const [range, setRange] = useState<ReportDateRange>(() => todayReportRange());
  const { state, data, refreshing, error, reload } = useReportData(
    backend ? (signal) => createReportClients(backend, signal).getWorkspaceRevenue(backend.branchId, toReportQuery(range)) : null,
    [backend, range]
  );
  async function exportCsv() {
    if (!backend) return;
    const reports = createReportClients(backend);
    const csv = await reports.exportWorkspaceRevenue(backend.branchId, { ...toReportQuery(range), locale });
    downloadTextFile(`revenue-${range.from}-${range.to}.csv`, csv);
  }
  return <ReportScreen state={state} skeleton={<RevenueSkeleton />} failure={error} onRetry={reload}
    controls={<ReportRangeControls range={range} onChange={setRange} onRefresh={reload} onExport={() => void exportCsv()} refreshing={refreshing} />}>
    <ReportBody refreshing={refreshing}>{data ? <div className="reports-revenue"><dl className="reports-figures"><div><dt>{t('op.reports.revenue.total')}</dt><dd><Money minorUnits={data.netRevenue.minorUnits} currencyCode={data.netRevenue.currencyCode} /></dd></div><div><dt>{t('op.reports.revenue.refunds')}</dt><dd><Money minorUnits={data.refunds.minorUnits} currencyCode={data.refunds.currencyCode} /></dd></div><div><dt>{t('op.reports.gameplay.total')}</dt><dd>{formatNumber(Math.round(data.gameplaySeconds / 360) / 10)}</dd></div></dl><section className="reports-comparison"><span>{t('op.reports.revenue.comparison')}</span><strong>{data.comparison.changePercent == null ? '—' : `${data.comparison.changePercent >= 0 ? '+' : ''}${formatNumber(data.comparison.changePercent)}%`}</strong><small><Money minorUnits={data.comparison.previousNetRevenue.minorUnits} currencyCode={data.comparison.previousNetRevenue.currencyCode} /></small></section><div className="reports-source-split">{data.sources.filter((source) => source.source !== 'tournaments' || source.revenue.minorUnits !== 0).map((source) => <section key={source.source}><span>{source.source === 'gameplay' ? t('op.reports.gameplay.revenue') : source.source === 'tournaments' ? t('op.reports.revenue.tournaments') : t('op.reports.revenue.pos')}</span><strong><Money minorUnits={source.revenue.minorUnits} currencyCode={source.revenue.currencyCode} /></strong></section>)}</div><div className="reports-breakdowns"><Breakdown title={t('op.reports.revenue.paymentMethods')} rows={data.paymentMethods.map((row) => ({ ...row, label: paymentMethodLabel(row.key, t) }))} /><Breakdown title={t('op.reports.revenue.operators')} rows={data.operators.map((row) => ({ ...row, label: operatorDisplayNameLabel(row.label, t) }))} /></div></div> : null}</ReportBody>
  </ReportScreen>;
}

function paymentMethodLabel(method: string, t: TFunc): string {
  if (method === 'cash') return t('op.checkout.method.cash');
  if (method === 'card_manual') return t('op.checkout.method.card');
  if (method === 'wallet') return t('op.checkout.method.wallet');
  if (method === 'mixed') return t('op.reports.revenue.mixedPayment');
  return method;
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ key: string; label: string; revenue: { currencyCode: string; minorUnits: number } }> }) {
  return <section><h2>{title}</h2>{rows.length ? <dl>{rows.map((row) => <div key={row.key}><dt>{row.label}</dt><dd><Money minorUnits={row.revenue.minorUnits} currencyCode={row.revenue.currencyCode} /></dd></div>)}</dl> : <p>—</p>}</section>;
}

// Цифры, сравнение, два источника и две разбивки — в тех же блоках, что и настоящий отчёт.
function RevenueSkeleton(): JSX.Element {
  return (
    <div className="reports-revenue" aria-hidden="true">
      <ReportFiguresSkeleton count={3} />
      <section className="reports-comparison"><span><SkeletonLine width="10em" /></span><strong><SkeletonLine width="4em" /></strong></section>
      <div className="reports-source-split">
        <section><span><SkeletonLine width="6em" /></span><strong><SkeletonLine width="5em" /></strong></section>
        <section><span><SkeletonLine width="6em" /></span><strong><SkeletonLine width="5em" /></strong></section>
      </div>
      <div className="reports-breakdowns">
        {[0, 1].map((breakdown) => (
          <section key={breakdown}>
            <h2><SkeletonLine width="9em" /></h2>
            <dl>
              {[0, 1, 2].map((row) => <div key={row}><dt><SkeletonLine width="8em" /></dt><dd><SkeletonLine width="5em" /></dd></div>)}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
