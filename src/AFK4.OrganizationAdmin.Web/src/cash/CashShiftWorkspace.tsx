import { useMemo, useState } from 'react';
import { formatDuration } from '@afk4/formatting';
import { useI18n } from '@afk4/i18n';
import { hasPermission, permissionNames } from '../operatorPermissions';
import { ArrowRightLeft, Banknote, ChevronRight, Clock3, MoreHorizontal, ReceiptText } from 'lucide-react';
import { createAuthenticatedOperatorClients, downloadTextFile, lastMonthExportQuery, formatShortDate, formatTime } from '../operatorHelpers';
import { projectOperatorError, } from '../apiErrors';
import { EmptyState, Money, PartialLoadFailure } from '../operatorPrimitives';
import type { OperatorBackendContext } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';
import type { ShiftRevenueDto } from '../operatorApiClients';
import { CashRegisterRows } from './CashTerminalFrame';
import { ShiftTipsSection } from './ShiftTipsSection';
import { OwedTipsSection } from './OwedTipsSection';
import { DeferredSkeleton, SkeletonControl, SkeletonLine } from '../LoadingSkeleton';
import { side, type Side } from '../partialLoad';
import { Alert, Spinner, useLoadable } from '@afk4/ui/react';

interface ShiftCockpitClient {
  current(branchId: string): Promise<ShiftRevenueDto | null>;
  history(branchId: string, limit?: number): Promise<{ shifts: ShiftRevenueDto[]; limit: number }>;
}

type ShiftData = { current: ShiftRevenueDto | null; history: Side<{ shifts: ShiftRevenueDto[]; limit: number }> };
const NO_SHIFTS: ShiftRevenueDto[] = [];

function formatElapsed(openedAtUtc: string, t: ReturnType<typeof useI18n>['t']): string {
  const openedAt = Date.parse(openedAtUtc);
  if (!Number.isFinite(openedAt)) return '—';
  return formatDuration((Date.now() - openedAt) / 60_000, t, 'floor');
}

function formatOpenedAt(openedAtUtc: string, todayLabel: string): string {
  const opened = new Date(openedAtUtc);
  if (Number.isNaN(opened.getTime())) return '—';
  const now = new Date();
  const sameDay = opened.getFullYear() === now.getFullYear()
    && opened.getMonth() === now.getMonth()
    && opened.getDate() === now.getDate();
  const time = formatTime(openedAtUtc);
  return sameDay ? `${todayLabel}, ${time}` : `${formatShortDate(openedAtUtc)}, ${time}`;
}

function closedShifts(shifts: ShiftRevenueDto[]): ShiftRevenueDto[] {
  return shifts.filter((shift) => shift.state === 'closed');
}

