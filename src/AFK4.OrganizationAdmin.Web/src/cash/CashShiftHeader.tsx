import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';
import { SectionHeader, useLoadable, usePolling, type HeaderCounts } from '@afk4/ui/react';
import { createAuthenticatedOperatorClients, shellOperationalRefreshMs } from '../operatorHelpers';
import { Money } from '../operatorPrimitives';
import type { OperatorBackendContext } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';
import type { ShiftRevenueDto } from '../operatorApiClients';
import { buildCashHeader } from './cashModel';
import { CashShiftCommandBar, type CashShiftActionsClient } from './CashShiftCommandBar';

interface ShiftRevenueReader {
  current(branchId: string): Promise<ShiftRevenueDto | null>;
}

// Шапка раздела «Касса»: деньги смены и её команды (открыть/внести/изъять/закрыть) — на любой
// вкладке, включая «Смену»: вкладка их не повторяет, и шапка не пропадает при переключении.
// Действие → onShiftChanged → раздел бампает shiftNonce → шапка и вкладка перечитывают смену.
export function CashShiftHeader({
  backend,
  currencyCode,
  session = null,
  shiftNonce = 0,
  orderNonce = 0,
  onShiftChanged = () => {},
  client: injectedClient,
  actions,
  tabs
}: {
  backend: OperatorBackendContext | null;
  currencyCode: string;
  session?: OperatorAuthSession | null;
  shiftNonce?: number;
  /** Растёт от заказов с ПК: деньги смены надо перечитать, хотя кассир ничего не нажимал. */
  orderNonce?: number;
  onShiftChanged?: () => void;
  client?: ShiftRevenueReader;
  actions?: CashShiftActionsClient;
  tabs?: ReactNode;
}) {
  const { t } = useI18n();
  // Боевой клиент строим только при backend && !injectedClient: тесты подают injectedClient с
  // фейковым backend, на котором createAuthenticatedOperatorClients/PlatformApiClient падает на init.
  // injectedClient — в deps массива (закрывает exhaustive-deps; иначе тест с фейк-backend ломался — урок S0).
  const memoizedClient = useMemo(
    () => (backend && !injectedClient ? createAuthenticatedOperatorClients(backend.config, backend.session).shiftRevenue : null),
    [backend?.config, backend?.session, injectedClient]
  );
  const client = injectedClient ?? memoizedClient;
  // Деньги смены меняются и без кассира: гость заказывает с ПК, соседняя стойка продаёт.
  const [tick, setTick] = useState(0);
  usePolling(() => setTick((value) => value + 1), shellOperationalRefreshMs);
  // undefined — ещё не спросили или не ответили: до ответа шапка не утверждает ни «открыта», ни «не открыта».
  const loaded = useLoadable(
    (signal) => (injectedClient ?? createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).shiftRevenue).current(backend!.branchId),
    [client, backend?.branchId],
    { quietDeps: [shiftNonce, orderNonce, tick], enabled: client !== null && backend !== null }
  );
  // Фоновое перечитывание на плохой связи не должно стирать деньги и кнопки смены (вместе с
  // открытым окном закрытия): держим последнее прочитанное. После своего действия — не держим:
  // старая сумма выдала бы его за несделанное.
  const last = useRef<{ branchId: string | undefined; shiftNonce: number; data: ShiftRevenueDto | null } | null>(null);
  if (loaded.status === 'ready') last.current = { branchId: backend?.branchId, shiftNonce, data: loaded.data };
  const revenue: ShiftRevenueDto | null | undefined =
    loaded.status === 'ready' ? loaded.data : last.current !== null && last.current.branchId === backend?.branchId && last.current.shiftNonce === shiftNonce
      ? last.current.data
      : undefined;

  const known = revenue !== undefined;
  const header = buildCashHeader(revenue ?? null);
  const counts: HeaderCounts = !known
    ? []
    : header.isOpen
      ? [
        { label: t('op.cash.metric.inHand'), value: <Money minorUnits={header.cashInHand?.minorUnits ?? 0} currencyCode={currencyCode} /> },
        { label: t('op.cash.metric.revenue'), value: <Money minorUnits={header.revenueTotal?.minorUnits ?? 0} currencyCode={currencyCode} /> }
      ]
      : [{ label: t('op.cash.tab.shift'), value: t('op.cash.header.closed'), tone: 'warning' }];

  return (
    <SectionHeader
      title={t('op.cash.title')}
      counts={counts}
      tabs={tabs}
      action={known ? (
        <CashShiftCommandBar
          backend={backend}
          session={session}
          shiftId={revenue?.shiftId ?? null}
          isOpen={header.isOpen}
          openedByStaffUserId={revenue?.openedByStaffUserId ?? null}
          expectedCash={header.cashInHand}
          currencyCode={currencyCode}
          revenue={revenue ?? null}
          onShiftChanged={onShiftChanged}
          actions={actions}
        />
      ) : undefined}
    />
  );
}
