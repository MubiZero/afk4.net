import { useI18n } from '@afk4/i18n';
import { Printer } from 'lucide-react';
import { formatTime } from '../operatorHelpers';
import { Money } from '../operatorPrimitives';
import { cashSalesSplit, shiftPeopleRows, type ShiftReportData } from './shiftReport';
import { Button, Dialog } from '@afk4/ui/react';

// Презентационная форма отчёта по смене: X (промежуточный, смена открыта) или Z (итог закрытия).
// Read-only; печать — снаружи через onPrint (cash/shiftReport.printShiftReport).
export function ShiftReportModal({
  variant,
  data,
  currencyCode,
  onClose,
  onPrint
}: {
  variant: 'x' | 'z';
  data: ShiftReportData;
  currencyCode: string;
  onClose: () => void;
  onPrint: () => void;
}) {
  const { t } = useI18n();
  const title = variant === 'x' ? t('op.cash.report.xTitle') : t('op.cash.report.zTitle');
  const subtitle = variant === 'x' ? t('op.cash.report.xSubtitle') : t('op.cash.report.zSubtitle');
  const money = (value: { currencyCode: string; minorUnits: number } | null) =>
    value === null ? t('op.cash.shift.notClosed') : <Money minorUnits={value.minorUnits} currencyCode={currencyCode} />;

  return (
    <Dialog title={title} subtitle={subtitle} onClose={onClose}>
      <div className="cash-report">
        <p className="cash-report-time">
          {t('op.cash.report.opened')}: {formatTime(data.openedAtUtc)}
          {data.closedAtUtc ? ` · ${t('op.cash.report.closed')}: ${formatTime(data.closedAtUtc)}` : ''}
        </p>
        <div className="cash-report-section">
          {shiftPeopleRows(data, t).map(([label, value]) => (
            <div key={label} className="cash-shift-row"><span>{label}</span><strong>{value}</strong></div>
          ))}
        </div>

        <section className="cash-report-section">
          <h3>{t('op.cash.report.revenueSection')}</h3>
          <div className="cash-shift-row"><span>{t('op.shifts.earned')}</span><strong>{money(data.earned.total)}</strong></div>
          <div className="cash-shift-row"><span>{t('common.time')}</span><strong>{money(data.earned.time)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.shifts.goods')}</span><strong>{money(data.earned.goods)}</strong></div>
          {/* Удержанная за неявку предоплата входит в итог выручки, поэтому в документе, который
              сверяют, строка стоит всегда — даже нулевая. Иначе итог не раскладывается. */}
          <div className="cash-shift-row"><span>{t('op.shifts.noShow')}</span><strong>{money(data.earned.noShow)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.shifts.tournaments')}</span><strong>{money(data.earned.tournaments)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.shifts.cash')}</span><strong>{money(data.inflow.cash)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.shifts.nonCash')}</span><strong>{money(data.inflow.nonCash)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.shifts.walletTopUps')}</span><strong>{money(data.inflow.walletTopUps)}</strong></div>
          {data.unpaid && data.unpaid.minorUnits > 0 && (
            <div className="cash-shift-row attention"><span>{t('op.cash.report.unpaid')}</span><strong>{money(data.unpaid)}</strong></div>
          )}
        </section>

        <section className="cash-report-section">
          <h3>{t('op.cash.report.reconcileSection')}</h3>
          <div className="cash-shift-row"><span>{t('op.cash.shift.starting')}</span><strong>{money(data.cash.starting)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.cashSales')}</span><strong>{money(cashSalesSplit(data.cash).bar)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.gameCash')}</span><strong>{money(cashSalesSplit(data.cash).game)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.topUps')}</span><strong>{money(data.cash.topUps)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.debts')}</span><strong>{money(data.cash.debtPayments)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.cashIn')}</span><strong>{money(data.cash.cashIn)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.report.cashOut')}</span><strong>{money(data.cash.cashOut)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.shift.expected')}</span><strong>{money(data.cash.expected)}</strong></div>
          <div className="cash-shift-row"><span>{t('op.cash.shift.counted')}</span><strong>{money(data.cash.counted)}</strong></div>
          <div className={`cash-shift-row${data.cash.difference !== null && data.cash.difference.minorUnits !== 0 ? ' attention' : ''}`}>
            <span>{t('common.difference')}</span><strong>{money(data.cash.difference)}</strong>
          </div>
        </section>

        <div className="critical-confirmation-actions">
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" onClick={onPrint}>
            <Printer size={15} aria-hidden="true" />
            {t('op.cash.report.print')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
