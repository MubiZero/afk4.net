import { formatDateParts } from '@afk4/formatting';
import { formatMinorUnits } from '@afk4/i18n';
import { PLAN_LABEL } from '@/platform/organizations/organizationsModel';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@afk4/ui/react';
import { ErrorState, EmptyState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonTable } from '@/components/ui/skeletons';
import { useI18n } from '@/i18n/I18nProvider';
import type { SubscriptionsApi } from '@/api/platformClients/subscriptions';
import { useSubscriptions } from './useSubscriptions';
import {
  filterSubscriptions, SUBSCRIPTION_STATUS_VARIANT, SUBSCRIPTION_STATUS_LABEL,
  INTERVAL_LABEL, SUBSCRIPTION_STATUS_FILTERS
} from './billingModel';

export function SubscriptionsTab({ client }: { client: SubscriptionsApi }) {
  const { t, locale } = useI18n();
  const state = useSubscriptions(client);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');

  // Фильтры не зависят от ответа и стоят на своём месте и во время загрузки: под ними ждёт
  // таблица, а не пустота, и поиск можно набрать, пока она идёт.
  const filters = (
    <div className="pc-filters">
      <Input
        placeholder={t('platform.billing.search.placeholder')}
        aria-label={t('platform.billing.search.placeholder')}
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      <Select
        aria-label={t('common.status')}
        value={status}
        onChange={setStatus}
        options={SUBSCRIPTION_STATUS_FILTERS.map(value => ({
          value,
          label: value === 'all' ? t('platform.billing.filter.allStatuses') : t(SUBSCRIPTION_STATUS_LABEL[value])
        }))}
      />
    </div>
  );

  if (state.status === 'loading') return <>{filters}<DeferredSkeleton><SkeletonTable columns={6} /></DeferredSkeleton></>;
  if (state.status === 'error') return <ErrorState message={state.message} retryLabel={state.canRetry ? t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} />;

  const rows = filterSubscriptions(state.data, { query, status });

  return (
    <>
      {filters}

      {state.data.length === 0 ? (
        <EmptyState message={t('platform.billing.empty.subscriptions')} next="elsewhere" />
      ) : rows.length === 0 ? (
        <EmptyState message={t('state.empty.filtered')} next={{ label: t('state.empty.resetFilter'), onClick: () => { setQuery(''); setStatus('all'); } }} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('platform.billing.column.organization')}</TableHead>
              <TableHead>{t('platform.billing.column.plan')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead className="ui-num">{t('common.amount')}</TableHead>
              <TableHead>{t('platform.billing.column.interval')}</TableHead>
              <TableHead>{t('platform.billing.column.periodEnd')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(subscription => (
              <TableRow key={subscription.organizationSubscriptionId}>
                <TableCell>{subscription.organizationName}</TableCell>
                <TableCell title={subscription.planCode}>{PLAN_LABEL[subscription.planCode] !== undefined ? t(PLAN_LABEL[subscription.planCode]) : subscription.planCode}</TableCell>
                <TableCell>
                  <Badge variant={SUBSCRIPTION_STATUS_VARIANT[subscription.status] ?? 'outline'}>
                    {SUBSCRIPTION_STATUS_LABEL[subscription.status] !== undefined ? t(SUBSCRIPTION_STATUS_LABEL[subscription.status]) : subscription.status}
                  </Badge>
                </TableCell>
                <TableCell className="ui-num">{formatMinorUnits(subscription.amountMinorUnits, subscription.currencyCode)}</TableCell>
                <TableCell>{INTERVAL_LABEL[subscription.billingInterval] !== undefined ? t(INTERVAL_LABEL[subscription.billingInterval]) : subscription.billingInterval}</TableCell>
                <TableCell>{formatDateParts(subscription.currentPeriodEndUtc, locale, { dateStyle: 'medium' })}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
