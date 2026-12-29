import { formatMinorUnits } from '@afk4/i18n';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, Field } from '@afk4/ui/react';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonCard, SkeletonChart, SkeletonRows, SkeletonTiles } from '@/components/ui/skeletons';
import { useI18n } from '@/i18n/I18nProvider';
import { majorToMinor } from '@afk4/money';
import { formatDateParts } from '@afk4/formatting';
import type { BranchDynamicsApi } from '@/api/platformClients/branchDynamics';
import type { BranchDynamics, OrganizationBranch } from '@/api/types';
import { countAliveDays, toDynamicsSeries } from './dynamicsModel';
import { useBranchDynamics } from './useBranchDynamics';

type Client = Pick<BranchDynamicsApi, 'getBranchDynamics'>;

// Высота обоих графиков — одна на график и его заглушку.
const DYNAMICS_CHART_HEIGHT = 220;

export function OrganizationDynamicsTab({ client, organizationId, branches }: {
  client: Client;
  organizationId: string;
  branches: OrganizationBranch[];
}) {
  const i18n = useI18n();
  const [selectedBranchId, setSelectedBranchId] = useState(branches[0]?.branchId ?? '');
  // ErrorBoundary.resetKey сбрасывает только собственное состояние границы ошибок, а не
  // пересоздаёт детей — значит, при переходе на другую организацию (или просто при смене набора
  // филиалов) этот компонент не размонтируется и selectedBranchId может пережить организацию,
  // которой он принадлежал. Состояние выбора не должно пережить смену организации: если
  // сохранённый id не встречается в актуальном списке филиалов, откатываемся на первый.
  const branchId = branches.some(branch => branch.branchId === selectedBranchId)
    ? selectedBranchId
    : (branches[0]?.branchId ?? '');
  const state = useBranchDynamics(client, organizationId, branchId);

  if (branches.length === 0) return <EmptyState message={i18n.t('platform.dynamics.noBranches')} next="elsewhere" />;

  return (
    <div className="pc-analytics">
      {branches.length > 1 ? (
        <Field label={i18n.t('common.branch')}>
          <Select
            value={branchId}
            onChange={setSelectedBranchId}
            options={branches.map(branch => ({ value: branch.branchId, label: branch.name }))}
          />
        </Field>
      ) : null}

      {state.status === 'loading' ? (
        <DeferredSkeleton>
          <SkeletonTiles count={3} className="pc-analytics-summary" tileClassName="pc-analytics-tile" labelClassName="pc-analytics-tile-label" valueClassName="pc-analytics-tile-value" />
          <SkeletonRows rows={3} rowClassName="pc-kv" />
          <SkeletonCard><SkeletonChart height={DYNAMICS_CHART_HEIGHT} /></SkeletonCard>
          <SkeletonCard><SkeletonChart height={DYNAMICS_CHART_HEIGHT} /></SkeletonCard>
        </DeferredSkeleton>
      ) : null}
      {state.status === 'error' ? (
        <ErrorState title={i18n.t('platform.dynamics.error')} message={state.message} retryLabel={state.canRetry ? i18n.t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} />
      ) : null}
      {state.status === 'ready' ? <DynamicsContent i18n={i18n} data={state.data} /> : null}
    </div>
  );
}

