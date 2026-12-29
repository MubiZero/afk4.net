/** Shared `Intl` primitives so every surface constructs number/date formatters
 * the same way. These are low-level: callers pass the BCP-47 locale tag and the
 * `Intl` options that express their own presentation policy. Currency vs plain
 * number, fraction digits, date granularity — all stay the caller's choice; only
 * the `Intl.*Format` construction is centralised (and testable) here. */

/**
 * Язык, по которому пишутся числа и суммы. Таджикский пишет их как русский («1 234,5»), а WebView2
 * таджикского не знает и сводит `tg-TJ` к американскому «1,234.5» — у кассы и на экране игрока
 * такая сумма читается как «одна целая двести тридцать четыре». Поэтому числа для tg — по ru-RU.
 */
export function numberLocale(locale: string): string {
  return isTajikLocale(locale) ? 'ru-RU' : locale;
}

/** Format a number with the given locale and options (default: locale defaults). */
export function formatNumber(value: number, locale: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(numberLocale(locale), options).format(value);
}

/** Format an ISO string or `Date` with the given locale and `Intl.DateTimeFormat`
 * options. Returns the formatter output; callers handle empty/invalid inputs.
 * Tajik (`tg`, `tg-TJ`) is formatted here, not by `Intl` — see {@link formatTajikDate}. */
export function formatDateParts(value: Date | string, locale: string, options: Intl.DateTimeFormatOptions): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return isTajikLocale(locale) ? formatTajikDate(date, options) : new Intl.DateTimeFormat(locale, options).format(date);
}

/**
 * Время суток без даты: «13:05» в местном часовом поясе. Разряды двузначные, а 24 часа или AM/PM
 * решает язык: ручной `padStart` знал только 24 часа. Непонятная дата здесь бросает RangeError
 * (как у `Intl`): проверять её, пустую и «нет времени» должен вызывающий.
 */
export function formatClock(value: Date | string, locale: string): string {
  return formatDateParts(value, locale, { hour: '2-digit', minute: '2-digit' });
}

export function isTajikLocale(locale: string): boolean {
  return locale === 'tg' || locale.startsWith('tg-');
}

// Названия по-таджикски — в именительном падеже, как их пишут в датах: «31 октябр 2026».
const TAJIK_MONTHS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
// По порядку Date.getDay(): воскресенье первым.
const TAJIK_WEEKDAYS = ['якшанбе', 'душанбе', 'сешанбе', 'чоршанбе', 'панҷшанбе', 'ҷумъа', 'шанбе'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Дата по-таджикски. Браузеры таджикского не знают: `Intl` сводит `tg-TJ` к `en-US` — месяцы
 * выходят по-английски, а время — двенадцатичасовым с AM/PM. Раскладка берётся у `en-GB` (тот же
 * порядок «день месяц год» и 24 часа), названия месяцев и дней недели подставляются таджикские.
 * Всегда здесь, а не только когда `Intl` не знает таджикского, — чтобы на всех машинах одинаково.
 */
function formatTajikDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  const timeZone = options.timeZone;
  const monthIndex = Number(new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone }).format(date)) - 1;
  const weekdayIndex = EN_WEEKDAYS.indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(date));
  return new Intl.DateTimeFormat('en-GB', options)
    .formatToParts(date)
    .map((part) => {
      if (part.type === 'month' && !/^\d+$/.test(part.value)) return TAJIK_MONTHS[monthIndex] ?? part.value;
      if (part.type === 'weekday') return TAJIK_WEEKDAYS[weekdayIndex] ?? part.value;
      // «31 October 2026 at 14:00» у en-GB — по-таджикски через запятую; «31/10/2026» — через точку.
      if (part.type === 'literal') return part.value.replace(' at ', ', ').replace('/', '.');
      return part.value;
    })
    .join('');
}

