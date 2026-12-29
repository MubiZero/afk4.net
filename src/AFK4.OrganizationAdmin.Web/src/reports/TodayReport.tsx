import { useCallback, type JSX, type ReactNode } from 'react';
import { formatDateParts } from '@afk4/formatting';
import { CheckCircle2, Circle, HelpCircle } from 'lucide-react';
import { useI18n } from '@afk4/i18n';
import { useClubSuspended } from '../billing/clubStatus';
import { Button, Money, useLoadable } from '@afk4/ui/react';
import type { DeviceInventoryItemDto, OperatorDashboardSummaryDto, OrganizationAdminSummaryReportDto, StaffTelegramStatusDto, StaffUserDto, TariffOptionDto } from '@afk4/contracts';
import { createAuthenticatedOperatorClients, dashboardRangeQuery } from '../operatorHelpers';
import type { OperatorBackendContext } from '../operatorTypes';
import { canNavigate, requestNavigation, type NavigationIntent } from '../navigationIntent';
import { createReportClients } from './reportClient';
import { todayReportRange, toReportQuery } from './reportRange';
import { launchSteps, launchView, type LaunchFacts, type LaunchStep } from './launchChecklist';
import { SkeletonLine } from '../LoadingSkeleton';

/**
 * «Сегодня» — первый экран владельца и управляющего: как идут дела прямо сейчас, что требует
 * внимания и, пока клуб не запущен, что ещё сделать. Каждая цифра ведёт туда, где с ней работают.
 * Загрузки независимы: нет права на часть данных — пропадает только её плитка, а не весь экран.
 */
interface TodayData {
  summary: OrganizationAdminSummaryReportDto | null;
  dashboard: OperatorDashboardSummaryDto | null;
  facts: LaunchFacts;
}

async function settle<T>(promise: Promise<T>): Promise<T | null> {
  try { return await promise; } catch { return null; }
}

export async function loadToday(backend: OperatorBackendContext, signal: AbortSignal): Promise<TodayData> {
  const clients = createAuthenticatedOperatorClients(backend.config, backend.session, signal);
  const query = toReportQuery(todayReportRange());
  const [summary, dashboard, tariffs, catalog, staff, telegram, zones, devices] = await Promise.all([
    settle(createReportClients(backend, signal).getWorkspaceSummary(backend.branchId, query)),
    settle(clients.dashboard.getSummary(backend.branchId, dashboardRangeQuery(todayReportRange().from, todayReportRange().to))),
    settle<TariffOptionDto[]>(clients.settings.getTariffOptions(backend.branchId)),
    settle(clients.pos.getCatalog(backend.branchId)),
    settle<StaffUserDto[]>(clients.settings.getStaffUsers(backend.branchId)),
    settle<StaffTelegramStatusDto>(clients.account.getMyTelegram()),
    settle(clients.settings.getLayoutZones(backend.branchId)),
    settle<DeviceInventoryItemDto[]>(clients.devices.listDevices(backend.branchId))
  ]);
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  const seatsFromZones = zones === null ? null : zones.reduce((sum, zone) => sum + zone.seats.length, 0);
  // Считаем по местам: ПК без места гостя не примет. Рабочий ПК администратора места не ждёт.
  // Отклонённый ПК места тоже не ждёт (убранные сервер не присылает).
  const playable = devices?.filter((device) => device.role !== 'manager_workstation' && device.enrollmentState !== 'rejected') ?? null;
  const facts: LaunchFacts = {
    seats: dashboard?.utilization.totalSeats ?? seatsFromZones,
    connectedPcs: playable === null ? null : playable.filter((device) => device.seatId !== null).length,
    waitingPcs: playable === null ? null : playable.filter((device) => device.seatId === null).length,
    tariffs: tariffs?.length ?? null,
    products: catalog?.length ?? null,
    otherStaff: staff === null ? null : staff.filter((user) => user.isActive && user.staffUserId.toLowerCase() !== backend.session.staffUserId.toLowerCase()).length,
    telegramLinked: telegram === null || !telegram.botConfigured ? null : telegram.linked,
    tariffsOnIdlePc: tariffs === null ? null : tariffs.filter((item) => item.featuredOnPcs).length
  };
  return { summary, dashboard, facts };
}

