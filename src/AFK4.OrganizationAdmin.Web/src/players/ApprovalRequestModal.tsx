import { useI18n } from '@afk4/i18n';
import { SendHorizonal } from 'lucide-react';
import { Button, Dialog } from '@afk4/ui/react';

/**
 * Развилка на отказе по порогу: операция не проведена, но её можно отправить старшему.
 *
 * Половина механизма антифрода была мертва — очередь одобрений умела принять и отклонить
 * заявку, а подать её было неоткуда. Сервер при превышении порога отвечал «подайте через
 * /money-actions», то есть советовал экран, которого не существовало: сотрудник упирался в
 * отказ и шёл искать старшего ногами.
 *
 * Диалог появляется ровно на 409 с `requiresApproval` и ни на каком другом отказе: превышение
 * жёсткого лимита (422) отправлять некуда, и предлагать это было бы враньём.
 */
export function ApprovalRequestModal({
  amountLabel,
  selfApproval,
  onClose,
  onConfirm,
  busy,
}: {
  /// Сумма в том виде, в каком её уже видит оператор на экране.
  amountLabel: string;
  /// Владелец клуба одобряет свою заявку сам, остальным нужен второй человек.
  selfApproval: boolean;
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();

  return (
    <Dialog
      title={t('op.players.approval.title')}
      subtitle={t('op.players.approval.subtitle')}
      onClose={onClose}
      tone="warning"
    >
      <div className="clients-confirm">
        <p className="clients-confirm-amount">{amountLabel}</p>
        <p className="clients-confirm-impact">{t('op.players.approval.impact')}</p>
        <p className="clients-confirm-impact">{t(selfApproval ? 'op.players.approval.selfOwner' : 'op.players.approval.needsOther')}</p>
        <Button variant="primary" disabled={busy} onClick={onConfirm}>
          <SendHorizonal size={15} aria-hidden="true" />
          {t('op.players.approval.confirm')}
        </Button>
      </div>
    </Dialog>
  );
}
