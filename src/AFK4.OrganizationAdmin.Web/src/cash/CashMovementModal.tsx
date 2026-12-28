import { formatMinorUnits, useI18n } from '@afk4/i18n';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { Button, Dialog } from '@afk4/ui/react';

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
  return (
    <Dialog
      title={isIn ? t('op.cash.movement.titleIn') : t('op.cash.movement.titleOut')}
      subtitle={t('op.cash.movement.subtitle')}
      onClose={onClose} closeDisabled={busy}
    >
      <form
        className="cash-shift-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <label htmlFor="cash-movement-amount">{t('common.amount')}</label>
        <input
          id="cash-movement-amount"
          autoFocus
          inputMode="decimal"
          value={amount}
          disabled={busy}
          onChange={(event) => onChangeAmount(event.currentTarget.value)}
        />
        {!isIn && inDrawer !== null && (
          <p className="ctx-note">{t('op.cash.movement.available', { amount: formatMinorUnits(inDrawer.minorUnits, inDrawer.currencyCode) })}</p>
        )}
        <label htmlFor="cash-movement-reason">{t('common.reason')}</label>
        <input
          id="cash-movement-reason"
          value={reason}
          disabled={busy}
          onChange={(event) => onChangeReason(event.currentTarget.value)}
        />
        {/* Кнопка называет действие — «Внести», «Изъять», — а не безликое «Подтвердить»; рядом —
            «Отмена»: окно с деньгами не должно закрываться только крестиком в углу. */}
        <Button type="submit" variant="primary" size="lg" block disabled={busy}>
          <Icon size={15} aria-hidden="true" />
          {isIn ? t('op.cash.action.cashIn') : t('op.cash.action.cashOut')}
        </Button>
        <Button variant="ghost" block disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
      </form>
    </Dialog>
  );
}
