import type { PlatformApiClient } from '@/api/platformApi';
import type { OrganizationOwnerInvite } from '@/api/types';
import { Page } from '@/components/layout/Page';
import { Tabs, ErrorBoundary } from '@afk4/ui/react';
import { ErrorState, ForbiddenState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonCard, SkeletonControl, SkeletonLine, SkeletonRows, SkeletonTabs } from '@/components/ui/skeletons';
import { useI18n, type MessageKey } from '@/i18n/I18nProvider';
import type { OrganizationTab } from '@/routing/platformRoute';
import { useOrganizationDetail } from './useOrganizationDetail';
import { ClientPassport } from './ClientPassport';
import { OrganizationClubsTab } from './OrganizationClubsTab';
import { OrganizationHealthSection } from './OrganizationHealthSection';
import { OrganizationInvoicesSection } from './OrganizationInvoicesSection';
import { OrganizationLimitsSection } from './OrganizationLimitsSection';
import { OrganizationOwnerInvitesSection } from './OrganizationOwnerInvitesSection';
import { OrganizationSupportNotesSection } from './OrganizationSupportNotesSection';
import { SupportAccessSection } from './SupportAccessSection';
import { OrganizationUpdateChannelSection } from './OrganizationUpdateChannelSection';
import { OrganizationHistoryTab } from './OrganizationHistoryTab';
import { OrganizationDynamicsTab } from './OrganizationDynamicsTab';
import { OrganizationFeaturesTab } from './OrganizationFeaturesTab';
import { OffboardingTab } from './OffboardingTab';

const TABS: { value: OrganizationTab; labelKey: MessageKey; allowed: (access: OrganizationPageAccess) => boolean }[] = [
  { value: 'clubs', labelKey: 'common.branches', allowed: () => true },
  { value: 'dynamics', labelKey: 'platform.organization.tab.dynamics', allowed: () => true },
  { value: 'features', labelKey: 'platform.organization.features.tab', allowed: () => true },
  { value: 'invoices', labelKey: 'platform.organization.tab.invoices', allowed: access => access.canViewBilling },
  { value: 'limits', labelKey: 'platform.organization.tab.limits', allowed: access => access.canManageLimits },
  { value: 'updates', labelKey: 'platform.organization.tab.updates', allowed: access => access.canManageUpdateChannel },
  { value: 'access', labelKey: 'platform.organization.tab.access', allowed: access => access.canManageAccess || access.canViewSupportNotes || access.canUseSupportAccess },
  { value: 'history', labelKey: 'platform.organization.tab.history', allowed: access => access.canViewAudit },
  { value: 'offboarding', labelKey: 'platform.organization.tab.offboarding', allowed: access => access.canManageOffboarding }
];

export interface OrganizationPageAccess {
  /// Приостановить или вернуть клуб сервер даёт по праву на статус, лимиты — по праву на лимиты.
  /// Раньше оба стерегло «любое из create/status/limits».
  canManageStatus: boolean;
  canManageLimits: boolean;
  /// Филиал сервер заводит по праву на заведение организаций, а не по общему «управлению».
  canAddBranch: boolean;
  canManageAccess: boolean;
  canViewSupportNotes: boolean;
  /// Писать и править заметки — отдельное право; смотреть можно и без него.
  canManageSupportNotes: boolean;
  /// Выданные доступы поддержки сервер показывает только по `platform.support.access`.
  canUseSupportAccess: boolean;
  canViewBilling: boolean;
  /// Условия обслуживания и отсрочку сервер правит по праву на подписки.
  canManageSubscriptions: boolean;
  /// Отметить счёт оплаченным и аннулировать его сервер спрашивает по отдельному праву на счета.
  canManageInvoices: boolean;
  canManageProfile: boolean;
  canManageUpdateChannel: boolean;
  canTransferOwner: boolean;
  canViewAudit: boolean;
  canManageOffboarding: boolean;
  canManageFeatures: boolean;
}

