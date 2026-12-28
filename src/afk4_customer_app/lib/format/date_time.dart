import 'package:intl/intl.dart';

import '../l10n/app_localizations.dart';

/// День и время строкой для списков, чеков и броней. Часовой пояс — устройства: игрок
/// смотрит историю там же, где играл.
///
/// Соседние дни называются словами: «12 авг.» заставляет считать, какой сегодня день, а
/// «Сегодня» и «Завтра» — самые частые случаи и в истории, и в бронях. Даты не этого года
/// показываются с годом: без него декабрь позапрошлого выглядел так же, как декабрь этого.
String formatDateTime(L l, DateTime value, String locale, {DateTime? now}) {
  final local = value.toLocal();
  final today = _dayOnly(now?.toLocal() ?? DateTime.now());
  final day = _dayOnly(local);
  final time = formatTimeOfDay(local, locale);

  final named = switch (day.difference(today).inDays) {
    0 => l.commonToday,
    -1 => l.commonYesterday,
    1 => l.customerCommonTomorrow,
    _ => null,
  };
  if (named != null) return l.customerCommonDayAtTime(named, time);

  return l.customerCommonDayAtTime(
    _monthDay(local, locale, withYear: day.year != today.year),
    time,
  );
}

/// Календарная дата без времени и без «Сегодня»: день рождения, «14 март 2001». Приходит строкой
/// `yyyy-MM-dd` — часовой пояс к ней не относится.
String formatCalendarDate(String isoDate, String locale) {
  final date = DateTime.parse(isoDate);
  return _monthDay(date, locale, withYear: true);
}

/// «12 август», «12 август 2025». Для таджикского — свои названия месяцев: `intl` таджикского не
/// знает, а русские «12 авг.» в таджикском интерфейсе — чужой язык.
String _monthDay(DateTime local, String locale, {required bool withYear}) {
  if (_isTajik(locale)) {
    final day = '${local.day} ${_tajikMonths[local.month - 1]}';
    return withYear ? '$day ${local.year}' : day;
  }
  final pattern = withYear
      ? DateFormat.yMMMd(dateLocale(locale))
      : DateFormat.MMMd(dateLocale(locale));
  return pattern.format(local);
}

bool _isTajik(String locale) =>
    locale == 'tg' || locale.startsWith('tg_') || locale.startsWith('tg-');

// В именительном падеже, как их пишут в датах: «31 октябр 2026».
const _tajikMonths = [
  'январ',
  'феврал',
  'март',
  'апрел',
  'май',
  'июн',
  'июл',
  'август',
  'сентябр',
  'октябр',
  'ноябр',
  'декабр',
];

/// Промежуток брони. День называется один раз: «Сегодня, 14:00 — 16:00» вместо строки,
/// где одно и то же «Сегодня» повторяется дважды.
String formatTimeRange(L l, DateTime start, DateTime end, String locale, {DateTime? now}) {
  final from = formatDateTime(l, start, locale, now: now);
  final sameDay = _dayOnly(start.toLocal()) == _dayOnly(end.toLocal());
  final to = sameDay ? formatTimeOfDay(end, locale) : formatDateTime(l, end, locale, now: now);
  return '$from — $to';
}

/// Время суток без даты, «14:05», в часовом поясе устройства.
String formatTimeOfDay(DateTime value, String locale) =>
    DateFormat.Hm(dateLocale(locale)).format(value.toLocal());

/// День строкой `yyyy-MM-dd`, как его пишет и ждёт сервер: часовой пояс к дате без времени не
/// относится, поэтому берутся год, месяц и день как есть.
String toIsoDate(DateTime value) =>
    '${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-'
    '${value.day.toString().padLeft(2, '0')}';

/// Прочерк на месте неизвестного значения: «–», а не длинное тире, которого в интерфейсе нет.
const String missingValue = '–';

/// Часы строкой «08:00–16:00». Неизвестный край — [missingValue]. Часы работы и расписание
/// тарифа пишутся одинаково: раньше один писал «08:00 – 16:00» с длинным прочерком, другой «08:00–16:00».
String formatHoursRange(String? from, String? to) =>
    '${from ?? missingValue}–${to ?? missingValue}';

/// Минута суток строкой «HH:mm»: 600 → «10:00». Так сервер пишет окна тарифов и часы работы.
String formatMinuteOfDay(int minuteOfDay) =>
    '${(minuteOfDay ~/ 60).toString().padLeft(2, '0')}:${(minuteOfDay % 60).toString().padLeft(2, '0')}';

/// Обратно: «HH:mm» → минута суток. null — строки нет или она не в этом формате.
int? parseMinuteOfDay(String? time) {
  if (time == null) return null;
  final parts = time.split(':');
  if (parts.length != 2) return null;
  final hours = int.tryParse(parts[0]);
  final minutes = int.tryParse(parts[1]);
  if (hours == null || minutes == null) return null;
  return hours * 60 + minutes;
}

DateTime _dayOnly(DateTime value) => DateTime(value.year, value.month, value.day);

/// `intl` не знает таджикского и на нём падает — для времени откат на русский (часы и минуты —
/// цифры), а названия месяцев подставляет [_monthDay].
String dateLocale(String locale) =>
    Intl.verifiedLocale(locale, DateFormat.localeExists, onFailure: (_) => 'ru')!;

/// Сколько длился визит, с точностью до минуты вниз. Незакрытый визит считается по текущий момент.
String formatVisitDuration(L l, DateTime start, DateTime? end, {DateTime? now}) {
  final finish = end ?? now ?? DateTime.now();
  return formatDurationMinutes(l, finish.difference(start).inMinutes);
}

/// Как округлять дробные минуты. «Осталось» округляют вверх, «прошло» вниз, счёт к оплате к
/// ближайшей: вызов называет способ явно, а не получает его по умолчанию тихо.
enum DurationRounding { floor, ceil, round }

/// Длительность словами: «45 мин», «2 ч», «1 ч 30 мин». Порт `formatDuration` из `@afk4/formatting`
/// (общие примеры в `packages/formatting/test-vectors.json`): одна строка на телефоне, на ПК игрока
/// и у стойки. Единицы берутся из каталога: «ч» и «мин» на английском интерфейсе выглядят так же
/// нелепо, как «h» и «min» на русском.
String formatDurationMinutes(
  L l,
  num minutes, {
  DurationRounding rounding = DurationRounding.floor,
}) {
  final rounded = switch (rounding) {
    DurationRounding.floor => minutes.floor(),
    DurationRounding.ceil => minutes.ceil(),
    DurationRounding.round => minutes.round(),
  };
  final total = rounded < 0 ? 0 : rounded;
  return l.commonDuration(total ~/ 60, total % 60);
}

/// «Действует с 00:00 до 08:00» у пакета с часами; null у пакета на круглые сутки. Часы клуба: пакет,
/// купленный ночным, днём не тратится, и узнать это игрок должен до покупки.
String? packageHoursLabel(L l, int? fromMinute, int? toMinute) {
  if (fromMinute == null || toMinute == null || fromMinute == toMinute) return null;
  return l.customerPackagesHours(formatMinuteOfDay(fromMinute), formatMinuteOfDay(toMinute));
}