export function CashShiftWorkspace({
  backend,
  branchId,
  currencyCode,
  session = backend?.session ?? null,
  shiftNonce = 0,
  onShiftChanged = () => {},
  revenueClient: injectedRevenue
}: {
  backend: OperatorBackendContext | null;
  branchId: string;
  currencyCode: string;
  session?: OperatorAuthSession | null;
  shiftNonce?: number;
  onShiftChanged?: () => void;
  revenueClient?: ShiftCockpitClient;
}) {
  const { t, locale } = useI18n();
  const built = useMemo(
    () => (backend && !injectedRevenue ? createAuthenticatedOperatorClients(backend.config, backend.session) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session, injectedRevenue]
  );
  const revenueClient = injectedRevenue ?? built?.shiftRevenue ?? null;
  const tipsClient = useMemo(
    () => (backend && built ? {
      ...built.tips,
      forShift: (shiftId: string, signal?: AbortSignal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).tips.forShift(shiftId),
      owed: (shiftBranchId: string, signal?: AbortSignal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).tips.owed(shiftBranchId)
    } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session, built]
  );

  // Прошлые смены и выгрузки — отчёты клуба; без права на них смена остаётся рабочей без этой половины.
  const canReports = hasPermission(session, permissionNames.viewReports);
  const readHistory = () => canReports
    ? revenueClient!.history(branchId, 20)
    : Promise.resolve({ shifts: NO_SHIFTS, limit: 0 });

  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'shifts' | 'cash' | 'sales' | null>(null);
  const [selectedShiftId, setSelectedShiftId] = useState('');

  // Два запроса — две панели. Без текущей смены экран не знает, открыта ли она: её отказ
  // по-прежнему занимает весь экран. Прошлые смены — справка рядом, и их отказ не должен
  // стирать смену, поэтому он едет в данных. Заглушка — только пока показывать нечего (первая
  // загрузка, другой филиал); «смена перечитана» и действия кассира идут тихо поверх экрана.
  const loaded = useLoadable<ShiftData, string>(
    async () => {
      const [current, history] = await Promise.all([
        revenueClient!.current(branchId),
        side(readHistory())
      ]);
      return { current, history };
    },
    [revenueClient, branchId, canReports],
    { enabled: revenueClient !== null, quietDeps: [shiftNonce], projectError: (reason) => projectOperatorError(reason, t).detail }
  );
  const loading = loaded.status === 'loading';
  const loadError = loaded.status === 'error' ? loaded.error : null;
  const current = loaded.status === 'ready' ? loaded.data.current : null;
  const historySide = loaded.status === 'ready' ? loaded.data.history : null;
  const history = historySide?.ok === true ? closedShifts(historySide.value.shifts) : NO_SHIFTS;
  const historyError = historySide?.ok === false ? projectOperatorError(historySide.failure, t) : null;

  const retryHistory = async () => {
    if (loaded.status !== 'ready' || revenueClient === null) return;
    loaded.apply({ current: loaded.data.current, history: await side(readHistory()) });
  };

  const exportCsv = async (kind: 'shifts' | 'cash' | 'sales') => {
    if (backend === null) return;
    setExporting(kind);
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const period = lastMonthExportQuery(locale);
      const stamp = `${period.fromDate}-${period.toDate}`;
      if (kind === 'shifts') {
        downloadTextFile(`afk4-shift-summary-${stamp}.csv`, await clients.shifts.exportShiftReportCsv(branchId, period), 'text/csv;charset=utf-8');
      } else if (kind === 'cash') {
        downloadTextFile(`afk4-cash-movements-${stamp}.csv`, await clients.shifts.exportCashOperationReportCsv(branchId, period), 'text/csv;charset=utf-8');
      } else {
        downloadTextFile(`afk4-check-list-${stamp}.csv`, await clients.shifts.exportSalesReportCsv(branchId, period), 'text/csv;charset=utf-8');
      }
      setExportError(null);
    } catch (error) {
      setExportError(projectOperatorError(error, t).detail);
    } finally {
      setExporting(null);
    }
  };

  if (loading) return <DeferredSkeleton><CashShiftSkeleton /></DeferredSkeleton>;
  if (loadError) return <main className="workspace-screen cash-shift-screen"><Alert spaced>{loadError}</Alert></main>;

  const selectedShift = history.find((shift) => shift.shiftId === selectedShiftId)
    ?? (current === null ? history[0] : null);
  const operatorName = backend?.session.displayName?.trim() || t('op.cash.shift.operatorFallback');
  const earnedTotal = current?.earned.total.minorUnits ?? 0;
  const percent = (value: number) => earnedTotal > 0 ? Math.round(value / earnedTotal * 100) : 0;

  const exportMenu = canReports && (
    <details className="cash-shift-export-menu">
      <summary aria-label={t('op.cash.shift.exportTitle')}><MoreHorizontal size={18} aria-hidden="true" /><span>{t('op.cash.shift.exportTitle')}</span></summary>
      <div className="cash-shift-export-popover">
        <button type="button" disabled={exporting !== null} aria-busy={exporting === 'shifts' || undefined} onClick={() => void exportCsv('shifts')}>{exporting === 'shifts' ? <Spinner size={15} /> : <ReceiptText size={15} aria-hidden="true" />}{t('op.cash.shift.exportShiftSummary')}</button>
        <button type="button" disabled={exporting !== null} aria-busy={exporting === 'cash' || undefined} onClick={() => void exportCsv('cash')}>{exporting === 'cash' ? <Spinner size={15} /> : <Banknote size={15} aria-hidden="true" />}{t('op.cash.shift.exportCashMovements')}</button>
        <button type="button" disabled={exporting !== null} aria-busy={exporting === 'sales' || undefined} onClick={() => void exportCsv('sales')}>{exporting === 'sales' ? <Spinner size={15} /> : <ArrowRightLeft size={15} aria-hidden="true" />}{t('op.cash.shift.exportReceipts')}</button>
        {exportError && <p className="cash-export-error" role="alert">{exportError}</p>}
      </div>
    </details>
  );

  return (
    <main className="workspace-screen cash-shift-screen">
      {current ? (
        <>
          <section className="cash-shift-status-card" aria-label={t('op.cash.shift.statusAria')}>
            <div className="cash-shift-status-block cash-shift-status-lead">
              <Clock3 size={25} aria-hidden="true" />
              <span>{t('op.cash.shift.openStatus')}</span>
              <strong>{formatElapsed(current.openedAtUtc, t)}</strong>
            </div>
            <div className="cash-shift-status-block"><span>{t('op.cash.shift.cashier')}</span><strong>{operatorName}</strong></div>
            <div className="cash-shift-status-block"><span>{t('op.cash.shift.opened')}</span><strong>{formatOpenedAt(current.openedAtUtc, t('op.cash.shift.today'))}</strong></div>
            <div className="cash-shift-status-block"><span>{t('op.cash.shift.starting')}</span><strong><Money minorUnits={current.cash.starting.minorUnits} currencyCode={currencyCode} /></strong></div>
            {/* Команды смены — в шапке раздела: она не пропадает на этой вкладке, и второй ряд тех
                же кнопок здесь был бы повтором. Сверка ящика — в окне закрытия смены: до пересчёта
                «Фактически» и «Расхождение» всегда пусты, а «Ожидается» уже стоит в шапке. */}
            {canReports && <div className="cash-shift-status-actions">{exportMenu}</div>}
          </section>

          <div className="cash-shift-main-grid">
            <div className="cash-shift-main-column">
              {/* Итог выручки — в шапке раздела; здесь — из чего он сложился. */}
              <section className="cash-shift-revenue-strip" aria-label={t('op.cash.shift.revenueTitle')}>
                <div className="cash-shift-revenue-total"><strong>{t('op.cash.shift.revenueTitle')}</strong></div>
                <div><span>{t('common.time')}</span><strong><Money minorUnits={current.earned.time.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.earned.time.minorUnits)}%</small></div>
                <div><span>{t('op.shifts.goods')}</span><strong><Money minorUnits={current.earned.goods.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.earned.goods.minorUnits)}%</small></div>
                {/* Удержания за неявку показываем, только когда они есть: у филиала, который
                    предоплату не удерживает, это вечный ноль, а полоса выручки — беглый взгляд,
                    не документ. В Z-отчёте строка стоит всегда — там итог обязан раскладываться. */}
                {current.earned.noShow.minorUnits > 0 && (
                  <div><span>{t('op.shifts.noShow')}</span><strong><Money minorUnits={current.earned.noShow.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.earned.noShow.minorUnits)}%</small></div>
                )}
                {current.earned.tournaments.minorUnits !== 0 && (
                  <div><span>{t('op.shifts.tournaments')}</span><strong><Money minorUnits={current.earned.tournaments.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.earned.tournaments.minorUnits)}%</small></div>
                )}
                <div><span>{t('op.shifts.cash')}</span><strong><Money minorUnits={current.inflow.cash.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.inflow.cash.minorUnits)}%</small></div>
                <div><span>{t('op.shifts.nonCash')}</span><strong><Money minorUnits={current.inflow.nonCash.minorUnits} currencyCode={currencyCode} /></strong><small>{percent(current.inflow.nonCash.minorUnits)}%</small></div>
                <div><span>{t('op.shifts.walletTopUps')}</span><strong><Money minorUnits={current.inflow.walletTopUps.minorUnits} currencyCode={currencyCode} /></strong></div>
              </section>

              {/* Движение наличных — вкладка «Кассовые операции» с поиском и подробностями; здесь
                  его короткий повтор с тем же «Итого» только спорил с ней. */}
              <ShiftTipsSection client={tipsClient} session={session} shiftId={current.shiftId} currencyCode={currencyCode} shiftNonce={shiftNonce} onShiftChanged={onShiftChanged} />
              <OwedTipsSection client={tipsClient} session={session} branchId={branchId} currencyCode={currencyCode} shiftNonce={shiftNonce} onShiftChanged={onShiftChanged} />
            </div>

            {canReports && <section className="cash-shift-history-panel">
              <header><h2>{t('op.cash.shift.pastShifts')}</h2>{historyError === null && <span>{history.length}</span>}</header>
              {historyError !== null ? <PartialLoadFailure text={t('op.cash.shift.historyFailed', { reason: historyError.detail })} failure={historyError} onRetry={retryHistory} /> : history.length === 0 ? <EmptyState inline className="cash-shift-empty-note" title={t('op.cash.shift.historyEmpty')} next={{ kind: 'calm', hint: t('op.cash.shift.historyEmptyHint') }} /> : <CashRegisterRows rows={history.slice(0, 8)} selectedId={selectedShift?.shiftId ?? ''} getId={(shift) => shift.shiftId} onSelect={setSelectedShiftId} ariaLabel={t('op.cash.shift.pastShifts')} renderRow={(shift) => <div className="cash-shift-history-row">
                <span>{formatShortDate(shift.openedAtUtc)}</span>
                <span><small>{t('op.shifts.earned')}</small><strong><Money minorUnits={shift.earned.total.minorUnits} currencyCode={currencyCode} /></strong></span>
                <span className={shift.cash.difference?.minorUnits ? 'attention' : ''}><small>{t('common.difference')}</small><strong>{shift.cash.difference ? <Money minorUnits={shift.cash.difference.minorUnits} currencyCode={currencyCode} /> : '—'}</strong></span>
                <ChevronRight size={16} aria-hidden="true" />
              </div>} />}
              {selectedShift ? <div className="cash-shift-history-detail">
                <span>{t('op.cash.shift.selectedClosed')}</span>
                <strong><Money minorUnits={selectedShift.earned.total.minorUnits} currencyCode={currencyCode} /></strong>
                <dl>
                  <div><dt>{t('op.cash.shift.expected')}</dt><dd><Money minorUnits={selectedShift.cash.expected.minorUnits} currencyCode={currencyCode} /></dd></div>
                  <div><dt>{t('op.cash.shift.counted')}</dt><dd>{selectedShift.cash.counted ? <Money minorUnits={selectedShift.cash.counted.minorUnits} currencyCode={currencyCode} /> : '—'}</dd></div>
                  <div><dt>{t('common.difference')}</dt><dd>{selectedShift.cash.difference ? <Money minorUnits={selectedShift.cash.difference.minorUnits} currencyCode={currencyCode} /> : '—'}</dd></div>
                </dl>
              </div> : null}
            </section>}
          </div>
        </>
      ) : (
        <section className="cash-shift-no-open">
          {/* Подсказка «откройте смену в панели кассы» звала к кнопке, которой у этого
              сотрудника нет: кнопка живёт за правом «открыть смену». Без права правильный
              следующий шаг другой — позвать того, у кого оно есть. */}
          <span>{t('op.cash.shift.empty')}</span><h2>{t('op.cash.shift.noOpenNow')}</h2><p>{
            !hasPermission(session, permissionNames.openShift)
              ? t('op.cash.shift.noOpenAskManager')
              : !canReports || history.length || historyError !== null ? t('op.cash.shift.noOpenHint') : t('op.cash.shift.historyEmpty')
          }</p>
          {historyError !== null && <PartialLoadFailure text={t('op.cash.shift.historyFailed', { reason: historyError.detail })} failure={historyError} onRetry={retryHistory} />}
          {canReports && <div className="cash-shift-no-open-actions">{exportMenu}</div>}
          {selectedShift ? <div className="cash-shift-last-closed"><span>{t('op.cash.shift.lastClosed')}</span><strong>{formatShortDate(selectedShift.openedAtUtc)}</strong><b><Money minorUnits={selectedShift.earned.total.minorUnits} currencyCode={currencyCode} /></b></div> : null}
        </section>
      )}
    </main>
  );
}

