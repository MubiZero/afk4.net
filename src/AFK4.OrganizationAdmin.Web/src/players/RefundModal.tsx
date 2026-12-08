import { formatMoneyInput } from '@afk4/money';
import { useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { Undo2 } from 'lucide-react';
import type { LedgerEntryDto } from '../operatorApiClients';
import { formatMinorUnits, parseMoneyInputMinorUnits } from '../operatorHelpers';
import { PanelModal } from '../PanelModal';
import { projectLedgerEntry } from './playersModel';
import { Button } from '@afk4/ui/react';

// Полный или частичный возврат операции со строки истории. tone=warning — опасное действие.
// Реальный вызов и повторная серверная валидация суммы остаются в оркестраторе.
export function RefundModal({
  entry,
  currencyCode,
  reason,
  onChangeReason,
  onClose,
  onConfirm,
  busy,
}: {
  entry: LedgerEntryDto;
  currencyCode: string;
  reason: string;
  onChangeReason: (value: string) => void;
  onClose: () => void;
  onConfirm: (minorUnits: number) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const view = projectLedgerEntry(entry, t);
  const originalMinorUnits = Math.abs(view.amountMinorUnits);
  const amount = formatMinorUnits(originalMinorUnits, view.currencyCode || currencyCode);
  const [refundAmount, setRefundAmount] = useState(() => formatMoneyInput(originalMinorUnits));
  useEffect(() => setRefundAmount(formatMoneyInput(originalMinorUnits)), [originalMinorUnits]);
  const refundMinorUnits = parseMoneyInputMinorUnits(refundAmount);
  const amountValid = refundMinorUnits !== null && refundMinorUnits > 0 && refundMinorUnits <= originalMinorUnits;

  return (
    <PanelModal
      title={t('op.players.refund.title')}
      subtitle={t('op.players.refund.subtitle')}
      onClose={onClose}
      tone="warning"
    >
      <form
        className="clients-refund-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (amountValid) onConfirm(refundMinorUnits);
        }}
      >
        <p className="clients-refund-summary">
          <span>{view.typeLabel}</span>
          <strong>{amount}</strong>
          <em>{view.timeLabel}</em>
        </p>

        <label htmlFor="refund-amount">{t('op.players.refund.amountLabel')}</label>
        <input id="refund-amount" inputMode="decimal" value={refundAmount} disabled={busy} onChange={(event) => setRefundAmount(event.currentTarget.value)} />

        <label htmlFor="refund-reason">{t('op.players.refund.reasonLabel')}</label>
        <input
          id="refund-reason"
          value={reason}
          disabled={busy}
          onChange={(event) => onChangeReason(event.currentTarget.value)}
        />

        <Button type="submit" variant="danger" disabled={busy || !amountValid}>
          <Undo2 size={15} aria-hidden="true" />
          {t('op.players.refund.confirm')}
        </Button>
      </form>
    </PanelModal>
  );
}
