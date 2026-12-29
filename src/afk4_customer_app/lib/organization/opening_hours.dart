/// Расписание клуба, каким его читает витрина.
///
/// «Открыт ли он сейчас» — вопрос, который игрок задаёт до выхода из дома, и ответ на него
/// стоит дороже самого расписания: семь строк «10:00–23:00» на карточке никто не читает.
library;

import '../api/contracts.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';

/// Что показать про клуб прямо сейчас.
enum OpeningStatusKind { openUntil, openAllDay, opensAt, closedToday, unknown }

class OpeningStatus {
  const OpeningStatus(this.kind, [this.time]);

  final OpeningStatusKind kind;

  /// «HH:mm» — до какого часа открыто или с какого откроется. null для остальных состояний.
  final String? time;
}

/// Открыт ли клуб в момент [now] и до какого часа.
///
/// Считается по местному времени телефона: клуб и игрок в одном городе, а разбирать часовые
/// пояса ради этого — обещать точность, которой в расписании всё равно нет.
OpeningStatus openingStatusAt(List<BranchWorkingHoursDayDto> schedule, DateTime now) {
  if (schedule.isEmpty) return const OpeningStatus(OpeningStatusKind.unknown);

  final today = _dayFor(schedule, now.weekday);
  final yesterday = _dayFor(schedule, now.weekday == 1 ? 7 : now.weekday - 1);
  final minutesNow = now.hour * 60 + now.minute;

  // Вчерашняя ночная смена может ещё идти: в три часа ночи клуб открыт по вчерашней строке
  // расписания, а не по сегодняшней.
  if (yesterday != null && !yesterday.isClosed) {
    final open = parseMinuteOfDay(yesterday.openTime);
    final close = parseMinuteOfDay(yesterday.closeTime);
    if (open != null && close != null && close < open && minutesNow < close) {
      return OpeningStatus(OpeningStatusKind.openUntil, yesterday.closeTime);
    }
  }

  if (today == null) return const OpeningStatus(OpeningStatusKind.unknown);
  if (today.isClosed) return const OpeningStatus(OpeningStatusKind.closedToday);

  final open = parseMinuteOfDay(today.openTime);
  final close = parseMinuteOfDay(today.closeTime);
  if (open == null || close == null) return const OpeningStatus(OpeningStatusKind.unknown);

  // Круглые сутки: «00:00–23:59» и подобное. Называем это своими словами — «до 23:59»
  // звучит как скорое закрытие.
  if (open == 0 && close >= 23 * 60 + 59) {
    return const OpeningStatus(OpeningStatusKind.openAllDay);
  }

  final worksPastMidnight = close < open;
  final isOpen = worksPastMidnight ? minutesNow >= open : minutesNow >= open && minutesNow < close;

  if (isOpen) return OpeningStatus(OpeningStatusKind.openUntil, today.closeTime);
  if (minutesNow < open) return OpeningStatus(OpeningStatusKind.opensAt, today.openTime);

  // Сегодня уже закрылись — ближайшее открытие завтра, и его час честнее, чем «закрыто».
  final tomorrow = _dayFor(schedule, now.weekday == 7 ? 1 : now.weekday + 1);
  return tomorrow == null || tomorrow.isClosed
      ? const OpeningStatus(OpeningStatusKind.closedToday)
      : OpeningStatus(OpeningStatusKind.opensAt, tomorrow.openTime);
}

BranchWorkingHoursDayDto? _dayFor(List<BranchWorkingHoursDayDto> schedule, int weekday) {
  for (final day in schedule) {
    if (day.dayOfWeek == weekday) return day;
  }
  return null;
}

/// Что сказать про часы зала прямо сейчас: одна фраза и открыт ли он.
///
/// Живёт рядом с расчётом расписания, потому что и витрина, и подробности клуба задают часам
/// один и тот же вопрос — и обязаны отвечать на него одинаковыми словами.
///
/// null — расписания нет или оно записано не по формату. Придумать за клуб часы работы значит
/// отправить игрока к закрытой двери, поэтому в этом случае лучше промолчать.
({String text, bool open})? openingNowLabel(
  L l,
  List<BranchWorkingHoursDayDto> schedule,
  DateTime now,
) {
  if (schedule.isEmpty) return null;

  final status = openingStatusAt(schedule, now);
  return switch (status.kind) {
    OpeningStatusKind.openUntil => (
      text: l.customerClubPickerOpenUntil(status.time ?? ''),
      open: true,
    ),
    OpeningStatusKind.openAllDay => (text: l.customerClubPickerOpenAllDay, open: true),
    OpeningStatusKind.opensAt => (
      text: l.customerClubPickerOpensAt(status.time ?? ''),
      open: false,
    ),
    OpeningStatusKind.closedToday => (text: l.customerClubPickerClosedToday, open: false),
    OpeningStatusKind.unknown => null,
  };
}

/// Лежит ли отрезок по часам клуба целиком в часах работы. Порт `BranchWorkingHours.Covers`
/// сервера: ночная смена кончается наутро, «00:00–23:59» — это до полуночи, соседние окна
/// склеиваются. Незаполненные часы ничего не запрещают.
bool coversHours(List<BranchWorkingHoursDayDto> schedule, DateTime start, DateTime end) {
  if (schedule.isEmpty) return true;

  DateTime? from;
  DateTime? to;
  for (
    var date = DateTime(start.year, start.month, start.day - 1);
    !date.isAfter(end);
    date = DateTime(date.year, date.month, date.day + 1)
  ) {
    final day = _dayFor(schedule, date.weekday);
    if (day == null || day.isClosed) continue;
    final open = parseMinuteOfDay(day.openTime);
    var close = parseMinuteOfDay(day.closeTime);
    if (open == null || close == null) continue;

    if (close == 23 * 60 + 59) {
      close = 24 * 60;
    } else if (close <= open) {
      close += 24 * 60;
    }
    final opens = DateTime(date.year, date.month, date.day, 0, open);
    final closes = DateTime(date.year, date.month, date.day, 0, close);
    if (to != null && !opens.isAfter(to)) {
      if (closes.isAfter(to)) to = closes;
    } else {
      from = opens;
      to = closes;
    }
    if (!start.isBefore(from!) && !end.isAfter(to)) return true;
  }
  return false;
}

/// Ближайший целый час не раньше [from], с которого [minutes] минут клуб открыт. Расписания нет или
/// такого часа в ближайшую неделю не нашлось — возвращается [from].
DateTime firstOpenHour(List<BranchWorkingHoursDayDto> schedule, DateTime from, {int minutes = 60}) {
  for (var hours = 0; hours < 24 * 7; hours++) {
    final candidate = from.add(Duration(hours: hours));
    if (coversHours(schedule, candidate, candidate.add(Duration(minutes: minutes)))) {
      return candidate;
    }
  }
  return from;
}

/// Часы работы в день [day]: «10:00–22:00». null — клуб в этот день закрыт или расписания нет.
String? hoursOn(List<BranchWorkingHoursDayDto> schedule, DateTime day) {
  final row = _dayFor(schedule, day.weekday);
  if (row == null || row.isClosed) return null;
  return formatHoursRange(row.openTime, row.closeTime);
}
