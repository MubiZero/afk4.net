import { useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import QRCode from 'qrcode';
import { QrCode } from 'lucide-react';
import { Money } from '../operatorPrimitives';
import { emptyFeedback, parseMoneyInputMinorUnits } from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { useFeedbackToasts } from '../useFeedbackToasts';
import { retryKeys } from '../unsettledKeys';
import type { Feedback } from '../operatorTypes';
import type { CreateDcTopUpRequest, DcTopUpDto, Guid } from '../operatorApiClients';
import { Button, Field, Dialog, useLoadable } from '@afk4/ui/react';

// Диалог принимает только тот срез бэкенда, который реально использует (создать/отменить/
// подтвердить намерение), а не весь auth-контекст (config+session) — так тест подставляет
// голые моки без createAuthenticatedOperatorClients и без mock.module (см. память
// frontends-on-bun-test: mock.module течёт process-wide между тестовыми файлами).
export interface DcTopUpDialogBackend {
  dcTopUps: {
    create(branchId: Guid, request: CreateDcTopUpRequest): Promise<DcTopUpDto>;
    cancel(branchId: Guid, intentId: Guid): Promise<void>;
    confirm(intentId: Guid): Promise<unknown>;
  };
}

// Отложенный спиннер (§31): кнопка блокируется мгновенно на клик (busy=true в тот же тик),
// но текст-индикатор ожидания появляется только спустя короткую паузу — короткие запросы
// не успевают мигнуть спиннером.
function useBusyLabel(busy: boolean, idleLabel: string, busyLabel: string, delayMs = 250): string {
  const [showBusy, setShowBusy] = useState(false);

  useEffect(() => {
    if (!busy) {
      setShowBusy(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowBusy(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [busy, delayMs]);

  return busy && showBusy ? busyLabel : idleLabel;
}

export function DcTopUpDialog({
  backend,
  branchId,
  playerAccountId,
  onClose,
  onCredited
}: {
  backend: DcTopUpDialogBackend;
  branchId: Guid;
  playerAccountId: Guid;
  onClose: () => void;
  onCredited: () => void;
}) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [intent, setIntent] = useState<DcTopUpDto | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);

  // Без картинки остаётся ссылка для оплаты: пустая рамка вместо QR, а не сбой окна.
  const loadedQr = useLoadable(() => QRCode.toDataURL(intent!.payUrl), [intent?.payUrl], { enabled: intent !== null });
  const qr = loadedQr.status === 'ready' ? loadedQr.data : null;

  const amountMinorUnits = parseMoneyInputMinorUnits(amount);
  const busy = creating || confirming || cancelling;

  const createIntent = async () => {
    if (amountMinorUnits === null) {
      return;
    }
    setCreating(true);
    setFeedback({ label: t('op.dc.topup.feedbackLabel'), state: 'pending' });
    try {
      // Связь оборвалась посреди запроса: повторное нажатие уходит с тем же ключом, и сервер отдаёт уже
      // созданную заявку, а не заводит вторую (retryKeys хранит ключ, пока исход неизвестен).
      const topUp = { playerAccountId, amountMinorUnits, currencyCode: 'TJS' };
      const dto = await retryKeys.send('dc-top-up', [branchId, topUp], (idempotencyKey) =>
        backend.dcTopUps.create(branchId, { ...topUp, idempotencyKey })
      );
      setIntent(dto);
      setFeedback(emptyFeedback);
    } catch (error) {
      setFeedback({ label: t('op.dc.topup.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setCreating(false);
    }
  };

  const confirmReceived = async () => {
    if (!intent) return;
    setConfirming(true);
    setFeedback({ label: t('op.dc.topup.feedbackLabel'), state: 'pending' });
    try {
      await backend.dcTopUps.confirm(intent.intentId);
      onCredited();
      onClose();
    } catch (error) {
      // fulfil требует открытую смену — типичная причина отказа; показываем понятную деталь
      // и оставляем диалог открытым (намерение всё ещё pending, оператор может повторить).
      setFeedback({ label: t('op.dc.topup.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setConfirming(false);
    }
  };

  const cancelIntent = async () => {
    if (!intent) {
      onClose();
      return;
    }
    setCancelling(true);
    try {
      await backend.dcTopUps.cancel(branchId, intent.intentId);
      onClose();
    } catch (error) {
      setFeedback({ label: t('op.dc.topup.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setCancelling(false);
    }
  };

  const showQrLabel = useBusyLabel(creating, t('op.dc.topup.showQr'), '…');
  const receivedLabel = useBusyLabel(confirming, t('op.dc.topup.received'), '…');
  const cancelLabel = useBusyLabel(cancelling, t('common.cancel'), '…');

  return (
    <Dialog title={t('op.dc.topup.open')} onClose={() => void cancelIntent()} closeDisabled={busy}>
      {!intent ? (
        <form
          className="dc-topup-form"
          onSubmit={(event) => {
            event.preventDefault();
            void createIntent();
          }}
        >
          <Field label={t('op.dc.topup.amount')} htmlFor="dc-topup-amount">
            <input
              id="dc-topup-amount"
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              disabled={creating}
              onChange={(event) => setAmount(event.currentTarget.value)}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={creating || amountMinorUnits === null}>
            <QrCode size={15} aria-hidden="true" />
            {showQrLabel}
          </Button>
        </form>
      ) : (
        <div className="dc-topup-qr">
          {qr && <img src={qr} alt={t('op.dc.topup.hint')} />}
          <p className="dc-topup-amount-line"><Money minorUnits={intent.amountMinorUnits} currencyCode={intent.currencyCode} /></p>
          <p>{t('op.dc.topup.comment')}: <strong>{intent.comment}</strong></p>
          <p>{t('op.dc.topup.cardLast4')}: <strong>•••• {intent.cardLast4}</strong></p>
          <p className="dc-topup-hint">{t('op.dc.topup.hint')}</p>

          <div className="dc-topup-actions">
            <Button variant="primary" disabled={busy} onClick={() => void confirmReceived()}>
              {receivedLabel}
            </Button>
            <Button disabled={busy} onClick={() => void cancelIntent()}>
              {cancelLabel}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
