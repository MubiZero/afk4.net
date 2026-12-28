import { useI18n, type MessageKey } from '@afk4/i18n';
import { Alert, Button } from '@afk4/ui/react';
import type { OperatorAuthSession } from './authClient';
import { canNavigate, requestNavigation } from './navigationIntent';
import { hasPermission, permissionNames } from './operatorPermissions';

/** Смены нет: сказано до нажатия, а не отказом после, и тут же ход туда, где смену открывают. */
export function ShiftClosedNotice({ session, messageKey, spaced }: {
  session: OperatorAuthSession | null;
  messageKey: MessageKey;
  spaced?: boolean;
}) {
  const { t } = useI18n();
  const canOpen = hasPermission(session, permissionNames.openShift) && canNavigate({ workspace: 'cash' });
  return (
    <Alert tone="warning" spaced={spaced} className="shift-closed-notice">
      <span>{t(messageKey)}</span>
      {canOpen && (
        <Button size="sm" onClick={() => requestNavigation({ workspace: 'cash' })}>{t('op.map.shiftClosed.open')}</Button>
      )}
    </Alert>
  );
}
