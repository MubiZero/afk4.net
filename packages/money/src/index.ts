import { formatNumber } from '@afk4/formatting';

/** Backend stores money as integer minor units (e.g. kopecks). These helpers
 * convert to/from the major units shown in and entered through the UI. */
export function minorToMajor(minorUnits: number): number {
  return minorUnits / 100;
}

/**
 * Сумма за оплачиваемые минуты из цены за час: целые дирамы, половина округляется вверх.
 * Единственное место на клиенте; на сервере то же считает TariffBilling.AmountForMinutes.
 */
export function priceForMinutes(pricePerHourMinorUnits: number, billableMinutes: number): number {
  return Math.floor((billableMinutes * pricePerHourMinorUnits + 30) / 60);
}

export function majorToMinor(major: number): number {
  // Round on a value nudged by a tiny epsilon so that values like 1.005 — which
  // are stored as 1.00499999… in IEEE-754 — round up as a human expects.
  return Math.round((major + Number.EPSILON) * 100);
}

/** Short, human-facing currency signs shown in the UI instead of raw ISO codes
 * (which read as technical jargon). Falls back to the ISO code for currencies
 * not listed here. */
const currencySymbols: Readonly<Record<string, string>> = {
  TJS: 'с.',
  USD: '$',
  EUR: '€',
  RUB: '₽'
};

export function currencySymbol(currencyCode: string): string {
  return currencySymbols[currencyCode.toUpperCase()] ?? currencyCode;
}

/**
 * Сумма из минорных единиц — как её читает человек: «12 с.», «12,50 с.», «1 200 с.». Целые суммы
 * без дробной части, остальные — до двух знаков; знак валюты — короткий, а не ISO-код.
 *
 * Жила в Панели своей функцией, а оболочка игрока считала деньги руками в каждом экране. Одна
 * сумма на телефоне, на ПК и в кассе обязана выглядеть одинаково.
 */
export function formatMoney(minorUnits: number, currencyCode: string, locale = 'ru-RU'): string {
  const majorUnits = minorToMajor(minorUnits);
  const formatted = formatNumber(majorUnits, locale, {
    maximumFractionDigits: Number.isInteger(majorUnits) ? 0 : 2,
    minimumFractionDigits: 0
  });
  // Настоящий минус, а не дефис, который отдаёт Intl: «−50 с.» рядом с «+50 с.» одной ширины, и
  // сумма не выглядит переносом строки.
  return `${formatted.replace('-', '\u2212')} ${currencySymbol(currencyCode)}`;
}

/**
 * Сумма из поля ввода → целые дирамы, или `null`, если это не сумма. Одно правило для всех экранов:
 * пробелы (в том числе неразрывные и тонкие) разделяют тысячи, десятичный разделитель запятая или
 * точка, после него не больше двух цифр, остальное только цифры. Знак минус не принимается: его
 * экраны задают сами (возврат, расход), а не поле, иначе опечатка стирает настоящий долг.
 *
 * Дирамы собираются из строк, а не `parseFloat(x) * 100`: «1,005» и «0,29» не плывут в двоичной дроби.
 */
export function parseMoneyInput(text: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.replace(/\s/g, ''));
  if (match === null) return null;
  const minorUnits = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(minorUnits) ? minorUnits : null;
}

/**
 * Дирамы → значение для поля ввода: «12», «12,5», «12,05», «1250». Запятая, как в «12,5 с.» рядом с
 * полем (точка в поле и запятая в тексте читались как две разные суммы), без разделителя тысяч и
 * хвостовых нулей. Обратное для `parseMoneyInput`.
 */
export function formatMoneyInput(minorUnits: number): string {
  const sign = minorUnits < 0 ? '-' : '';
  const absolute = Math.abs(Math.round(minorUnits));
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0').replace(/0+$/, '');
  return `${sign}${whole}${fraction === '' ? '' : `,${fraction}`}`;
}
