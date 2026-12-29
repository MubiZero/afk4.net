import { useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { activeLocaleTag, useI18n } from '@afk4/i18n';
import { formatDateParts } from '@afk4/formatting';
import { ManagementScreen } from '../../management/ManagementScreen';
import { EmptyState, Money } from '../../operatorPrimitives';
import { createAuthenticatedOperatorClients } from '../../operatorHelpers';
import { projectOperatorError } from '../../apiErrors';
import type { OperatorBackendContext } from '../../operatorTypes';
import { SectionState } from '../SectionState';
import { SkeletonLine, SkeletonTable, SkeletonTiles } from '../../LoadingSkeleton';
import { useBilling, type BillingClient } from './useBilling';
import { ClubPlanPanel, type ClubPlanClient } from './ClubPlanPanel';
import { hasPermission, permissionNames } from '../../operatorPermissions';
import { subscriptionStatusLabelKey, subscriptionStatusTone, invoiceStatusLabelKey, invoiceStatusTone } from './billingModel';

const INVOICES_GRID = '0.6fr 1fr 1fr 1fr 0.8fr';

// «Сеть → Подписка»: тариф клуба словами и то, что клуб делает с ним сам (пробный период, тариф за
// ПК, обещанный платёж), статус и период подписки, история счетов. Сумма подписки больше не
// показывается как есть: у прежней сетки это были рубли без пересчёта (спека тарифов клуба).
// `client` подставляется в тестах — по той же причине, что у «Обновлений»: `mock.module` в bun
// течёт за пределы файла, и подмена общего фабричного хелпера задела бы соседние наборы.
export function BillingDestination({
  backend,
  client: injectedClient,
  planClient: injectedPlanClient
}: {
  backend: OperatorBackendContext | null;
  client?: BillingClient;
  planClient?: ClubPlanClient;
}): JSX.Element {
  const { t, formatDate } = useI18n();

  const client = useMemo<BillingClient | null>(() => {
    if (injectedClient !== undefined) return injectedClient;
    if (backend === null) return null;
    return {
      getSubscription: (id, signal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).orgBilling.getSubscription(id),
      listInvoices: (id, signal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).orgBilling.listInvoices(id)
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [injectedClient, backend?.config.platformBaseUrl, backend?.session.accessToken]);

  const planClient = useMemo<ClubPlanClient | null>(() => {
    if (injectedPlanClient !== undefined) return injectedPlanClient;
    // Экран с подставленным клиентом подписки (тесты) без клиента тарифа — без панели тарифа.
    if (backend === null || injectedClient !== undefined) return null;
    const billing = createAuthenticatedOperatorClients(backend.config, backend.session).orgBilling;
    return {
      ...billing,
      getPlan: (signal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).orgBilling.getPlan(),
      getDevices: (signal) => createAuthenticatedOperatorClients(backend.config, backend.session, signal).orgBilling.getDevices()
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [injectedPlanClient, injectedClient, backend?.config.platformBaseUrl, backend?.session.accessToken]);
  const canManagePlan = hasPermission(backend?.session ?? null, permissionNames.manageSubscription);

  const { subscription, invoices } = useBilling(
    client ?? { getSubscription: async () => { throw new Error('no backend'); }, listInvoices: async () => [] },
    backend?.session.organizationId ?? ''
  );

  // Весь экран меняется на ожидание или ошибку, только пока показать нечего. Как только пришла
  // хотя бы одна секция, она остаётся на экране, а соседняя говорит за себя сама.
  const nothingShown = subscription.status !== 'ready' && invoices.status !== 'ready';
  const screenState = backend === null ? 'loading'
    : !nothingShown ? 'ready'
    : subscription.status === 'loading' || invoices.status === 'loading' ? 'loading'
    : 'error';
  const subscriptionSkeleton = <SkeletonTiles count={5} className="network-billing-grid" tileClassName="network-stat" />;
  const invoicesSkeleton = <SkeletonTable gridTemplate={INVOICES_GRID} rows={3} />;
  const retryAll = () => {
    if (subscription.status === 'error') subscription.retry();
    if (invoices.status === 'error') invoices.retry();
  };

  return (
    <ManagementScreen
      title={t('op.network.dest.billing')}
      contentWidth="full"
      state={screenState}
      skeleton={
        <>
          <section className="management-panel network-billing-sub">
            {subscriptionSkeleton}
          </section>
          <section className="management-panel network-billing-invoices">
            <h3><SkeletonLine width="8em" /></h3>
            {invoicesSkeleton}
          </section>
        </>
      }
      failure={subscription.status === 'error' ? projectOperatorError(subscription.error, t) : undefined}
      onRetry={retryAll}
    >
      {screenState === 'ready' && (
        <>
          {/* Без своего заголовка: экран уже называется «Подписка». */}
          <section className="management-panel network-billing-sub" aria-label={t('op.network.billing.subscription')}>
            {planClient ? (
              <ClubPlanPanel
                client={planClient}
                canManage={canManagePlan}
                onChanged={() => { if (subscription.status === 'ready' || subscription.status === 'error') subscription.retry(); }}
              />
            ) : null}
            <SectionState section={subscription} failedTitle={t('op.network.billing.subscription.loadFailed')} skeleton={subscriptionSkeleton} />
            {subscription.status === 'ready' && (
              <dl className="network-billing-grid">
                <Field
                  label={t('common.status')}
                  value={
                    <span className={`ui-chip ui-chip--status ${subscriptionStatusTone(subscription.data.status)}`}>
                      {subscriptionStatusLabelKey(subscription.data.status)
                        ? t(subscriptionStatusLabelKey(subscription.data.status)!)
                        : subscription.data.status}
                    </span>
                  }
                />
                <Field
                  label={t('op.network.billing.period')}
                  value={t('common.range', { from: formatDateParts(subscription.data.currentPeriodStartUtc, activeLocaleTag(), { dateStyle: 'medium' }), to: formatDateParts(subscription.data.currentPeriodEndUtc, activeLocaleTag(), { dateStyle: 'medium' }) })}
                />
                <Field
                  label={t('op.network.billing.nextInvoice')}
                  value={subscription.data.nextInvoiceUtc ? formatDate(subscription.data.nextInvoiceUtc) : '—'}
                />
              </dl>
            )}
          </section>

          <section className="management-panel network-billing-invoices">
            <h3>{t('op.network.billing.invoices')}</h3>
            <SectionState section={invoices} failedTitle={t('op.network.billing.invoices.loadFailed')} skeleton={invoicesSkeleton} />
            {invoices.status !== 'ready' ? null : invoices.data.length === 0 ? (
              <EmptyState
                inline
                className="network-billing-empty"
                title={t('op.network.billing.invoices.empty')}
                next={{ kind: 'calm', hint: t('op.network.billing.invoices.emptyHint') }}
              />
            ) : (
              <div className="table-panel">
                <div className="ctable-head" style={{ gridTemplateColumns: INVOICES_GRID }} aria-hidden="true">
                  <span>{t('op.network.billing.col.number')}</span>
                  <span>{t('op.network.billing.col.issued')}</span>
                  <span>{t('common.due')}</span>
                  <span>{t('common.amount')}</span>
                  <span>{t('common.status')}</span>
                </div>
                <div className="ctable-body">
                  {invoices.data.map((inv) => (
                    <div key={inv.invoiceId} className="ctable-row" style={{ gridTemplateColumns: INVOICES_GRID }}>
                      <span>{inv.number}</span>
                      <span>{formatDate(inv.issuedAtUtc)}</span>
                      <span>{formatDate(inv.dueAtUtc)}</span>
                      <span><Money minorUnits={inv.amountMinorUnits} currencyCode={inv.currencyCode} /></span>
                      <span className={`ui-chip ui-chip--status ${invoiceStatusTone(inv.status)}`}>
                        {invoiceStatusLabelKey(inv.status) ? t(invoiceStatusLabelKey(inv.status)!) : inv.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </ManagementScreen>
  );
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="network-stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
