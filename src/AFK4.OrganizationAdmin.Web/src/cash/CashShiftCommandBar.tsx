import { parseMoneyInput } from '@afk4/money';
import { useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { Lock, ArrowDownToLine, ArrowUpFromLine, Unlock, FileText } from 'lucide-react';
import { Button, useBlockedReason } from '@afk4/ui/react';
import { useClubSuspended } from '../billing/clubStatus';
import {
  createAuthenticatedOperatorClients,
  parseMoneyInputMinorUnits,
} from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { retryKeys } from '../unsettledKeys';
import { hasPermission, permissionNames } from '../operatorPermissions';
import type { OperatorBackendContext, Feedback } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';
import type { OpenShiftRequest, RecordCashMovementRequest, CloseShiftRequest, ShiftDto } from '../api/clients/shifts';
import type { ShiftCloseContextDto, ShiftRevenueDto } from '../operatorApiClients';
import type { ShiftTipsDto } from '../api/clients/tips';
import { isSignOffRequired } from './shiftSignOff';
import { ShiftReportModal } from './ShiftReportModal';
import { buildShiftReportData, buildShiftReportText, printShiftReport, type ShiftReportData } from './shiftReport';
import { OpenShiftModal } from './OpenShiftModal';
import { CashMovementModal } from './CashMovementModal';
import { useFeedbackToasts } from '../useFeedbackToasts';
import { CloseShiftModal } from './CloseShiftModal';
import { usePrefillStartingCash, type LastClosedShiftReader } from './useLastClosingCash';

export interface CashShiftActionsClient {
  openShift(branchId: string, request: OpenShiftRequest): Promise<unknown>;
  recordCashMovement(shiftId: string, request: RecordCashMovementRequest): Promise<unknown>;
  closeShift(shiftId: string, request: CloseShiftRequest): Promise<ShiftDto>;
}

/** Свежие деньги смены: для X-отчёта, окна закрытия и Z-отчёта. */
export interface ShiftMoneyReader {
  current(branchId: string): Promise<ShiftRevenueDto | null>;
  forShift(shiftId: string): Promise<ShiftRevenueDto>;
}

/** Откуда экран узнаёт допуск филиала и кто вправе подписать расхождение. */
export interface CloseShiftContextClient {
  getCloseContext(shiftId: string): Promise<ShiftCloseContextDto>;
  /** Чаевые смены — чтобы перед закрытием сказать, что они не выданы. Нет — окно молчит. */
  getShiftTips?(shiftId: string): Promise<ShiftTipsDto>;
}

type ActiveModal = 'open' | 'cash_in' | 'cash_out' | 'close' | null;

// Командная панель смены в шапке-якоре: кнопки по статусу+правам, модалки и оркестрация
// shifts.* (idempotency, feedback). После успеха зовёт onShiftChanged → раздел перечитывает смену.
export function CashShiftCommandBar({
  backend,
  session,
  shiftId,
  isOpen,
  openedByStaffUserId = null,
  expectedCash,
  currencyCode,
  revenue = null,
  onShiftChanged,
  actions: injectedActions,
  closeContext: injectedCloseContext,
  money: injectedMoney,
  lastClosedShift
}: {
  backend: OperatorBackendContext | null;
  session: OperatorAuthSession | null;
  shiftId: string | null;
  isOpen: boolean;
  /// Кто открыл текущую смену. Нужен для узкого права «закрыть свою»: без него кнопка либо
  /// пряталась бы у кассира вовсе, либо обещала бы то, на что сервер ответит отказом.
  openedByStaffUserId?: string | null;
  expectedCash: { currencyCode: string; minorUnits: number } | null;
  currencyCode: string;
  revenue?: ShiftRevenueDto | null;
  onShiftChanged: () => void;
  actions?: CashShiftActionsClient;
  closeContext?: CloseShiftContextClient;
  money?: ShiftMoneyReader;
  lastClosedShift?: LastClosedShiftReader;
}) {
  const { t } = useI18n();
  // Реальный клиент строим лениво (только при вызове run), потому что PlatformApiClient
  // бросает Invalid URL при инициализации, если конфиг невалиден (фейк-backend в тестах).
  const getActions = (): CashShiftActionsClient | null => {
    if (injectedActions) return injectedActions;
    if (!backend) return null;
    return createAuthenticatedOperatorClients(backend.config, backend.session).shifts;
  };

  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [report, setReport] = useState<{ variant: 'x' | 'z'; data: ShiftReportData } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ label: '', state: 'idle' });
  useFeedbackToasts(feedback);
  const [startingCash, setStartingCash] = useState('0');
  // Пусто, а не «Утренняя смена»: подстановка врала в любое время суток, а комментарий необязателен.
  const [openingNote, setOpeningNote] = useState('');
  // Пустое поле, а не предзаполненные 10.00: в спешке легко подтвердить чужую сумму, просто
  // не заметив, что в поле уже что-то стоит.
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [signOffStaffUserId, setSignOffStaffUserId] = useState('');
  const [signOffReason, setSignOffReason] = useState('');
  const [signOffPin, setSignOffPin] = useState('');
  // Допуск и состав смены нужны только в момент закрытия — грузим при открытии модалки, а не
  // при каждом показе панели.
  const [closeContext, setCloseContext] = useState<ShiftCloseContextDto | null>(null);
  // Ожидаемое в окне закрытия — только свежее: шапка могла прочитать смену до последней продажи,
  // и тогда «расхождение 0» на экране записывалось недостачей. undefined — ещё читаем.
  const [closeExpected, setCloseExpected] = useState<{ currencyCode: string; minorUnits: number } | null | undefined>(undefined);
  // Сервер отказал «нужна подпись старшего»: показываем поле подписи, даже если допуск филиала
  // не подгрузился и посчитать необходимость подписи заранее было нечем.
  const [signOffDemanded, setSignOffDemanded] = useState(false);
  // Невыданные чаевые закрываемой смены: закрыть можно, но человек должен знать, что долг остаётся.
  const [unpaidTips, setUnpaidTips] = useState<{ minorUnits: number; name: string } | null>(null);

  // Клиенты строим лениво: PlatformApiClient бросает на невалидном конфиге (фейк-backend в тестах).
  const getClients = () => {
    if (!backend) return null;
    try {
      return createAuthenticatedOperatorClients(backend.config, backend.session);
    } catch {
      return null;
    }
  };

  const getMoney = (): ShiftMoneyReader | null => injectedMoney ?? getClients()?.shiftRevenue ?? null;

  const getCloseContext = (): CloseShiftContextClient | null => {
    if (injectedCloseContext) return injectedCloseContext;
    const clients = getClients();
    // В наборах соседних экранов клиент подменяется заглушкой без `shifts` — не падаем на ней.
    if (!clients?.shifts?.getCloseContext) return null;
    const tips = clients.tips;
    return {
      getCloseContext: (id) => clients.shifts.getCloseContext(id),
      getShiftTips: tips ? (id) => tips.forShift(id) : undefined
    };
  };

  const loadCloseContext = async () => {
    const context = getCloseContext();
    if (context === null || shiftId === null) return;
    // Молча: без допуска подпись просто не спрашивается заранее, и решает сервер.
    await Promise.all([
      context.getCloseContext(shiftId).then(setCloseContext).catch(() => setCloseContext(null)),
      context.getShiftTips
        ? context.getShiftTips(shiftId)
          .then((tips) => {
            const unpaid = (tips?.total?.minorUnits ?? 0) - (tips?.paidOut?.minorUnits ?? 0);
            setUnpaidTips(unpaid > 0 ? { minorUnits: unpaid, name: tips.recipientName } : null);
          })
          .catch(() => setUnpaidTips(null))
        : Promise.resolve()
    ]);
  };

  const loadExpected = async () => {
    const reader = getMoney();
    if (reader === null || !backend?.branchId) {
      setCloseExpected(expectedCash);
      return;
    }
    try {
      setCloseExpected((await reader.current(backend.branchId))?.cash.expected ?? null);
    } catch {
      setCloseExpected(null);
    }
    // Шапка под окном показывает ту же сумму.
    onShiftChanged();
  };

  // Подписать некому, кроме себя, — выбирать нечего.
  const signers = closeContext?.signers ?? [];
  const selfSigner = closeContext?.selfSigner ?? null;
  const signer = signOffStaffUserId || (signers.length === 0 ? selfSigner?.staffUserId ?? '' : '');

  const openMovement = (movementType: 'cash_in' | 'cash_out') => {
    // Причина прошлого движения к этому не относится: внесение и изъятие объясняются разным.
    setMovementReason('');
    setActiveModal(movementType);
  };

  const openCloseModal = () => {
    setActiveModal('close');
    // ПИН прошлой попытки не ждёт следующего открытия окна.
    setSignOffPin('');
    setSignOffDemanded(false);
    setUnpaidTips(null);
    setCloseExpected(undefined);
    void loadExpected();
    void loadCloseContext();
  };

  const openXReport = async () => {
    const title = t('op.cash.report.xTitle');
    const reader = getMoney();
    try {
      const fresh = reader && backend?.branchId ? await reader.current(backend.branchId) : revenue;
      if (fresh) setReport({ variant: 'x', data: buildShiftReportData(fresh) });
      onShiftChanged();
    } catch (error) {
      setFeedback({ label: title, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const canOpen = !isOpen && hasPermission(session, permissionNames.openShift);
  // Своя смена — свой ящик: внести, изъять, снять X и закрыть может тот, кто её открыл.
  const isOwnShift = isOpen
    && session !== null
    && openedByStaffUserId !== null
    && openedByStaffUserId === session.staffUserId
    && hasPermission(session, permissionNames.closeOwnShift);
  const canCash = isOpen && (hasPermission(session, permissionNames.manageShiftCash) || isOwnShift);
  // Широкое право закрывает любую смену; кассир — только свою, ту, которую сам открыл. Сверку
  // кассы это не отменяет, а расхождение сверх допуска по-прежнему потребует второго человека:
  // «закрыть поверх недостачи» в одиночку нельзя.
  const canCloseAny = isOpen && hasPermission(session, permissionNames.closeShift);
  const canClose = canCloseAny || isOwnShift;
  // Приостановленному клубу сервер не принимает ни внесений, ни изъятий: кнопки погашены с причиной.
  const clubSuspended = useClubSuspended();
  const cashBlocked = useBlockedReason(clubSuspended && canCash ? t('op.shell.club.blocked') : null);
  usePrefillStartingCash(backend, canOpen, setStartingCash, lastClosedShift);
  const canXReport = isOpen && (hasPermission(session, permissionNames.viewReports) || isOwnShift);

  const run = async (label: string, done: string, fn: (actions: CashShiftActionsClient) => Promise<void>) => {
    const actions = getActions();
    if (actions === null || backend === null) return;
    setBusy(true);
    setFeedback({ label, state: 'pending' });
    try {
      await fn(actions);
      setActiveModal(null);
      setFeedback({ label, state: 'confirmed', result: done });
      onShiftChanged();
    } catch (error) {
      // Сервер сказал «нужна подпись старшего» — значит поле подписи обязано появиться, даже
      // если допуск филиала не подгрузился и посчитать это заранее было нечем. Без этого
      // кассир с реальной недостачей закрыть смену не может вообще.
      if (isSignOffRequired(error)) {
        setSignOffDemanded(true);
        void loadCloseContext();
      }
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitOpen = () =>
    run(t('op.cash.action.open'), t('op.cash.done.opened'), async (actions) => {
      const minor = parseMoneyInput(startingCash);
      if (minor === null) throw new Error(t('op.cash.open.startingCashLabel'));
      const branchId = backend!.branchId;
      const opening = {
        organizationId: backend!.session.organizationId,
        startingCash: { currencyCode, minorUnits: minor },
        openingNote: openingNote.trim()
      };
      await retryKeys.send('shift-open', [branchId, opening], (idempotencyKey) =>
        actions.openShift(branchId, { ...opening, idempotencyKey }));
    });

  const submitMovement = (movementType: 'cash_in' | 'cash_out') => () =>
    run(movementType === 'cash_in' ? t('op.cash.movement.titleIn') : t('op.cash.movement.titleOut'), t(movementType === 'cash_in' ? 'op.cash.done.cashIn' : 'op.cash.done.cashOut'), async (actions) => {
      const minor = parseMoneyInputMinorUnits(movementAmount);
      const reason = movementReason.trim();
      if (minor === null || !reason || shiftId === null) throw new Error(t('common.amount'));
      const movement = {
        organizationId: backend!.session.organizationId,
        movementType,
        amount: { currencyCode, minorUnits: minor },
        reason
      };
      await retryKeys.send('shift-cash-movement', [shiftId, movement], (idempotencyKey) =>
        actions.recordCashMovement(shiftId, { ...movement, idempotencyKey }));
      setMovementAmount('');
      setMovementReason('');
    });

  // counted=0 валиден (реально пустая касса), поэтому parseMoneyInput
  const submitClose = () =>
    run(t('op.cash.action.close'), t('op.cash.done.closed'), async (actions) => {
      setSignOffDemanded(false);
      const minor = parseMoneyInput(countedCash);
      if (minor === null || shiftId === null) throw new Error(t('op.cash.close.countedLabel'));
      const closing = {
        organizationId: backend!.session.organizationId,
        countedCash: { currencyCode, minorUnits: minor },
        closingNote: closingNote.trim(),
        // Пусто — обычное закрытие в пределах допуска; сервер тогда подписи и не спросит.
        managerSignOffStaffUserId: signer || null,
        signOffReason: signOffReason.trim() || null,
        signOffPin: signer ? signOffPin || null : null
      };
      // Ответ потерялся — повтор с тем же ключом вернёт исходное закрытие и его Z-сводку,
      // а не отказ «смена уже закрыта».
      const closed = await retryKeys.send('shift-close', [shiftId, closing], (idempotencyKey) =>
        actions.closeShift(shiftId, { ...closing, idempotencyKey }));
      // Z — итог закрытой смены с сервера целиком. Не прочитался — снимок шапки с цифрами закрытия.
      let total: ShiftRevenueDto | null = null;
      try {
        total = await getMoney()?.forShift(shiftId) ?? null;
      } catch {
        total = null;
      }
      // Пересчёт и подпись этой смены не должны всплыть в окне следующей.
      setCountedCash('');
      setSignOffStaffUserId('');
      setSignOffReason('');
      setSignOffPin('');
      setClosingNote('');
      const snapshot = total ?? revenue;
      if (snapshot) setReport({ variant: 'z', data: buildShiftReportData(snapshot, closed) });
    });

  const printReport = () => {
    if (report === null) return;
    const title = report.variant === 'x' ? t('op.cash.report.xTitle') : t('op.cash.report.zTitle');
    // Окно печати могло не открыться (блокировщик всплывающих окон). Молчать тут нельзя:
    // кассир жмёт «Печать» при сдаче кассы и не понимает, повторить или звать техподдержку.
    if (!printShiftReport(title, buildShiftReportText(report.data, report.variant, currencyCode, t))) {
      setFeedback({ label: title, state: 'failed', detail: t('op.cash.report.printBlocked') });
    }
  };

  return (
    <div className="cash-head-commands">
      {/* Чужая смена: без этой строки кнопки просто пропадали, и новичок не знал, кого звать. */}
      {isOpen && !canClose && revenue?.openedByName && (
        <p className="cash-head-note">{t(canCash ? 'op.cash.shift.someoneElsesClose' : 'op.cash.shift.someoneElses', { name: revenue.openedByName })}</p>
      )}
      {canOpen && (
        // Смены нет — касса ничего не продаёт, и открыть её — единственный следующий шаг.
        <Button variant="primary" size="sm" onClick={() => setActiveModal('open')}>
          <Unlock size={14} aria-hidden="true" />{t('op.cash.action.open')}
        </Button>
      )}
      {canCash && (
        <>
          <Button variant="ghost" size="sm" disabled={clubSuspended} aria-describedby={cashBlocked.describedBy} onClick={() => openMovement('cash_in')}>
            <ArrowDownToLine size={14} aria-hidden="true" />{t('op.cash.action.cashIn')}
          </Button>
          <Button variant="ghost" size="sm" disabled={clubSuspended} aria-describedby={cashBlocked.describedBy} onClick={() => openMovement('cash_out')}>
            <ArrowUpFromLine size={14} aria-hidden="true" />{t('op.cash.action.cashOut')}
          </Button>
        </>
      )}
      {canClose && (
        <Button variant="danger" size="sm" onClick={openCloseModal}>
          <Lock size={14} aria-hidden="true" />{t('op.cash.action.close')}
        </Button>
      )}
      {canXReport && revenue && (
        <Button variant="ghost" size="sm" onClick={() => void openXReport()}>
          <FileText size={14} aria-hidden="true" />{t('op.cash.action.xReport')}
        </Button>
      )}
      {cashBlocked.hint}
      {activeModal === 'open' && (
        <OpenShiftModal
          startingCash={startingCash}
          note={openingNote}
          onChangeStartingCash={setStartingCash}
          onChangeNote={setOpeningNote}
          onClose={() => setActiveModal(null)}
          onSubmit={submitOpen}
          busy={busy}
        />
      )}
      {(activeModal === 'cash_in' || activeModal === 'cash_out') && (
        <CashMovementModal
          movementType={activeModal}
          amount={movementAmount}
          reason={movementReason}
          onChangeAmount={setMovementAmount}
          onChangeReason={setMovementReason}
          onClose={() => setActiveModal(null)}
          onSubmit={submitMovement(activeModal)}
          busy={busy}
          inDrawer={expectedCash}
        />
      )}
      {activeModal === 'close' && (
        <CloseShiftModal
          toleranceMinorUnits={closeContext?.toleranceMinorUnits ?? null}
          signOffDemanded={signOffDemanded}
          signOffCandidates={signers}
          selfSigner={selfSigner}
          signOffStaffUserId={signer}
          signOffReason={signOffReason}
          signOffPin={signOffPin}
          onChangeSignOffPin={setSignOffPin}
          onChangeSignOffStaffUserId={setSignOffStaffUserId}
          onChangeSignOffReason={setSignOffReason}
          expectedCash={closeExpected ?? null}
          unpaidTips={unpaidTips}
          counted={countedCash}
          note={closingNote}
          currencyCode={currencyCode}
          onChangeCounted={setCountedCash}
          onChangeNote={setClosingNote}
          onClose={() => setActiveModal(null)}
          onSubmit={submitClose}
          busy={busy}
        />
      )}
      {report && (
        <ShiftReportModal
          variant={report.variant}
          data={report.data}
          currencyCode={currencyCode}
          onClose={() => setReport(null)}
          onPrint={printReport}
        />
      )}
    </div>
  );
}
