import { useEffect, useRef, useState } from 'react';
import { toDateInputValue } from '@afk4/formatting';
import { usePolling } from '@afk4/ui/react';
import type { useI18n } from '@afk4/i18n';
import { projectOperatorError } from './apiErrors';
import type { OperatorAuthSession } from './authClient';
import { type OperatorDashboardSummaryDto, type ShiftDto } from './operatorApiClients';
import type { AuthStatus, LoadStatus, OperatorConfig } from './operatorTypes';
import { permissionNames, hasPermission } from './operatorPermissions';
import {
  shellOperationalRefreshMs,
  createAuthenticatedOperatorClients,
  dashboardRangeQuery
} from './operatorHelpers';

type Translate = ReturnType<typeof useI18n>['t'];

export interface ShellData {
  shellCurrentShift: ShiftDto | null;
  shellDashboardSummary: OperatorDashboardSummaryDto | null;
  shellLoadStatus: LoadStatus;
  shellLoadError: string | null;
  /** Сервер ответил, что открытой смены нет. Не спросили или не ответил — false. */
  shellShiftClosed: boolean;
}

// Operator shell KPI strip: current shift + today's dashboard summary. Refreshed event-driven from
// the realtime hook (reconcileSignal) with a slow safety-net poll behind it (paused on a hidden tab).
export function useShellData(
  authStatus: AuthStatus,
  authSession: OperatorAuthSession | null,
  config: OperatorConfig,
  t: Translate,
  // Bumped by the realtime hook on a session-lifecycle push or a reconnect; a change re-runs the
  // effect, which reconciles the KPIs immediately.
  reconcileSignal: number = 0,
  // Активный филиал (реактивный выбор из свитчера — Task 11). Заменяет замороженный 2-арг
  // resolveActiveBranchId(authSession, config.branchId), который игнорировал переключение.
  activeBranchId: string | null = null
): ShellData {
  const [shellCurrentShift, setShellCurrentShift] = useState<ShiftDto | null>(null);
  const [shellDashboardSummary, setShellDashboardSummary] = useState<OperatorDashboardSummaryDto | null>(null);
  const [shellLoadStatus, setShellLoadStatus] = useState<LoadStatus>('loading');
  const [shellLoadError, setShellLoadError] = useState<string | null>(null);
  const [shellShiftClosed, setShellShiftClosed] = useState(false);
  // Страховочный опрос живёт отдельно от эффекта, а запрос — в нём: эффект кладёт сюда свой.
  const poll = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (authStatus !== 'signed-in' || authSession === null) {
      setShellCurrentShift(null);
      setShellShiftClosed(false);
      setShellDashboardSummary(null);
      setShellLoadStatus('loading');
      setShellLoadError(null);
      return undefined;
    }

    const branchId = activeBranchId;
    if (!branchId) {
      setShellCurrentShift(null);
      setShellShiftClosed(false);
      setShellDashboardSummary(null);
      setShellLoadStatus('failed');
      setShellLoadError(t('op.dashboard.noBranch'));
      return undefined;
    }

    const canLoadShift = hasPermission(authSession, permissionNames.viewShift);
    const canLoadSummary = hasPermission(authSession, permissionNames.viewReports);
    if (!canLoadShift && !canLoadSummary) {
      setShellCurrentShift(null);
      setShellShiftClosed(false);
      setShellDashboardSummary(null);
      setShellLoadStatus('failed');
      setShellLoadError(null);
      return undefined;
    }

    let disposed = false;
    const clients = createAuthenticatedOperatorClients(config, authSession);

    const loadShellStatus = async () => {
      setShellLoadStatus((current) => current === 'backend' ? current : 'loading');
      setShellLoadError(null);

      let nextShift: ShiftDto | null = null;
      let shiftClosed = false;
      let nextSummary: OperatorDashboardSummaryDto | null = null;
      const errors: string[] = [];
      const today = toDateInputValue(new Date());

      await Promise.all([
        canLoadShift
          ? clients.shifts.getCurrentShift(branchId)
            .then((shift) => {
              nextShift = shift;
              shiftClosed = shift === null;
            })
            .catch((error) => {
              errors.push(projectOperatorError(error, t).detail);
            })
          : Promise.resolve(),
        canLoadSummary
          ? clients.dashboard.getSummary(branchId, dashboardRangeQuery(today, today))
            .then((summary) => {
              nextSummary = summary;
            })
            .catch((error) => {
              errors.push(projectOperatorError(error, t).detail);
            })
          : Promise.resolve()
      ]);

      if (disposed) {
        return;
      }

      setShellCurrentShift(nextShift);
      setShellShiftClosed(shiftClosed);
      setShellDashboardSummary(nextSummary);
      setShellLoadStatus(errors.length > 0 && nextShift === null && nextSummary === null ? 'failed' : 'backend');
      setShellLoadError(errors[0] ?? null);
    };

    void loadShellStatus();
    poll.current = () => void loadShellStatus();

    return () => {
      disposed = true;
      poll.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus, authSession, activeBranchId, config.platformBaseUrl, reconcileSignal]);

  usePolling(() => poll.current?.(), shellOperationalRefreshMs);

  return { shellCurrentShift, shellDashboardSummary, shellLoadStatus, shellLoadError, shellShiftClosed };
}
