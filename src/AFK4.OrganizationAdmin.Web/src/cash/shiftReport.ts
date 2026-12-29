import type { MessageKey } from '@afk4/i18n';
import { ShiftSignOffReasonNames } from '@afk4/contracts';
import type { ShiftDto, ShiftRevenueDto } from '../operatorApiClients';
import { escapeHtml, formatMoney, formatShortDate, formatTime } from '../operatorHelpers';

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
  openedByName?: string | null;
  closedByName?: string | null;
  signOffName?: string | null;
  signOffReason?: string | null;
  /** Расхождение подписал тот же, кто закрыл смену. */
  selfSigned?: boolean;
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
    unpaid: revenue.unpaid,
    openedByName: revenue.openedByName,
    closedByName: revenue.closedByName,
    signOffName: revenue.signOffName,
    signOffReason: revenue.signOffReason,
    selfSigned: revenue.signOffStaffUserId != null && revenue.signOffStaffUserId === revenue.closedByStaffUserId
  };
}

/** Чья смена и кто отвечает за расхождение: одни и те же строки на экране и на бумаге. */
export function shiftPeopleRows(data: ShiftReportData, t: TFunc): [label: string, value: string][] {
  const reason = data.signOffReason === ShiftSignOffReasonNames.OfflineUnsigned
    ? t('op.cash.report.offlineUnsigned')
    : data.signOffReason;
  const signer = data.signOffName && data.selfSigned ? `${data.signOffName} (${t('op.cash.report.signedSelf')})` : data.signOffName;
  return ([
    [t('op.cash.shift.cashier'), data.openedByName],
    [t('op.reports.csv.closedBy'), data.closedByName],
    [t('op.cash.report.signedBy'), signer],
    [t('op.cash.close.signOffReasonLabel'), reason]
  ] as const).filter((row): row is [string, string] => Boolean(row[1]));
}

/** Наличные оплаты смены двумя строками: бар и игра. Ожидаемое складывается из их суммы. */
export function cashSalesSplit(cash: ShiftRevenueDto['cash']): { bar: Money; game: Money } {
  const game = cash.gameSales?.minorUnits ?? 0;
  const { currencyCode, minorUnits } = cash.cashSales;
  return { bar: { currencyCode, minorUnits: minorUnits - game }, game: { currencyCode, minorUnits: game } };
}

/** С датой: смена с вечера до утра по одним часам читалась как закрытая раньше, чем открытая. */
export function shiftMoment(utc: string): string {
  return `${formatShortDate(utc)} ${formatTime(utc)}`;
}

// Моноширинный текст отчёта для печати (паттерн buildPosReceiptText).
export function buildShiftReportText(data: ShiftReportData, variant: 'x' | 'z', currencyCode: string, t: TFunc): string {
  const title = variant === 'x' ? t('op.cash.report.xTitle') : t('op.cash.report.zTitle');
  const row = (label: MessageKey, value: Money | null) => `${t(label)}: ${formatMoney(value, currencyCode)}`;
  const lines: string[] = [
    t('op.cash.report.printHeader'),
    title,
    `${t('op.cash.report.opened')}: ${shiftMoment(data.openedAtUtc)}`,
  ];
  if (data.closedAtUtc) lines.push(`${t('op.cash.report.closed')}: ${shiftMoment(data.closedAtUtc)}`);
  lines.push(...shiftPeopleRows(data, t).map(([label, value]) => `${label}: ${value}`));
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
    row('op.cash.report.cashSales', cashSalesSplit(data.cash).bar),
    row('op.cash.report.gameCash', cashSalesSplit(data.cash).game),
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