const times = (count: number) => Array.from({ length: count }, (_, index) => index);

// Открытая смена — в тех же блоках, что и настоящая: статус с командами, сверка ящика, полоса
// выручки, движение наличных и прошлые смены. Открыта ли смена, до ответа не знает никто; в часы
// работы клуба она почти всегда открыта, и заглушка повторяет этот случай. Подписи — полосами:
// «Смена открыта» или «Касса» до ответа были бы утверждением, которого экран ещё не знает.
function CashShiftSkeleton() {
  return (
    <main className="workspace-screen cash-shift-screen" data-skeleton="cash-shift" aria-hidden="true">
      <section className="cash-shift-status-card">
        <div className="cash-shift-status-block cash-shift-status-lead"><span><SkeletonLine width="7em" /></span><strong><SkeletonLine width="4.5em" /></strong></div>
        {times(3).map((block) => (
          <div key={block} className="cash-shift-status-block"><span><SkeletonLine width="5em" /></span><strong><SkeletonLine width="7em" /></strong></div>
        ))}
        <div className="cash-shift-status-actions"><SkeletonControl width="6.5rem" /></div>
      </section>

      <div className="cash-shift-main-grid">
        <div className="cash-shift-main-column">
          <section className="cash-shift-revenue-strip">
            <div className="cash-shift-revenue-total"><strong><SkeletonLine width="6em" /></strong></div>
            {times(5).map((cell) => (
              <div key={cell}><span><SkeletonLine width="5em" /></span><strong><SkeletonLine width="4em" /></strong><small><SkeletonLine width="2em" /></small></div>
            ))}
          </section>

        </div>

        <section className="cash-shift-history-panel">
          <header><h2><SkeletonLine width="8em" /></h2></header>
          <div className="cash-register-rows">
            {times(5).map((row) => (
              <div key={row} className="cash-register-row">
                <div className="cash-shift-history-row">
                  <span><SkeletonLine width="5.5em" /></span>
                  <span><small><SkeletonLine width="4em" /></small><strong><SkeletonLine width="5em" /></strong></span>
                  <span><small><SkeletonLine width="5em" /></small><strong><SkeletonLine width="4em" /></strong></span>
                  <span />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
