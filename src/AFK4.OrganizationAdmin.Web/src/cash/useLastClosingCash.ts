import { formatMoneyInput } from '@afk4/money';
import { useEffect } from 'react';
import { useLoadable } from '@afk4/ui/react';
import { createAuthenticatedOperatorClients } from '../operatorHelpers';
import type { OperatorBackendContext } from '../operatorTypes';
import type { ShiftRevenueListDto } from '../operatorApiClients';

export interface ClosedShiftHistoryReader {
  history(branchId: string, limit?: number): Promise<ShiftRevenueListDto>;
}

/**
 * Сколько насчитали в кассе при закрытии прошлой смены: эта сумма и есть остаток, с которым
 * открывается следующая. Подсказка, не обязательное: нет права на отчёты, нет прошлой смены
 * или сервер не ответил — вернёт null, и поле остаётся как было.
 */
function useLastClosingCash(
  backend: OperatorBackendContext | null,
  enabled: boolean,
  injected?: ClosedShiftHistoryReader
): number | null {
  // Клиент строим внутри запроса: на невалидном конфиге (фейк-backend в тестах) PlatformApiClient
  // бросает при создании. Отказ не показываем: подсказка необязательна, кассир введёт сумму сам.
  const loaded = useLoadable(
    async (signal) => {
      const reader = injected ?? createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).shiftRevenue;
      const { shifts } = await reader.history(backend!.branchId, 1);
      const last = shifts[0];
      return last?.state === 'closed' && last.cash.counted ? last.cash.counted.minorUnits : null;
    },
    [backend?.branchId, backend?.session.accessToken, injected],
    { enabled: enabled && backend !== null }
  );
  return loaded.status === 'ready' ? loaded.data : null;
}

/**
 * Подставляет в поле «Старт наличных» остаток прошлой смены. Только пока поле не тронуто
 * (стоит начальный «0»): то, что кассир уже ввёл сам, не затирается.
 */
export function usePrefillStartingCash(
  backend: OperatorBackendContext | null,
  enabled: boolean,
  setStartingCash: (update: (current: string) => string) => void,
  injected?: ClosedShiftHistoryReader
): void {
  const lastClosingCash = useLastClosingCash(backend, enabled, injected);
  useEffect(() => {
    if (lastClosingCash !== null) {
      setStartingCash((current) => current === '0' ? formatMoneyInput(lastClosingCash) : current);
    }
  }, [lastClosingCash]);
}
