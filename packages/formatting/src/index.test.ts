import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'bun:test';
import { formatPhoneInput, isForeignPhone, phoneNumberFrom, isCompleteLocalPhone, isEmail, isIncompleteLocalPhone, displayPhone, formatMinuteOfDay, e164Phone, formatLocalWithPrefix, PHONE_PREFIX, type DurationRounding, formatClock, formatCountdown, formatDateParts, formatDuration, formatLocal, formatNumber, fromDateTimeLocalValue, fullPhoneDigits, groupCode, isTajikLocale, localPhoneDigits, numberLocale, toDateInputValue, toDateTimeLocalValue, utcDay, utcDayEnd, utcDayStart } from './index';

it('formats numbers with locale grouping and options', () => {
  // ru-RU groups thousands with a non-breaking space (U+00A0); normalise any
  // whitespace to a regular space so the assertion does not hinge on the glyph.
  expect(formatNumber(1234.5, 'ru-RU', { maximumFractionDigits: 0 }).replace(/\s/g, ' ')).toBe('1 235');
  expect(formatNumber(1234.5, 'en-US', { maximumFractionDigits: 1 })).toBe('1,234.5');
});

it('formats date parts from an ISO string', () => {
  const time = formatDateParts('2026-06-01T13:05:00.000Z', 'ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  expect(time).toBe('13:05');
});

it('accepts a Date instance', () => {
  const out = formatDateParts(new Date('2026-06-01T00:00:00.000Z'), 'ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  expect(out).toBe('01.06.2026');
});

it('formats a clock time as two-digit hours and minutes', () => {
  expect(formatClock(new Date(2026, 5, 1, 3, 5), 'ru-RU')).toBe('03:05');
  expect(formatClock(new Date(2026, 5, 1, 0, 7).toISOString(), 'ru-RU')).toBe('00:07');
  expect(formatClock(new Date(2026, 5, 1, 13, 5), 'tg-TJ')).toBe('13:05');
});

// Маска телефона переехала сюда из двух приложений сразу: у админки клуба и у мастера установки
// лежали побайтно одинаковые копии. Проверки тоже были в двух местах — теперь одни.
describe('телефон Таджикистана', () => {
  it('оставляет девять локальных цифр и срезает код страны', () => {
    expect(localPhoneDigits('+992 93 738 00 70')).toBe('937380070');
    expect(localPhoneDigits('937380070')).toBe('937380070');
    expect(localPhoneDigits('9373800709999')).toBe('937380070');
    expect(localPhoneDigits('')).toBe('');
  });

  it('раскладывает маску 2-3-2-2 и не рисует пустые группы', () => {
    expect(formatLocal('937380070')).toBe('93 738 00 70');
    expect(formatLocal('93')).toBe('93');
    expect(formatLocal('')).toBe('');
  });

  it('для чтения номер делится на группы, а чужой или неполный остаётся как есть', () => {
    expect(displayPhone('+992930000010')).toBe('+992 93 000 00 10');
    expect(displayPhone('992937380070')).toBe('+992 93 738 00 70');
    expect(displayPhone('+7 916 000-00-00')).toBe('+7 916 000-00-00');
    expect(displayPhone('93738')).toBe('93738');
  });

  it('на сервер уходит код страны и девять цифр', () => {
    expect(fullPhoneDigits('93 738 00 70')).toBe('992937380070');
    expect(fullPhoneDigits('+992937380070')).toBe('992937380070');
    expect(e164Phone('93 738 00 70')).toBe('+992937380070');
  });

  it('локальный номер для чтения идёт с префиксом страны', () => {
    expect(PHONE_PREFIX).toBe('+992');
    expect(formatLocalWithPrefix('937380070')).toBe('+992 93 738 00 70');
  });
});

// Браузеры не знают таджикского (tg-TJ → en-US): месяцы шли по-английски, время — с AM/PM.
describe('минута суток', () => {
  it('пишется как ЧЧ:ММ с ведущими нулями', () => {
    expect(formatMinuteOfDay(0)).toBe('00:00');
    expect(formatMinuteOfDay(570)).toBe('09:30');
    expect(formatMinuteOfDay(23 * 60 + 59)).toBe('23:59');
  });
});

describe('таджикские даты', () => {
  const at = new Date('2026-10-31T09:05:00.000Z');

  it('пишет месяц и день недели по-таджикски', () => {
    expect(formatDateParts(at, 'tg-TJ', { day: 'numeric', month: 'long', timeZone: 'UTC' })).toBe('31 октябр');
    expect(formatDateParts(at, 'tg', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })).toBe('31 октябр 2026');
    expect(formatDateParts(at, 'tg-TJ', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })).toBe('шанбе 31 октябр');
  });

  it('время — двадцать четыре часа, без AM/PM', () => {
    expect(formatDateParts('2026-10-31T21:40:00.000Z', 'tg-TJ', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })).toBe('21:40');
    expect(formatDateParts(at, 'tg-TJ', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })).toBe('31 октябр 2026, 09:05');
  });

  it('месяц и день недели берутся в поясе, в котором показывается дата', () => {
    // 31 октября 22:00 UTC — в Душанбе уже 1 ноября, воскресенье.
    expect(formatDateParts('2026-10-31T22:00:00.000Z', 'tg-TJ', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Dushanbe' }))
      .toBe('якшанбе 1 ноябр');
  });

  it('цифровые даты остаются цифрами, а русский и английский — за Intl', () => {
    expect(formatDateParts(at, 'tg-TJ', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })).toBe('31.10.2026');
    expect(formatDateParts(at, 'ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })).toBe('31 октября');
    expect(isTajikLocale('tg')).toBe(true);
    expect(isTajikLocale('ru-RU')).toBe(false);
  });
});

it('делит шестизначный код тройками, остальное не трогает', () => {
  expect(groupCode('418207')).toBe('418 207');
  expect(groupCode('41820')).toBe('41820');
  expect(groupCode('AB12CD')).toBe('AB12CD');
});

// WebView2 таджикского не знает и пишет `tg-TJ` по-американски: «1,200.5 с.» у кассы и на экране
// игрока читалось как «одна целая две десятых». Таджикский пишет числа как русский.
it('числа и суммы для таджикского — как по-русски, для английского — по-английски', () => {
  expect(numberLocale('tg-TJ')).toBe('ru-RU');
  expect(numberLocale('tg')).toBe('ru-RU');
  expect(numberLocale('en-US')).toBe('en-US');
  expect(formatNumber(1234.5, 'tg-TJ')).toBe(formatNumber(1234.5, 'ru-RU'));
  expect(formatNumber(1234.5, 'en-US')).toBe('1,234.5');
});

// Общие примеры с Flutter-портом (lib/dashboard/live_session.dart): читает и `flutter test`.
const vectors = JSON.parse(readFileSync(new URL('../test-vectors.json', import.meta.url), 'utf8')) as {
  countdown: Array<{ seconds: number; expected: string }>;
  tajikDate: Array<{ date: string; tg: string }>;
};

// Названия месяцев по-таджикски живут в двух портах (здесь и в Flutter, lib/format/date_time.dart):
// общие примеры не дают им разойтись.
describe('дата по-таджикски', () => {
  it('день, месяц словом и год: как во Flutter-порте', () => {
    for (const { date, tg } of vectors.tajikDate) {
      const out = formatDateParts(`${date}T12:00:00Z`, 'tg-TJ', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      expect([date, out]).toEqual([date, tg]);
    }
  });
});

describe('обратный отсчёт', () => {
  it('«05:09», с часа «1:05:09», не меньше нуля', () => {
    for (const { seconds, expected } of vectors.countdown) expect([seconds, formatCountdown(seconds)]).toEqual([seconds, expected]);
  });

  it('не число считает нулём', () => {
    expect(formatCountdown(Number.NaN)).toBe('00:00');
  });
});

describe('длительность', () => {
  // Строки живут в каталоге (packages/i18n/src/duration.test.ts проверяет их вместе с общими примерами);
  // здесь только то, как минуты делятся на часы и минуты и как округляются дробные.
  const split = (minutes: number, rounding?: DurationRounding) =>
    formatDuration(minutes, (_key, { hours, minutes: rest }) => `${hours}:${rest}`, rounding);

  it('делит на часы и минуты', () => {
    expect(split(0)).toBe('0:0');
    expect(split(90)).toBe('1:30');
    expect(split(1500)).toBe('25:0');
  });

  it('округление называет вызывающий: вверх для «осталось», вниз для «прошло»', () => {
    expect(split(59.2, 'ceil')).toBe('1:0');
    expect(split(59.8, 'floor')).toBe('0:59');
    expect(split(59.5, 'round')).toBe('1:0');
    expect(split(59.4, 'round')).toBe('0:59');
  });

  it('отрицательное и не число — ноль', () => {
    expect(split(-3)).toBe('0:0');
    expect(split(Number.NaN)).toBe('0:0');
  });
});

// Часовой пояс машины не важен: поле datetime-local говорит на местном времени, и Date строим из местных частей.
describe('значение поля datetime-local', () => {
  it('пишет местное время до минут, с нулями слева', () => {
    expect(toDateTimeLocalValue(new Date(2026, 0, 5, 3, 7, 59))).toBe('2026-01-05T03:07');
  });

  it('читает ISO-строку так же, как Date', () => {
    const iso = new Date(2026, 5, 1, 13, 5).toISOString();
    expect(toDateTimeLocalValue(iso)).toBe('2026-06-01T13:05');
  });

  it('пустое и непонятное превращает в пустое поле', () => {
    expect(toDateTimeLocalValue('')).toBe('');
    expect(toDateTimeLocalValue(null)).toBe('');
    expect(toDateTimeLocalValue(undefined)).toBe('');
    expect(toDateTimeLocalValue('не дата')).toBe('');
    expect(toDateTimeLocalValue(new Date(Number.NaN))).toBe('');
  });

  it('значение поля превращает в ISO того же момента, а пустое и непонятное в null', () => {
    expect(fromDateTimeLocalValue('2026-06-01T13:05')).toBe(new Date(2026, 5, 1, 13, 5).toISOString());
    expect(fromDateTimeLocalValue('')).toBeNull();
    expect(fromDateTimeLocalValue('не дата')).toBeNull();
  });

  it('туда и обратно возвращает то же значение', () => {
    const value = '2026-12-31T23:59';
    expect(toDateTimeLocalValue(fromDateTimeLocalValue(value))).toBe(value);
  });
});

describe('готовность телефона и почты', () => {
  it('телефон готов на девяти цифрах, с кодом страны или без', () => {
    expect(isCompleteLocalPhone('93 738 00 70')).toBe(true);
    expect(isCompleteLocalPhone('+992 93 738 00 70')).toBe(true);
    expect(isCompleteLocalPhone('93 738 00')).toBe(false);
    expect(isCompleteLocalPhone('')).toBe(false);
  });

  it('подсказывать про неполный номер рано, пока поле пусто', () => {
    expect(isIncompleteLocalPhone('')).toBe(false);
    expect(isIncompleteLocalPhone('  ')).toBe(false);
    expect(isIncompleteLocalPhone('93 7')).toBe(true);
    expect(isIncompleteLocalPhone('93 738 00 70')).toBe(false);
  });

  it('почта: имя, собака, домен с зоной; пробелы по краям не мешают', () => {
    expect(isEmail('a@b.tj')).toBe(true);
    expect(isEmail(' a@b.tj ')).toBe(true);
    expect(isEmail('a@b')).toBe(false);
    expect(isEmail('a b@c.tj')).toBe(false);
  });
});

describe('границы дня', () => {
  it('день для поля даты берётся по местному календарю, с нулями', () => {
    expect(toDateInputValue(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('день по UTC не зависит от часового пояса машины', () => {
    expect(utcDay(new Date('2026-06-01T23:59:59.999Z'))).toBe('2026-06-01');
    expect(utcDay(new Date('2026-06-02T00:00:00.000Z'))).toBe('2026-06-02');
  });

  it('период суток включает последнюю миллисекунду', () => {
    expect(utcDayStart('2026-06-01')).toBe('2026-06-01T00:00:00.000Z');
    expect(utcDayEnd('2026-06-01')).toBe('2026-06-01T23:59:59.999Z');
    // Продажа в 23:59:59.400 принадлежит этому дню: конец на :59.000Z её терял.
    const sale = Date.parse('2026-06-01T23:59:59.400Z');
    expect(sale).toBeGreaterThan(Date.parse('2026-06-01T23:59:59.000Z'));
    expect(sale).toBeLessThanOrEqual(Date.parse(utcDayEnd('2026-06-01')));
  });
});

describe('номер другой страны', () => {
  it('«+7…» не режется в чужой таджикский', () => {
    expect(isForeignPhone('+79161234567')).toBe(true);
    expect(formatPhoneInput('+7 (916) 123-45-67')).toBe('+79161234567');
    expect(phoneNumberFrom('+79161234567')).toBe('+79161234567');
  });

  it('наш номер остаётся нашим, в том числе с кодом', () => {
    expect(isForeignPhone('+992 93 738 00 70')).toBe(false);
    expect(formatPhoneInput('+992937380070')).toBe('93 738 00 70');
    expect(phoneNumberFrom('93 738 00 70')).toBe('+992937380070');
  });

  it('неполный и неоднозначный не отправляется', () => {
    expect(phoneNumberFrom('93 738')).toBeNull();
    expect(phoneNumberFrom('+7916')).toBeNull();
    expect(phoneNumberFrom('89161234567')).toBeNull();
    expect(formatPhoneInput('89161234567')).toBe('89161234567');
  });
});
