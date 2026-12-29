import { formatMinorUnits, useI18n, type MessageKey } from '@afk4/i18n';
import { parseMoneyInput } from '@afk4/money';
import { useFormErrors } from '../useFormErrors';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { Button, Dialog, Field } from '@afk4/ui/react';
import { QuickReasonField } from './QuickReasonField';

// Частые причины движения: без них инкассация и взятые деньги уходили в журнал как «размен».
const QUICK_REASONS: Record<'cash_in' | 'cash_out', readonly MessageKey[]> = {
  cash_in: ['op.cash.movement.reason.change', 'op.cash.movement.reason.returned'],
  cash_out: ['op.cash.movement.reason.collection', 'op.cash.movement.reason.purchase', 'op.cash.movement.reason.change']
};

// Презентационная модалка кассового движения. Направление (внесение/изъятие) задаётся снаружи
// кнопкой и неизменно внутри модалки. Реальный вызов shifts.recordCashMovement — в оркестраторе.
export function CashMovementModal({
  movementType,
  amount,
  reason,
  onChangeAmount,
  onChangeReason,
  onClose,
  onSubmit,
  busy,
  inDrawer = null
}: {
  movementType: 'cash_in' | 'cash_out';
  amount: string;
  reason: string;
  onChangeAmount: (value: string) => void;
  onChangeReason: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
  /// Сколько наличных ждут в кассе: больше этого сервер изъять не даст.
  inDrawer?: { currencyCode: string; minorUnits: number } | null;
}) {
  const { t } = useI18n();
  const isIn = movementType === 'cash_in';
  const Icon = isIn ? ArrowDownToLine : ArrowUpFromLine;
  const form = useFormErrors<'amount' | 'reason'>();
  return (
    <Dialog
      title={isIn ? t('op.cash.movement.titleIn') : t('op.cash.movement.titleOut')}
      subtitle={t('op.cash.movement.subtitle')}
      onClose={onClose} closeDisabled={busy}
    >
      <form
        className="cash-shift-form"
        {...form.formProps}
        onSubmit={(event) => {
          event.preventDefault();
          if (!form.check({
            amount: !((parseMoneyInput(amount) ?? 0) > 0) && t('op.cash.amountRequired'),
            reason: !reason.trim() && t('op.cash.movement.reasonRequired')
          })) return;
          onSubmit();
        }}
      >
        <Field label={t('common.amount')} htmlFor="cash-movement-amount">
          <input
            {...form.fieldProps('amount')}
            id="cash-movement-amount"
            autoFocus
            inputMode="decimal"
            value={amount}
            disabled={busy}
            onChange={(event) => onChangeAmount(event.currentTarget.value)}
          />
          {form.note('amount')}
          {!isIn && inDrawer !== null && (
            <span className="ui-field-hint">{t('op.cash.movement.available', { amount: formatMinorUnits(inDrawer.minorUnits, inDrawer.currencyCode) })}</span>
          )}
        </Field>
        <QuickReasonField
          id="cash-movement-reason"
          label={t('common.reason')}
          quick={QUICK_REASONS[movementType]}
          value={reason}
          disabled={busy}
          onChange={(next) => { form.reset(); onChangeReason(next); }}
          inputProps={form.fieldProps('reason')}
          note={form.note('reason')}
        />
        <div className="critical-confirmation-actions">
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            <Icon size={15} aria-hidden="true" />
            {isIn ? t('op.cash.action.cashIn') : t('op.cash.action.cashOut')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
