import { useI18n } from '@afk4/i18n';
import { OrganizationStatusNames, type OrganizationClubStatusDto } from '@afk4/contracts';

// Несъёмная полоса в том же слоте, что долг перед платформой: пока клуб отключён, это главное на
// экране. Причину пишет платформа, она показывается как есть.
export function ClubStatusBanner({ status }: { status: OrganizationClubStatusDto }) {
  const { t } = useI18n();
  const reason = status.reason?.trim();
  const rule = t('op.shell.club.bannerText');
  return (
    <div className="billing-status-banner billing-status-banner-overdue" role="alert">
      <span className="billing-status-banner-badge">
        {t(status.status === OrganizationStatusNames.DeletionPending ? 'op.shell.club.bannerLeaving' : 'op.shell.club.bannerSuspended')}
      </span>
      <span className="billing-status-banner-message" title={reason}>
        {reason ? `${rule} ${reason}` : rule}
      </span>
    </div>
  );
}
