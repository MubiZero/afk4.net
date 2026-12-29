import { useI18n } from '@afk4/i18n';
import { Button, Field, Dialog } from '@afk4/ui/react';
import { useFormErrors } from '../useFormErrors';
import { parseMoneyInputMinorUnits } from '../operatorHelpers';

// Диалог оплаты долга. Презентационный: реальный вызов — в оркестраторе (writeOffDebt).
// Это приём денег от игрока, а не списание: главная кнопка, не красная. Красным рисуется только
// необратимое, а оплату долга, как и любое движение по журналу, можно вернуть.
export function PayDebtModal({
  debtMinorUnits,
  amount,
  reason,
  onChangeAmount,
  onChangeReason,
  onClose,
  onSubmit,
  busy,
}: {
  debtMinorUnits: number;
  amount: string;
  reason: string;
  onChangeAmount: (value: string) => void;
  onChangeReason: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const form = useFormErrors<'amount'>();

  return (
    <Dialog title={t('op.players.actions.payDebtBtn')} onClose={onClose}>
      <form
        className="clients-paydebt-form"
        {...form.formProps}
        onSubmit={(event) => {
          event.preventDefault();
          const minorUnits = parseMoneyInputMinorUnits(amount);
          if (!form.check({ amount: (minorUnits === null || minorUnits > debtMinorUnits) && t('op.players.error.debtAmount') })) return;
          onSubmit();
        }}
      >
        <Field label={t('op.players.actions.debtAmountLabel')} htmlFor="paydebt-amount">
          <input
            {...form.fieldProps('amount')}
            id="paydebt-amount"
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            disabled={busy}
            onChange={(event) => onChangeAmount(event.currentTarget.value)}
          />
          {form.note('amount')}
        </Field>
        <Field label={t('op.players.actions.debtReasonLabel')} htmlFor="paydebt-reason">
          <input
            id="paydebt-reason"
            placeholder={t('op.players.actions.writeOffDebtDefault')}
            value={reason}
            disabled={busy}
            onChange={(event) => onChangeReason(event.currentTarget.value)}
          />
        </Field>
        <Button type="submit" variant="primary" block disabled={busy}>{t('op.players.actions.payDebtBtn')}</Button>
      </form>
    </Dialog>
  );
}