/**
 * Телефон Таджикистана: код страны 992 и девять локальных цифр.
 *
 * Живёт здесь, а не в каждом приложении, потому что жило в двух: у админки клуба и у мастера
 * установки лежали побайтно одинаковые копии, различавшиеся только языком комментариев. Поле
 * телефона на входе, на сбросе пароля и в мастере — одно и то же поле, и вести себя оно обязано
 * одинаково; две копии расходятся на первой же правке маски.
 *
 * Это не Intl-примитив, а правило продукта: клубы пока только таджикские, и код страны
 * фиксирован. Когда появится второй код, отсюда и начнётся его добавление — в одном месте.
 */
const PHONE_COUNTRY_CODE = '992';

/** Префикс перед полем ввода и перед номером для чтения: «+992». */
export const PHONE_PREFIX = `+${PHONE_COUNTRY_CODE}`;

export function localPhoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  return (digits.startsWith(PHONE_COUNTRY_CODE) ? digits.slice(PHONE_COUNTRY_CODE.length) : digits).slice(0, 9);
}

/** Номер набран целиком: девять локальных цифр. Больше человек ввести не сможет, меньше — не дозвонишься. */
export function isCompleteLocalPhone(value: string): boolean {
  return localPhoneDigits(value).length === 9;
}

/** Что-то набрано, но не целиком: тут и пора подсказать, а пустое поле ругать рано. */
export function isIncompleteLocalPhone(value: string): boolean {
  return value.trim().length > 0 && !isCompleteLocalPhone(value);
}

/** Маска локальной части «93 738 00 70» (2-3-2-2). Префикс +992 живёт вне поля ввода. */
export function formatLocal(value: string): string {
  const local = localPhoneDigits(value);
  const groups = [local.slice(0, 2), local.slice(2, 5), local.slice(5, 7), local.slice(7, 9)].filter(Boolean);
  return groups.join(' ');
}

/** Полные цифры на сервер: фиксированный код 992 и девять локальных. */
export function fullPhoneDigits(value: string): string {
  return `${PHONE_COUNTRY_CODE}${localPhoneDigits(value)}`;
}

/**
 * Номер другой страны: набран с «+» не нашим кодом или это голые одиннадцать и больше цифр. Он идёт
 * как есть, без префикса и обрезки. То же правило, что в приложении игрока (phone_field.dart).
 */
export function isForeignPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith(PHONE_COUNTRY_CODE)) return false;
  return value.trimStart().startsWith('+') || digits.length > 10;
}

/** Что показать в поле, принимающем номера других стран: наш по маске, чужой цифрами подряд. */
export function formatPhoneInput(value: string): string {
  if (!isForeignPhone(value)) return formatLocal(value);
  const digits = value.replace(/\D/g, '').slice(0, 15);
  return value.trimStart().startsWith('+') ? `+${digits}` : digits;
}

/** Номер для сервера из такого поля. null — набран не целиком или без «+» непонятно, чей он. */
export function phoneNumberFrom(value: string): string | null {
  if (!isForeignPhone(value)) return isCompleteLocalPhone(value) ? e164Phone(value) : null;
  const digits = value.replace(/\D/g, '');
  return value.trimStart().startsWith('+') && digits.length >= 11 && digits.length <= 15 ? `+${digits}` : null;
}

/** Номер в формате E.164 для отправки на сервер: «+992930000010». */
export function e164Phone(value: string): string {
  return `+${fullPhoneDigits(value)}`;
}

/** Локальный номер для чтения с префиксом: «+992 93 738 00 70». Для номера, который уже в нашей стране. */
export function formatLocalWithPrefix(value: string): string {
  return `${PHONE_PREFIX} ${formatLocal(value)}`;
}

/**
 * Телефон для чтения: «+992 93 738 00 70». Сервер хранит цифры подряд («+992930000010»), и так
 * их и показывали — двенадцать цифр без пробелов не прочесть и не продиктовать. Номер другой
 * страны или неполный показывается как пришёл: группировать его по нашей маске — исказить.
 */
