import { useEffect, useMemo, useState } from 'react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Tabs } from '@afk4/ui/react';
import type { OperatorAuthSession } from '../authClient';
import type { Feedback, OperatorBackendContext } from '../operatorTypes';
import { visibleCashTabs, type CashTab } from './cashModel';
import { CashShiftHeader } from './CashShiftHeader';
import { CashSalesWorkspace } from './CashSalesWorkspace';
import { CashShiftWorkspace } from './CashShiftWorkspace';
import { CashOperationsLedger } from './CashOperationsLedger';
import { CashReceiptsLedger } from './CashReceiptsLedger';
import { CashTopUpRequests, useTopUpQueue } from './CashTopUpRequests';
import { ReviewWorkspace } from '../ReviewWorkspace';
import { useFeedbackToasts } from '../useFeedbackToasts';
import { OfflineCashScreen } from '../offline/OfflineCashScreen';
import { hasAnyPermission } from '../operatorPermissions';
import { permissionNames } from '../permissionNames';
import { RejectedOfflineRecords } from '../offline/RejectedOfflineRecords';
import { createAuthenticatedOperatorClients } from '../operatorHelpers';
import { useOfflineDeskContext } from '../offline/useOfflineDesk';

const CASH_GROUPS: { labelKey: MessageKey; leaves: CashTab[] }[] = [
  { labelKey: 'op.cash.group.sale', leaves: ['sales', 'topups'] },
  { labelKey: 'op.cash.group.shift', leaves: ['shift', 'ops'] },
  { labelKey: 'op.cash.group.receipts', leaves: ['receipts', 'review'] }
];

