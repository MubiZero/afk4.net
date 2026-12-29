import { formatDuration } from '@afk4/formatting';
import { useI18n } from '@afk4/i18n';
import type { PlayerPackageDto } from '../operatorApiClients';
import { EmptyState } from '../operatorPrimitives';
import { projectPlayerPackage } from './playersModel';
import { DeferredSkeleton, SkeletonLine } from '../LoadingSkeleton';

export function PackagesSection({ packages, loading, errorDetail, canSellPackage = false, onSellPackage }: {
  packages: PlayerPackageDto[];
  loading: boolean;
  errorDetail?: string;
  canSellPackage?: boolean;
  onSellPackage?: () => void;
}) {
  const { t, locale } = useI18n();
  // Заголовок от ответа не зависит и стоит сразу; на месте пакетов — пакет той же разметки. Название,
  // минуты и срок идут одной строкой текста, и в ширину карточки она переносится на вторую.
  if (loading) {
    return (
      <section className="clients-packages-section">
        <h3 className="ui-section-label">{t('op.players.profile.packagesLabel')}</h3>
        <DeferredSkeleton><article data-skeleton="list" aria-hidden="true"><SkeletonLine width="90%" /><SkeletonLine width="45%" /></article></DeferredSkeleton>
      </section>
    );
  }
  if (errorDetail) return <section className="clients-packages-section"><h3 className="ui-section-label">{t('op.players.profile.packagesLabel')}</h3><p role="alert">{errorDetail}</p></section>;
  if (packages.length === 0) {
    return (
      <section className="clients-packages-section">
        <h3 className="ui-section-label">{t('op.players.profile.packagesLabel')}</h3>
        <EmptyState
          inline
          title={t('op.players.packages.emptyTitle')}
          next={canSellPackage && onSellPackage
            ? { kind: 'action', label: t('op.players.packages.sellBtn'), onClick: onSellPackage }
            : { kind: 'calm', hint: t('op.players.packages.emptyHint') }}
        />
      </section>
    );
  }
  return (
    <section className="clients-packages-section">
      <h3 className="ui-section-label">{t('op.players.profile.packagesLabel')}</h3>
      {packages.map((pkg) => {
        const view = projectPlayerPackage(pkg, t, locale);
        return <article key={view.id}>
          <b>{view.name}</b>
          <em>{view.isRefunded ? t('op.players.packages.refunded') : view.isExpired ? t('op.players.packages.expired') : view.outsideNow ? t('op.players.packages.outsideNow') : t('op.players.status.active')}</em>
          <p>
            <span>{t('op.players.packages.included', { duration: formatDuration(view.remainingIncludedMinutes, t) })}</span>
            <span>{t('op.players.packages.bonus', { duration: formatDuration(view.remainingBonusMinutes, t) })}</span>
            {view.hoursLabel !== null && <span>{t('op.players.packages.hours', { hours: view.hoursLabel })}</span>}
            <span>{view.expiryLabel ? t(view.isRefunded ? 'op.players.packages.refundedOn' : 'op.players.packages.expiresOn', { date: view.expiryLabel }) : t('op.players.packages.perpetual')}</span>
          </p>
        </article>;
      })}
    </section>
  );
}