// Верхнеуровневая функция, а не компонент, вложенный в рендер OrganizationDynamicsTab: вложенное
// определение пересоздавало бы тип компонента на каждый рендер и размонтировало бы поддерево.
function DynamicsContent({ i18n, data }: { i18n: ReturnType<typeof useI18n>; data: BranchDynamics }) {
  const { t, formatNumber, locale } = i18n;
  // День приходит как «2026-12-28» без пояса: читаем и пишем его в UTC, чтобы число не съехало.
  const shortDay = (day: string) => formatDateParts(day, locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const longDay = (day: string) => formatDateParts(day, locale, { dateStyle: 'medium', timeZone: 'UTC' });

  if (data.days.length === 0) return <EmptyState message={t('platform.dynamics.empty')} next="calm" />;

  const series = toDynamicsSeries(data.days);
  // Сервер уже посчитал «не выходил на связь» и «нет данных» (daysWithoutAgent/daysWithUnknownAgent
  // в ответе) — эти цифры берём оттуда, а не пересчитываем заново по `days` на клиенте (два места,
  // считающие одно и то же число, расходятся). «Выходил на связь» сервер отдельно не отдаёт —
  // единственная величина здесь, которую действительно неоткуда взять, кроме клиента.
  const aliveDays = countAliveDays(data.days);

  return (
    <>
      <div className="pc-analytics-summary">
        <SummaryTile
          label={t('platform.dynamics.summary.revenue')}
          value={formatMinorUnits(data.totalRevenue.minorUnits, data.totalRevenue.currencyCode)}
        />
        <SummaryTile
          label={t('platform.dynamics.summary.sessions')}
          value={formatNumber(data.totalSessionCount)}
        />
        <SummaryTile value={t('platform.dynamics.summary.daysWithoutAgent', { count: data.daysWithoutAgent })} />
      </div>

      {data.daysWithUnknownAgent > 0 || data.missingDayCount > 0 ? (
        <p className="pc-analytics-empty">
          {data.daysWithUnknownAgent > 0 ? t('platform.dynamics.summary.daysUnknown', { count: data.daysWithUnknownAgent }) : null}
          {data.daysWithUnknownAgent > 0 && data.missingDayCount > 0 ? ' · ' : null}
          {data.missingDayCount > 0 ? t('platform.dynamics.summary.missingDays', { count: data.missingDayCount }) : null}
        </p>
      ) : null}

      {/* Явные три величины связи рядом: не выходил на связь (data.daysWithoutAgent) и нет данных
          (data.daysWithUnknownAgent) — разные факты, которые нельзя схлопывать в один «плохой»
          бакет. Оба берутся из ответа сервера, а не пересчитываются заново. */}
      <Card>
        <CardContent>
          <div className="pc-kv"><span>{t('platform.dynamics.agent.alive')}</span><span className="ui-num">{formatNumber(aliveDays)}</span></div>
          <div className="pc-kv"><span>{t('platform.dynamics.agent.dead')}</span><span className="ui-num">{formatNumber(data.daysWithoutAgent)}</span></div>
          <div className="pc-kv"><span>{t('platform.dynamics.agent.unknown')}</span><span className="ui-num">{formatNumber(data.daysWithUnknownAgent)}</span></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('platform.dynamics.chart.revenue')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="pc-analytics-chart">
            <ResponsiveContainer width="100%" height={DYNAMICS_CHART_HEIGHT}>
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-soft)" />
                <XAxis dataKey="date" stroke="var(--text-tertiary)" fontSize={12} tickFormatter={shortDay} />
                <YAxis stroke="var(--text-tertiary)" fontSize={12} />
                <Tooltip
                  formatter={value => formatMinorUnits(majorToMinor(Number(value)), data.totalRevenue.currencyCode)}
                  contentStyle={{ background: 'var(--surface-elevated)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-sm)' }}
                  labelFormatter={label => longDay(String(label))}
                />
                <Line type="monotone" dataKey="revenue" stroke="var(--accent)" name={t('platform.dynamics.series.revenue')} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('platform.dynamics.chart.sessions')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="pc-analytics-chart">
            <ResponsiveContainer width="100%" height={DYNAMICS_CHART_HEIGHT}>
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-soft)" />
                <XAxis dataKey="date" stroke="var(--text-tertiary)" fontSize={12} tickFormatter={shortDay} />
                <YAxis stroke="var(--text-tertiary)" fontSize={12} allowDecimals={false} />
                <Tooltip labelFormatter={label => longDay(String(label))} contentStyle={{ background: 'var(--surface-elevated)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-sm)' }} />
                <Line type="monotone" dataKey="sessions" stroke="var(--success)" name={t('platform.dynamics.series.sessions')} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <p className="pc-analytics-footnote">{t('platform.dynamics.footnote')}</p>
    </>
  );
}

function SummaryTile({ label, value }: { label?: string; value: string }) {
  return (
    <div className="pc-analytics-tile">
      {label !== undefined ? <span className="pc-analytics-tile-label">{label}</span> : null}
      <span className="pc-analytics-tile-value ui-money">{value}</span>
    </div>
  );
}
