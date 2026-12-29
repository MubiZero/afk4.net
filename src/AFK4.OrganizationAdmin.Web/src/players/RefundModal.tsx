import { formatMoneyInput } from '@afk4/money';
import { useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { useFormErrors } from '../useFormErrors';
import { Undo2 } from 'lucide-react';
import type { LedgerEntryDto } from '../operatorApiClients';
import { formatMinorUnits, parseMoneyInputMinorUnits } from '../operatorHelpers';
import { projectLedgerEntry } from './playersModel';
import { Button, Dialog } from '@afk4/ui/react';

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
  const form = useFormErrors<'reason'>();
  const originalMinorUnits = view.refundableMinorUnits;
  // Пакет возвращают только целиком: сумму тут не правят (сервер откажет на любую другую).
  const isPackage = entry.entryType === 'package_purchase';
  const amount = formatMinorUnits(originalMinorUnits, view.currencyCode || currencyCode);
  const [refundAmount, setRefundAmount] = useState(() => formatMoneyInput(originalMinorUnits));
  useEffect(() => setRefundAmount(formatMoneyInput(originalMinorUnits)), [originalMinorUnits]);
  const refundMinorUnits = parseMoneyInputMinorUnits(refundAmount);
  const amountValid = refundMinorUnits !== null && refundMinorUnits > 0 && refundMinorUnits <= originalMinorUnits;

  return (
    <Dialog
      title={t('op.players.refund.title')}
      subtitle={isPackage ? undefined : t('op.players.refund.subtitle')}
      onClose={onClose}
      tone="warning"
    >
      <form
        className="clients-refund-form"
        {...form.formProps}
        onSubmit={(event) => {
          event.preventDefault();
          if (!form.check({ reason: !reason.trim() && t('op.pos.error.enterRefundReason') })) return;
          if (amountValid) onConfirm(refundMinorUnits);
        }}
      >
        <p className="clients-refund-summary">
          <span>{view.typeLabel}</span>
          <strong>{amount}</strong>
          <em>{view.timeLabel}</em>
        </p>

        <label htmlFor="refund-amount">{t('op.players.refund.amountLabel')}</label>
        <input id="refund-amount" inputMode="decimal" value={refundAmount} disabled={busy} readOnly={isPackage} onChange={(event) => setRefundAmount(event.currentTarget.value)} />
        {isPackage && <p className="clients-confirm-impact">{t('op.players.refund.packageNote')}</p>}

        <label htmlFor="refund-reason">{t('op.players.refund.reasonLabel')}</label>
        <input
          {...form.fieldProps('reason')}
          id="refund-reason"
          value={reason}
          disabled={busy}
          onChange={(event) => onChangeReason(event.currentTarget.value)}
        />
        {form.note('reason')}

        <Button type="submit" variant="danger" disabled={busy || !amountValid}>
          <Undo2 size={15} aria-hidden="true" />
          {t('op.players.refund.confirm')}
        </Button>
      </form>
    </Dialog>
  );
}