export function TodayReport({ backend }: { backend: OperatorBackendContext | null }): JSX.Element {
  const { t, locale } = useI18n();
  const load = useCallback((signal: AbortSignal) => {
    if (backend === null) return Promise.reject(new Error(t('op.reports.backendRequired')));
    return loadToday(backend, signal);
  }, [backend, t]);
  const state = useLoadable(load, [load], { keepOnDepsChange: true });

  if (state.status !== 'ready') {
    return (
      <div className="today" aria-busy="true">
        <div className="today-tiles">{Array.from({ length: 4 }, (_, index) => <div key={index} className="today-tile"><SkeletonLine width="60%" /><SkeletonLine width="40%" /></div>)}</div>
      </div>
    );
  }

  const { summary, dashboard, facts } = state.data;
  const steps = launchSteps(facts);
  const launch = launchView(steps);
  const go = (intent: NavigationIntent) => () => requestNavigation(intent);

  return (
    <div className="today">
      <p className="today-date">{formatDateParts(new Date(), locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      {launch === 'full' && <LaunchChecklist steps={steps} />}
      <div className="today-tiles">
        {summary && (
          <Tile label={t('op.today.revenue')} onClick={go({ workspace: 'dashboard', destination: 'summary' })}>
            <Money minorUnits={summary.figures.netRevenue.minorUnits} currencyCode={summary.figures.netRevenue.currencyCode} />
          </Tile>
        )}
        {dashboard && (
          <Tile label={t('op.today.playing')} onClick={go({ workspace: 'map' })}>
            {t('op.today.playingValue', { active: dashboard.utilization.activeSessions + dashboard.utilization.endingSessions, total: dashboard.utilization.totalSeats })}
          </Tile>
        )}
        {dashboard && (
          <Tile label={t('op.today.offline')} tone={dashboard.utilization.offlineDevices > 0 ? 'warn' : 'ok'} onClick={go({ workspace: 'map' })}>
            {dashboard.utilization.offlineDevices}
          </Tile>
        )}
        {dashboard && (
          <Tile label={t('op.today.reservations')} onClick={go({ workspace: 'booking' })}>
            {dashboard.reservations.activeReservations}
          </Tile>
        )}
        {summary && (
          <Tile label={t('op.today.attention')} tone={summary.attentionTotalCount > 0 ? 'warn' : 'ok'} onClick={go({ workspace: 'dashboard', destination: 'summary' })}>
            {summary.attentionTotalCount > 0 ? summary.attentionTotalCount : t('op.today.allGood')}
          </Tile>
        )}
        {dashboard && (
          <Tile label={t('op.today.shift')} onClick={go({ workspace: 'cash' })}>
            {dashboard.shift.state === 'open' ? t('op.today.shiftOpen') : t('op.today.shiftClosed')}
          </Tile>
        )}
      </div>
      {summary === null && dashboard === null && <p className="today-empty">{t('op.today.noData')}</p>}
      {launch === 'rest' && <LaunchRest steps={steps.filter((step) => step.done === false)} />}
    </div>
  );
}

function Tile({ label, tone, onClick, children }: { label: string; tone?: 'ok' | 'warn'; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`today-tile${tone ? ` today-tile--${tone}` : ''}`} onClick={onClick}>
      <span>{label}</span>
      <strong>{children}</strong>
    </button>
  );
}

function LaunchRest({ steps }: { steps: readonly LaunchStep[] }) {
  const { t } = useI18n();
  return (
    <div className="today-launch-rest">
      <span>{t('op.launch.rest')}</span>
      {steps.map((step) => canNavigate(step.intent)
        ? <Button key={step.id} size="sm" variant="ghost" onClick={() => requestNavigation(step.intent)}>{t(step.labelKey)}</Button>
        : <span key={step.id}>{t(step.labelKey)}</span>)}
    </div>
  );
}

function LaunchChecklist({ steps }: { steps: readonly LaunchStep[] }) {
  const { t } = useI18n();
  const clubSuspended = useClubSuspended();
  const required = steps.filter((step) => !step.optional);
  const doneRequired = required.filter((step) => step.done === true).length;
  return (
    <section className="today-launch" aria-labelledby="today-launch-title">
      <header>
        <h2 id="today-launch-title">{t('op.launch.title')}</h2>
        <p>{doneRequired < required.length
          ? t('op.launch.progress', { done: doneRequired, total: required.length })
          : t(clubSuspended ? 'op.shell.club.blocked' : 'op.launch.readyForGuests')}</p>
      </header>
      <ol>
        {steps.map((step) => (
          <li key={step.id} className={`today-launch-step${step.done === true ? ' done' : ''}`}>
            {step.done === true
              ? <CheckCircle2 size={18} aria-label={t('op.launch.done')} />
              : step.done === null
                ? <HelpCircle size={18} aria-label={t('op.launch.unknown')} />
                : <Circle size={18} aria-label={t('op.launch.todo')} />}
            <div>
              <strong>{t(step.labelKey)}{step.optional ? <small> · {t('op.launch.optional')}</small> : null}</strong>
              {step.note ? <span>{t(step.note.key, { count: step.note.count })}</span> : step.done !== true && <span>{t(step.hintKey)}</span>}
            </div>
            {(step.done !== true || step.note) && canNavigate(step.intent) && (
              <Button size="sm" variant={step.optional ? 'ghost' : 'secondary'} onClick={() => requestNavigation(step.intent)}>{t(step.actionKey)}</Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
