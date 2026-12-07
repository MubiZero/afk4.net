import { formatMoney } from '@afk4/money';
import { activeLocaleTag } from './core';

/** Сумма из минорных единиц так, как её пишет язык интерфейса: «12,5 с.» по-русски, «12.5 с.»
 * по-английски. Само правило записи живёт в @afk4/money; здесь к нему добавлен язык. */
export function formatMinorUnits(minorUnits: number, currencyCode: string): string {
  return formatMoney(minorUnits, currencyCode, activeLocaleTag());
}
