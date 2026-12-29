import { useState, type JSX } from 'react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { MgmtTable } from '../management/kit/MgmtTable';
import { downloadTextFile } from '../operatorHelpers';
import { projectOperatorError, type OperatorErrorProjection } from '../apiErrors';
import { PartialLoadFailure } from '../operatorPrimitives';
import { Money } from '@afk4/ui/react';
import type { FloorMapDto } from '../operatorApiClients';
import type { GameplayTimeReportResultDto } from '../api/clients/shifts';
import type { OperatorBackendContext } from '../operatorTypes';
import { ReportBody, ReportFiguresSkeleton, ReportRangeControls, ReportScreen } from './ReportRangeControls';
import { SkeletonTable } from '../LoadingSkeleton';
import { todayReportRange, toReportQuery, type ReportDateRange } from './reportRange';
import { createDetailReportClients } from './reportClient';
import { useReportData } from './useReportData';

/**
 * Куда ушло игровое время и что оно принесло.
 *
 * Отчёт можно было заказать себе на почту — в форме рассылок он есть с самого начала, — но
 * открыть его в кабинете или скачать по требованию было негде: сервер отдавал и данные, и CSV,
 * а вкладки не существовало.
 */
const GAMEPLAY_GRID = 'minmax(120px, 1fr) minmax(140px, 1fr) minmax(140px, 1fr) 120px 140px';

export function GameplayTimeReport({ backend }: { backend: OperatorBackendContext | null }): JSX.Element {
  const { t, formatDate, formatNumber, locale } = useI18n();
  const [range, setRange] = useState<ReportDateRange>(() => todayReportRange());
  // Место сессия называет только идентификатором. Показывать его человеку бессмысленно: имя
  // места лежит в плане зала, и один запрос за ним дешевле, чем отчёт, по которому не понять,
  // какой ПК столько наиграл.
  const [seatNames, setSeatNames] = useState<Record<string, string>>({});
  // План зала нужен отчёту только ради имён мест: его отказ не прячет отчёт, но и не молчит —
  // колонка из одних прочерков без объяснения читается как «ПК не было».
  const [seatNamesError, setSeatNamesError] = useState<OperatorErrorProjection | null>(null);

  const { state, data, refreshing, error, reload } = useReportData(
    backend ? async (signal) => {
      setSeatNamesError(null);
      const clients = createDetailReportClients(backend, signal);
      const [report, floorMap] = await Promise.allSettled([
        clients.shifts.getGameplayTimeReport(backend.branchId, { ...toReportQuery(range), limit: 200 }),
        clients.floorMap.getFloorMap(backend.branchId)
      ]);
      if (floorMap.status === 'fulfilled') setSeatNames(seatNamesOf(floorMap.value));
      // Отменённый запрос (выбрали другие даты) — не отказ: о нём человеку не пишут.
      else if (!signal.aborted) setSeatNamesError(projectOperatorError(floorMap.reason, t));
      if (report.status === 'rejected') throw report.reason;
      return report.value;
    } : null,
    [backend, range]
  );

  async function retrySeatNames() {
    if (!backend) return;
    setSeatNamesError(null);
    try {
      setSeatNames(seatNamesOf(await createDetailReportClients(backend).floorMap.getFloorMap(backend.branchId)));
    } catch (reason) { setSeatNamesError(projectOperatorError(reason, t)); }
  }

  async function exportCsv() {
    if (!backend) return;
    const clients = createDetailReportClients(backend);
    const csv = await clients.shifts.exportGameplayTimeReportCsv(backend.branchId, { ...toReportQuery(range), locale });
    downloadTextFile(`gameplay-time-${range.from}-${range.to}.csv`, csv);
  }

  const hours = (seconds: number) => formatNumber(Math.round(seconds / 360) / 10);

  return (
    <ReportScreen
      state={state}
      skeleton={
        <>
          <ReportFiguresSkeleton count={4} />
          <SkeletonTable gridTemplate={GAMEPLAY_GRID} />
        </>
      }
      failure={error}
      onRetry={reload}
      controls={<ReportRangeControls range={range} onChange={setRange} onRefresh={reload} onExport={exportCsv} refreshing={refreshing} />}
    >
      {data ? (
        <ReportBody refreshing={refreshing}>
          {seatNamesError !== null && (
            <PartialLoadFailure text={t('op.reports.gameplay.seatNamesFailed', { reason: seatNamesError.detail })} failure={seatNamesError} onRetry={() => void retrySeatNames()} />
          )}
          <dl className="reports-figures">
            <div><dt>{t('op.reports.gameplay.total')}</dt><dd>{hours(data.totalDurationSeconds)}</dd></div>
            <div><dt>{t('op.reports.gameplay.fromPackages')}</dt><dd>{hours(data.totalPackageSeconds)}</dd></div>
            <div><dt>{t('op.reports.gameplay.bonus')}</dt><dd>{hours(data.totalBonusSeconds)}</dd></div>
            <div>
              <dt>{t('op.reports.gameplay.revenue')}</dt>
              <dd><Money minorUnits={data.gameplayRevenueTotal.minorUnits} currencyCode={data.gameplayRevenueTotal.currencyCode} /></dd>
            </div>
          </dl>
          <p className="mgmt-drawer-hint">{t('op.reports.gameplay.revenueHint')}</p>
          <MgmtTable<GameplayTimeReportResultDto['rows'][number]>
            columns={[
              { key: 'seat', header: t('common.seat'), render: (row) => seatNames[row.seatId] ?? '—' },
              { key: 'player', header: t('op.reports.gameplay.col.player'), render: (row) => row.playerName ?? t(playerKindKey(row.playerKind)) },
              { key: 'started', header: t('op.reports.gameplay.col.started'), render: (row) => row.startedAtUtc === null ? '—' : <>{formatDate(row.startedAtUtc)}{row.endedAtUtc === null ? <small> · {t('op.reports.gameplay.ongoing')}</small> : null}</> },
              { key: 'duration', header: t('op.reports.gameplay.col.duration'), align: 'end', render: (row) => hours(row.durationSeconds) },
              {
                key: 'revenue',
                header: t('op.reports.gameplay.col.revenue'),
                align: 'end',
                render: (row) => <Money minorUnits={row.gameplayRevenue.minorUnits} currencyCode={row.gameplayRevenue.currencyCode} />
              }
            ]}
            rows={data.rows}
            rowKey={(row) => row.sessionId}
            gridTemplate={GAMEPLAY_GRID}
            empty={{ title: t('op.reports.empty'), next: { kind: 'elsewhere', hint: t('op.reports.emptyHint') } }}
          />
          {/* Сервер отдаёт не больше limit строк. Молчать об этом нельзя: неполный отчёт,
              который выглядит полным, — это неверные выводы о загрузке зала. */}
          {(data.totalRows ?? 0) > data.rows.length
            ? <p className="mgmt-drawer-hint">{t('op.reports.shown', { shown: data.rows.length, total: data.totalRows ?? 0 })}</p>
            : null}
        </ReportBody>
      ) : null}
    </ReportScreen>
  );
}

function seatNamesOf(floorMap: FloorMapDto): Record<string, string> {
  return Object.fromEntries((floorMap.seats ?? []).map((seat) => [seat.seatId, seat.seatName]));
}

function playerKindKey(kind: string): MessageKey {
  return kind === 'guest' ? 'op.reports.gameplay.player.guest' : 'op.reports.gameplay.player.member';
}