export function displayPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith(PHONE_COUNTRY_CODE) ? formatLocalWithPrefix(digits) : value;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** Похоже на почту: «имя@домен.зона». Настоящий адрес проверяет письмо, здесь только ловим опечатку. */
export function isEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/** Минута суток как «09:30»: так время видит человек, а сервер хранит число от 0. Границы суток проверяет вызывающий. */
export function formatMinuteOfDay(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/**
 * Шестизначный код — «418 207»: так его читают вслух и переписывают с экрана без ошибок. Код
 * первого входа, код посадки за ПК — одинаково во всех приложениях.
 */
export function groupCode(code: string): string {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export type DurationRounding = 'floor' | 'ceil' | 'round';

/** Перевод одной строки «часы и минуты»: ключ `common.duration` каталога, значения — целые. */
export type DurationTranslate = (key: 'common.duration', values: { hours: number; minutes: number }) => string;

/**
 * Длительность словами: «45 мин», «2 ч», «1 ч 30 мин». Один вид на телефоне, на ПК игрока и у стойки.
 *
 * Минуты могут прийти дробными (секунды / 60), поэтому округление выбирает вызывающий и называет его
 * явно: «осталось» округляют вверх (`ceil`: не обещать игроку меньше, чем есть), «прошло» вниз
 * (`floor`: не приписывать лишнего), счёт к оплате к ближайшей минуте (`round`). Целые минуты
 * проходят без изменений при любом способе.
 */
export function formatDuration(minutes: number, t: DurationTranslate, rounding: DurationRounding = 'floor'): string {
  const total = Number.isFinite(minutes) ? Math.max(0, Math[rounding](minutes)) : 0;
  return t('common.duration', { hours: Math.floor(total / 60), minutes: total % 60 });
}

/**
 * Обратный отсчёт и «прошло»: «05:09», а с часа — «1:05:09». Часы без ведущего нуля, минуты и секунды
 * всегда двумя цифрами. Секунды дробные и отрицательные сводятся к целому не меньше нуля.
 */
export function formatCountdown(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Значение для `<input type="datetime-local">`: «2026-06-01T13:05» в местном времени читающего,
 * без часового пояса, с точностью до минут — ровно так поле его принимает и отдаёт. Пусто и
 * непонятная дата дают '' (пустое поле), а не «NaN-NaN»: так поле не ломается на пустой дате.
 *
 * Жило в пяти копиях (Панель: новости, события, тарифы, бронь; Control), и на мусоре они
 * расходились: пустая строка, «NaN-NaN» и «сейчас».
 */
export function toDateTimeLocalValue(value: Date | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Обратное к `toDateTimeLocalValue`: значение поля (местное время) → ISO в UTC, или `null`, если поле пустое или дата непонятна. */
export function fromDateTimeLocalValue(value: string): string | null {
  if (value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Значение для `<input type="date">`: «2026-06-01» по местному календарю читающего. Для даты по UTC
 * (дни, в которые сервер складывает показы) — `utcDay`.
 */
export function toDateInputValue(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** День по UTC: «2026-06-01». */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Начало местного дня «2026-06-01» мгновением: сутки клуба начинаются в его полночь, а не в UTC —
 * по UTC ночь с 00:00 до 05:00 по Душанбе уезжала во вчера.
 */
export function localDayStart(day: string): string {
  return new Date(`${day}T00:00:00.000`).toISOString();
}

/** Конец местного дня «2026-06-01»: последняя миллисекунда. */
export function localDayEnd(day: string): string {
  return new Date(`${day}T23:59:59.999`).toISOString();
}

/** Начало календарного дня «2026-06-01» по UTC, как его принимает сервер. */
export function utcDayStart(day: string): string {
  return `${day}T00:00:00.000Z`;
}

/**
 * Конец дня «2026-06-01» по UTC: последняя миллисекунда. Граница периода включительная, и конец на
 * `23:59:59.000Z` терял последнюю секунду суток: продажа в 23:59:59.4 выпадала из отчёта.
 */
export function utcDayEnd(day: string): string {
  return `${day}T23:59:59.999Z`;
}
