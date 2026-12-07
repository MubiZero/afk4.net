/// Часы живой сессии. Отдельно от виджета, потому что это чистая арифметика, и ошибку в ней
/// дешевле поймать тестом, чем разглядыванием бегущих цифр.
library;

int elapsedSeconds(DateTime startedAtUtc, {required DateTime now}) {
  final seconds = now.difference(startedAtUtc).inSeconds;
  return seconds < 0 ? 0 : seconds;
}

/// Остаток по оплаченной сессии. Сервер отдаёт его на момент ответа, поэтому между опросами
/// остаток уменьшается сам — иначе цифра стояла бы на месте по полминуты и оживала рывком.
int projectRemainingSeconds(int remainingAtFetch, DateTime fetchedAt, {required DateTime now}) {
  final projected = remainingAtFetch - now.difference(fetchedAt).inSeconds;
  return projected < 0 ? 0 : projected;
}

/// С какого момента оплаченная сессия считается заканчивающейся. Пять минут — столько нужно,
/// чтобы дойти до стойки или оставить заявку на пополнение, не потеряв игру на полуслове.
const int endingSoonSeconds = 5 * 60;

/// Как выглядит остаток времени. Спокойные цифры до последней секунды — это то, как игрока
/// молча выбрасывает из-за компьютера.
enum RemainingUrgency { calm, endingSoon, ended }

RemainingUrgency remainingUrgency(int remainingSeconds) {
  if (remainingSeconds <= 0) return RemainingUrgency.ended;
  if (remainingSeconds <= endingSoonSeconds) return RemainingUrgency.endingSoon;
  return RemainingUrgency.calm;
}

/// Остаток или прошедшее время: «05:09», а с часа «1:05:09». Порт `formatCountdown` из
/// `@afk4/formatting` (общие примеры в `packages/formatting/test-vectors.json`): на телефоне, на ПК
/// игрока и у стойки одна сессия пишется одинаково.
String formatCountdown(int totalSeconds) {
  final s = totalSeconds < 0 ? 0 : totalSeconds;
  final hours = s ~/ 3600;
  final mm = ((s % 3600) ~/ 60).toString().padLeft(2, '0');
  final ss = (s % 60).toString().padLeft(2, '0');
  return hours > 0 ? '$hours:$mm:$ss' : '$mm:$ss';
}