// Раздел «Касса» = шапка раздела (деньги смены и её команды — на любой вкладке) + вкладки.
export function CashWorkspace({
  backend,
  currencyCode,
  session,
  openReceipt,
  openOrder,
  onShiftStateChanged
}: {
  backend: OperatorBackendContext | null;
  currencyCode: string;
  session: OperatorAuthSession | null;
  // Чек из командной палитры: касса открывается сразу на чеках, а не на той вкладке, где её
  // оставили в прошлый раз.
  openReceipt?: { receiptId: string } | null;
  // Заказ бара из палитры: лента заказов живёт в «Продажах», касса открывается там.
  openOrder?: { orderId: string } | null;
  /// Оболочка показывает свою строку смены и обязана перечитать её вместе с кассой.
  onShiftStateChanged?: () => void;
}) {
  const { t } = useI18n();
  const offlineDesk = useOfflineDeskContext();
  const [activeTab, setActiveTab] = useState<CashTab>(() => visibleCashTabs(session)[0] ?? 'sales');
  const [localShiftNonce, setShiftNonce] = useState(0);
  // Касса возвращается на онлайн-экран раньше, чем журнал без связи дошлётся, и прочла бы старую смену.
  const shiftNonce = localShiftNonce + (offlineDesk?.syncedCount ?? 0);
  const [feedback, setFeedback] = useState<Feedback>({ label: '', state: 'idle' });
  const [orderNonce, setOrderNonce] = useState(0);
  // Место ленты заказов — в строке вторых вкладок: она есть всегда, и пришедший заказ не сдвигает
  // продажу под пальцем кассира.
  const [ordersSlot, setOrdersSlot] = useState<HTMLDivElement | null>(null);
  useFeedbackToasts(feedback);

  const visible = new Set(visibleCashTabs(session));

  useEffect(() => {
    if (openReceipt && visible.has('receipts')) {
      setActiveTab('receipts');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openReceipt?.receiptId]);

  useEffect(() => {
    if (openOrder && visible.has('sales')) {
      setActiveTab('sales');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOrder]);
  const topUpClient = useMemo(
    () => (backend ? createAuthenticatedOperatorClients(backend.config, backend.session).dcTopUps : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session]
  );
  const topUps = useTopUpQueue(topUpClient, backend?.branchId ?? '', visible.has('topups') && !offlineDesk?.isOffline);
  // Шесть вкладок подряд администратор не держал в голове. Наверху три дела: продать, вести
  // смену, найти чек. Остальное — второй строкой внутри своего дела: пополнение рядом с продажей,
  // движение наличных рядом со сменой, согласования рядом с чеками (решение владельца 20.12).
  // Подписи второй строки не повторяют первую: «Чеки → Все чеки», а не «Чеки → Чеки».
  const leafLabel: Record<CashTab, string> = {
    sales: t('op.cash.sub.sales'),
    shift: t('op.cash.sub.shift'),
    topups: t('op.cash.topups.tab'),
    ops: t('op.cash.journal.segOps'),
    receipts: t('op.cash.sub.receipts'),
    review: t('op.cash.journal.segReview')
  };
  const groups = CASH_GROUPS
    .map((group) => ({ ...group, leaves: group.leaves.filter((leaf) => visible.has(leaf)) }))
    .filter((group) => group.leaves.length > 0);
  const activeGroup = groups.find((group) => group.leaves.includes(activeTab)) ?? groups[0];
  const tabs = groups.map((group) => ({ value: group.leaves[0], label: t(group.labelKey) }));
  const subTabs = activeGroup && activeGroup.leaves.length > 1
    ? activeGroup.leaves.map((leaf) => ({ value: leaf, label: leafLabel[leaf], count: leaf === 'topups' && topUps.rows?.length ? topUps.rows.length : undefined }))
    : [];
  // Любая денежная операция кассы: шапка и вкладка перечитывают смену.
  const bumpShift = () => setShiftNonce((n) => n + 1);
  const changeShift = () => {
    bumpShift();
    onShiftStateChanged?.();
  };

  // Без связи вкладки кассы спрашивать некого: продажа и пересменка идут через журнал на ПК стойки.
  if (offlineDesk?.isOffline) {
    return <OfflineCashScreen />;
  }

  return (
    <main className="workspace-screen cash-screen">
      <CashShiftHeader
        backend={backend}
        currencyCode={currencyCode}
        session={session}
        shiftNonce={shiftNonce}
        orderNonce={orderNonce}
        onShiftChanged={changeShift}
        tabs={tabs.length > 1 ? <Tabs items={tabs} value={activeGroup?.leaves[0] ?? activeTab} onChange={setActiveTab} label={t('op.shell.navGroup.cashier')} /> : undefined}
      />
      {subTabs.length > 0 && (
        <div className="cash-subrow">
          <Tabs className="cash-subtabs" items={subTabs} value={activeTab} onChange={setActiveTab} label={activeGroup ? t(activeGroup.labelKey) : ''} />
          <div className="cash-subrow-slot" ref={setOrdersSlot} />
        </div>
      )}
      <div className="cash-tab-content">
        {activeTab === 'sales' && (
          <CashSalesWorkspace backend={backend} currencyCode={currencyCode} session={session} openOrder={openOrder} onMoneyChanged={bumpShift} ordersSlot={subTabs.length > 0 ? ordersSlot : undefined}
            onOrderMoney={() => setOrderNonce((n) => n + 1)} />
        )}
        {/* Проводит тот, кто сажает гостей: то же право сервер проверяет у списка. */}
        {activeTab === 'shift' && backend !== null && hasAnyPermission(session, [permissionNames.startSession]) && (
          <RejectedOfflineRecords
            client={createAuthenticatedOperatorClients(backend.config, backend.session).offlineDesk}
            branchId={backend.branchId}
            shiftNonce={shiftNonce}
            onShiftChanged={bumpShift}
          />
        )}
        {activeTab === 'shift' && backend !== null && (
          <CashShiftWorkspace backend={backend} branchId={backend.branchId} currencyCode={currencyCode} session={session} shiftNonce={shiftNonce} onShiftChanged={changeShift} />
        )}
        {activeTab === 'topups' && topUpClient !== null && (
          <CashTopUpRequests
            queue={topUps}
            client={topUpClient}
            currencyCode={currencyCode}
            onFeedback={setFeedback}
            onMoneyChanged={bumpShift}
          />
        )}
        {/* Без бэкенда лента честно остаётся в загрузке: подсунутый клиент-заглушка с пустым ответом
            утверждал бы «операций нет» там, где их просто не у кого спросить. */}
        {activeTab === 'ops' && (
          <CashOperationsLedger backend={backend} branchId={backend?.branchId ?? ''} currencyCode={currencyCode} shiftNonce={shiftNonce} />
        )}
        {activeTab === 'receipts' && backend !== null && (
          <CashReceiptsLedger backend={backend} branchId={backend.branchId} currencyCode={currencyCode} session={session} openReceipt={openReceipt} onMoneyChanged={bumpShift} />
        )}
        {activeTab === 'review' && <ReviewWorkspace currencyCode={currencyCode} backend={backend} onMoneyChanged={bumpShift} />}
      </div>
    </main>
  );
}
