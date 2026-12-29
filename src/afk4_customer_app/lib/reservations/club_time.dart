/// Время по часам клуба. Бронь называют и читают по нему: сервер проверяет часы работы по поясу
/// филиала, а пояс телефона бывает выставлен как угодно. [offsetMinutes] — смещение филиала от
/// UTC; null (ещё не узнали) — считаем по часам телефона.
library;

/// Момент → то, что показывают часы на стене клуба (обычный `DateTime` с этими числами).
DateTime clubWall(DateTime instant, int? offsetMinutes) {
  if (offsetMinutes == null) return instant.toLocal();
  final at = instant.toUtc().add(Duration(minutes: offsetMinutes));
  return DateTime(at.year, at.month, at.day, at.hour, at.minute, at.second);
}

/// Обратно: время, названное по часам клуба, → момент.
DateTime fromClubWall(DateTime wall, int? offsetMinutes) => offsetMinutes == null
    ? wall
    : DateTime.utc(
        wall.year,
        wall.month,
        wall.day,
        wall.hour,
        wall.minute,
        wall.second,
      ).subtract(Duration(minutes: offsetMinutes));

/// Ближайший целый час после [now] — с него и предлагают начинать.
DateTime nextWholeHour(DateTime now) =>
    DateTime(now.year, now.month, now.day, now.hour).add(const Duration(hours: 1));
