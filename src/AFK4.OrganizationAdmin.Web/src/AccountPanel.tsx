import { useRef } from 'react';
import { useI18n } from '@afk4/i18n';
import { PhoneVerificationCard, type PhoneVerificationBackend } from './PhoneVerificationCard';
import { requestNavigation } from './navigationIntent';
import { initialsOf } from './RailAccount';
import { Button, CloseButton, useDialogFocus, useEscapeLayer } from '@afk4/ui/react';
import { primaryRoleName, staffRoleLabel } from './operatorHelpers';

interface Props {
  backend: PhoneVerificationBackend;
  displayName: string;
  /** Отчёты о выручке в Telegram — только тем, кто видит отчёты в Панели. */
  canReceiveReports: boolean;
  /** Роли сотрудника из сессии: подпись под именем говорит, кто он в клубе. */
  roleNames?: readonly string[];
  onClose: () => void;
}

export function AccountPanel({ backend, displayName, canReceiveReports, roleNames, onClose }: Props) {
  const { t } = useI18n();
  const role = primaryRoleName(roleNames);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, true);
  useEscapeLayer(true, onClose);
  return (
    <div className="account-panel-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="account-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-panel-title"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseButton data-dialog-close="" className="account-panel-close" label={t('common.close')} onClick={onClose} />
        <header className="account-panel-identity">
          <span className="account-panel-avatar" aria-hidden="true">{initialsOf(displayName)}</span>
          <div className="account-panel-identity-text">
            <strong id="account-panel-title">{displayName}</strong>
            <span>{role ? staffRoleLabel(role, t) : t('op.auth.operator')}</span>
          </div>
        </header>
        <PhoneVerificationCard backend={backend} />
        {canReceiveReports && (
          <p className="account-panel-reports">
            <span>{t('op.account.reportsMoved')}</span>
            <Button variant="ghost" size="sm" onClick={() => { onClose(); requestNavigation({ workspace: 'dashboard', destination: 'schedules' }); }}>
              {t('op.account.reportsOpen')}
            </Button>
          </p>
        )}
      </div>
    </div>
  );
}
