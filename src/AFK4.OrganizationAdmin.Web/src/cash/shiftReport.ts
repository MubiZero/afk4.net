import type { MessageKey } from '@afk4/i18n';
import type { ShiftDto, ShiftRevenueDto } from '../operatorApiClients';
import { escapeHtml, formatMoney, formatTime } from '../operatorHelpers';

type Money = { currencyCode: string; minorUnits: number };
type TFunc = (key: MessageKey) => string;

// Данные печатной/экранной формы отчёта по смене (X = промежуточный снимок, Z = итог закрытия).
export interface ShiftReportData {
  openedAtUtc: string;
  closedAtUtc: string | null;
  earned: { time: Money; goods: Money; noShow: Money; tournaments: Money; total: Money };
  inflow: { cash: Money; nonCash: Money; walletTopUps: Money };
  cash: ShiftRevenueDto['cash'];
  // Отпущено без оплаты: в выручку и кассу не входит, но владелец обязан это видеть.
  unpaid?: Money | null;
}

// X = снимок текущей выручки/сверки как есть. Z = тот же снимок, но counted/difference/closedAt
// берём из ответа close (выручки в ответе close нет — она остаётся из снимка revenue).
export function buildShiftReportData(revenue: ShiftRevenueDto, closeResult?: ShiftDto | null): ShiftReportData {
  const counted = closeResult ? closeResult.countedCash : revenue.cash.counted;
  const difference = closeResult ? closeResult.difference : revenue.cash.difference;
  const closedAtUtc = closeResult ? closeResult.closedAtUtc : revenue.closedAtUtc;
  return {
    openedAtUtc: revenue.openedAtUtc,
    closedAtUtc,
    earned: revenue.earned,
    inflow: revenue.inflow,
    // Ожидаемое — то, с чем сервер сравнил пересчёт: иначе Z противоречит сам себе.
    cash: { ...revenue.cash, expected: closeResult?.expectedCash ?? revenue.cash.expected, counted, difference },
    unpaid: revenue.unpaid
  };
}

// Моноширинный текст отчёта для печати (паттерн buildPosReceiptText).
export function buildShiftReportText(data: ShiftReportData, variant: 'x' | 'z', currencyCode: string, t: TFunc): string {
  const title = variant === 'x' ? t('op.cash.report.xTitle') : t('op.cash.report.zTitle');
  const row = (label: MessageKey, value: Money | null) => `${t(label)}: ${formatMoney(value, currencyCode)}`;
  const lines: string[] = [
    t('op.cash.report.printHeader'),
    title,
    `${t('op.cash.report.opened')}: ${formatTime(data.openedAtUtc)}`,
  ];
  if (data.closedAtUtc) lines.push(`${t('op.cash.report.closed')}: ${formatTime(data.closedAtUtc)}`);
  lines.push(
    '',
    t('op.cash.report.revenueSection'),
    row('op.shifts.earned', data.earned.total),
    row('common.time', data.earned.time),
    row('op.shifts.goods', data.earned.goods),
    row('op.shifts.noShow', data.earned.noShow),
    row('op.shifts.tournaments', data.earned.tournaments),
    row('op.shifts.cash', data.inflow.cash),
    row('op.shifts.nonCash', data.inflow.nonCash),
    row('op.shifts.walletTopUps', data.inflow.walletTopUps),
    ...(data.unpaid && data.unpaid.minorUnits > 0 ? [row('op.cash.report.unpaid', data.unpaid)] : []),
    '',
    t('op.cash.report.reconcileSection'),
    row('op.cash.shift.starting', data.cash.starting),
    row('op.cash.report.cashSales', data.cash.cashSales),
    row('op.cash.report.topUps', data.cash.topUps),
    row('op.cash.report.debts', data.cash.debtPayments),
    row('op.cash.report.cashIn', data.cash.cashIn),
    row('op.cash.report.cashOut', data.cash.cashOut),
    row('op.cash.shift.expected', data.cash.expected),
    `${t('op.cash.shift.counted')}: ${data.cash.counted === null ? t('op.cash.shift.notClosed') : formatMoney(data.cash.counted, currencyCode)}`,
    `${t('common.difference')}: ${data.cash.difference === null ? t('op.cash.shift.notClosed') : formatMoney(data.cash.difference, currencyCode)}`
  );
  return lines.join('\n');
}

// Печать через новое окно (паттерн printSelectedReceipt). false, если окно не открылось (тесты/блокировщик).
export function printShiftReport(title: string, text: string): boolean {
  const printWindow = window.open('', '_blank', 'width=360,height=640');
  if (printWindow === null) return false;
  printWindow.document.write(`<title>${escapeHtml(title)}</title><pre style="font: 13px/1.45 monospace; white-space: pre-wrap;">${escapeHtml(text)}</pre>`);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
  return true;
}
