import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePolling } from '@afk4/ui/react';
import { OrganizationStatusNames, type OrganizationClubStatusDto } from '@afk4/contracts';
import type { OperatorAuthSession } from '../authClient';
import type { AuthStatus, OperatorConfig } from '../operatorTypes';
import { createAuthenticatedOperatorClients, shellOperationalRefreshMs } from '../operatorHelpers';
import { CLUB_SUSPENDED_EVENT } from '../platformApi';

/** Приостановлен ли клуб: новое (посадка, продажа, продление) в этом случае погашено. */
export const ClubSuspendedContext = createContext(false);
export const useClubSuspended = () => useContext(ClubSuspendedContext);

/**
 * Состояние клуба на платформе. Возвращает его, только когда клуб отключён: сервер продолжает
 * отдавать чтения, и без этого вопроса Панель приостановленного клуба выглядела бы рабочей.
 * Спрашивается при входе, дальше вместе с прочими сведениями оболочки и сразу после отказа.
 */
export function useClubStatus(
  authStatus: AuthStatus,
  authSession: OperatorAuthSession | null,
  config: OperatorConfig,
  refreshMs: number = shellOperationalRefreshMs
): OrganizationClubStatusDto | null {
  const [status, setStatus] = useState<OrganizationClubStatusDto | null>(null);
  const poll = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (authStatus !== 'signed-in' || authSession === null) {
      setStatus(null);
      return undefined;
    }

    let disposed = false;
    const clients = createAuthenticatedOperatorClients(config, authSession);
    const load = () => {
      clients.orgBilling.getClubStatus()
        // Обрыв связи оставляет последнее известное: это не повод ни пугать, ни снимать полосу.
        .then((result) => { if (!disposed) setStatus(result); })
        .catch(() => {});
    };
    load();
    poll.current = load;
    window.addEventListener(CLUB_SUSPENDED_EVENT, load);

    return () => {
      disposed = true;
      poll.current = null;
      window.removeEventListener(CLUB_SUSPENDED_EVENT, load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus, authSession, config.platformBaseUrl]);

  usePolling(() => poll.current?.(), refreshMs);

  return status?.status === OrganizationStatusNames.Suspended || status?.status === OrganizationStatusNames.DeletionPending
    ? status
    : null;
}