export function OrganizationPage({ client, organizationId, tab, access, initialInvite, onTabChange, onBack, onChanged }: {
  client: PlatformApiClient;
  organizationId: string;
  tab: OrganizationTab;
  access: OrganizationPageAccess;
  initialInvite: OrganizationOwnerInvite | null;
  onTabChange: (tab: OrganizationTab) => void;
  onBack: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const state = useOrganizationDetail(client.organizations, organizationId);
  // Возврат к списку доступен на ЛЮБОМ состоянии экрана, включая ошибку загрузки: раньше выйти
  // из карточки можно было только уходом в другой раздел рейла.
  const back = { label: t('platform.organization.backToClubs'), onBack };

  const visibleTabs = TABS.filter(item => item.allowed(access));

  if (state.status === 'loading') {
    return (
      // Название и короткое имя клиента ждут так же, как тело: 180 мс тишины, потом заглушка.
      <Page back={back} width="full" title={<DeferredSkeleton><SkeletonLine width="12em" /></DeferredSkeleton>}>
        <DeferredSkeleton><OrganizationPageSkeleton tabCount={visibleTabs.length} /></DeferredSkeleton>
      </Page>
    );
  }
  if (state.status === 'error') {
    return <Page back={back}><ErrorState title={t('platform.organization.drawer.error')} message={state.message} retryLabel={state.canRetry ? t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} /></Page>;
  }

  const organization = state.data;
  const apply = (next: typeof organization) => { state.apply(next); onChanged(); };
  if (!visibleTabs.some(item => item.value === tab)) {
    return (
      <Page back={back} width="form">
        <ForbiddenState title={t('state.forbidden.title')} message={t('state.forbidden.message')} actionLabel={t('common.branches')} onAction={() => onTabChange('clubs')} />
      </Page>
    );
  }

  const boundaryProps = { className: 'management-panel', message: t('platform.organization.tabBoundary.error'), retryLabel: t('platform.organization.tabBoundary.retry') };
  // Панели вкладок и так размонтируются при переключении (каждая — условная ветка), но граница
  // паспорта живёт всё время жизни экрана: её resetKey обязан следить за организацией, иначе
  // застрявшая ошибка переедет на следующего клиента.
  const tabResetKey = `${organizationId}:${tab}`;

  return (
    <Page back={back} width="full" title={organization.name}>
      <div className="pc-client">
        <div className="pc-client-main">
          <Tabs
            label={t('platform.organization.tabs.label')}
            value={tab}
            onChange={onTabChange}
            items={visibleTabs.map(item => ({ value: item.value, label: t(item.labelKey) }))}
          />

          <div role="tabpanel" className="pc-client-panel">
            {tab === 'clubs' ? (
              <>
                <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationHealthSection client={client.organizations} organizationId={organizationId} /></ErrorBoundary>
                <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}>
                  <OrganizationClubsTab
                    client={client.pulse}
                    organizationsClient={client.organizations}
                    organizationId={organizationId}
                    branches={organization.branches}
                    limits={organization.limits}
                    canAddBranch={access.canAddBranch}
                    onBranchCreated={branch => apply({ ...organization, branches: [...organization.branches, branch] })}
                  />
                </ErrorBoundary>
              </>
            ) : null}
            {tab === 'invoices' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationInvoicesSection
              client={client.invoices}
              organizationId={organizationId}
              canManage={access.canManageInvoices}
              canManageInvoices={access.canManageInvoices}
            /></ErrorBoundary> : null}
            {/* Статус клуба меняется только в паспорте справа (решение владельца 29.09): второй
                переключатель статуса здесь предлагал то же самое другими словами. */}
            {tab === 'limits' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationLimitsSection client={client.organizations} organization={organization} onUpdated={apply} /></ErrorBoundary> : null}
            {tab === 'updates' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationUpdateChannelSection client={client.organizations} organization={organization} onUpdated={apply} /></ErrorBoundary> : null}
            {tab === 'access' ? (
              <>
                {access.canManageAccess ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationOwnerInvitesSection client={client.organizationOwnerInvites} organizationId={organizationId} branches={organization.branches} initialInvite={initialInvite} /></ErrorBoundary> : null}
                {access.canViewSupportNotes ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationSupportNotesSection client={client.supportNotes} organizationId={organizationId} canWrite={access.canManageSupportNotes} /></ErrorBoundary> : null}
                {access.canUseSupportAccess ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><SupportAccessSection client={client.supportAccess} organizationId={organizationId} /></ErrorBoundary> : null}
              </>
            ) : null}
            {tab === 'history' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationHistoryTab client={client.audit} organizationId={organizationId} /></ErrorBoundary> : null}
            {tab === 'dynamics' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationDynamicsTab client={client.branchDynamics} organizationId={organizationId} branches={organization.branches} /></ErrorBoundary> : null}
            {tab === 'offboarding' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OffboardingTab client={client.offboarding} organizationId={organizationId} onPurged={onChanged} /></ErrorBoundary> : null}
            {tab === 'features' ? <ErrorBoundary {...boundaryProps} resetKey={tabResetKey}><OrganizationFeaturesTab client={client.features} organizationId={organizationId} planCode={organization.planCode} canManage={access.canManageFeatures} /></ErrorBoundary> : null}
          </div>
        </div>

        <ErrorBoundary {...boundaryProps} resetKey={organizationId}>
          <ClientPassport
            client={{
              organizations: client.organizations,
              subscriptions: client.subscriptions,
              organizationOwnerInvites: client.organizationOwnerInvites,
              debt: client.debt,
              plans: client.plans,
              pulse: client.pulse
            }}
            organization={organization}
            access={access}
            onUpdated={apply}
          />
        </ErrorBoundary>
      </div>
    </Page>
  );
}

// Карточка клиента, пока она грузится: вкладки (их число известно по правам), панель вкладки и
// паспорт справа — та же двухколоночная раскладка .pc-client, что у настоящей.
function OrganizationPageSkeleton({ tabCount }: { tabCount: number }) {
  return (
    <div className="pc-client" aria-hidden="true">
      <div className="pc-client-main">
        <SkeletonTabs count={tabCount} />
        <div className="pc-client-panel">
          <SkeletonCard><SkeletonRows rows={3} rowClassName="pc-list-row" /></SkeletonCard>
        </div>
      </div>
      <aside className="ui-inspector pc-passport" data-skeleton="list">
        <div className="ui-inspector-head">
          <div className="ui-inspector-id"><SkeletonLine width="9em" /><SkeletonLine width="12em" /></div>
        </div>
        <div className="ui-inspector-body">
          <SkeletonControl width="100%" />
          <dl className="ui-facts">
            {[0, 1, 2, 3].map(row => <div key={row} className="ui-facts-row"><dt><SkeletonLine width="7em" /></dt><dd><SkeletonLine width="5em" /></dd></div>)}
          </dl>
        </div>
      </aside>
    </div>
  );
}
