import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/dashboard/live_session.dart';

final _start = DateTime.utc(2026, 8, 12, 10, 0, 0);

void main() {
  test('время сессии считается от её начала', () {
    expect(elapsedSeconds(_start, now: _start.add(const Duration(minutes: 90))), 5400);
  });

  // Часы устройства бывают позади серверных. Отрицательное время на экране выглядит
  // как поломка, поэтому счётчик упирается в ноль.
  test('часы позади сервера дают ноль, а не отрицательное время', () {
    expect(elapsedSeconds(_start, now: _start.subtract(const Duration(minutes: 5))), 0);
  });

  test('остаток оплаченной сессии уменьшается сам между опросами', () {
    final fetchedAt = DateTime.utc(2026, 8, 12, 10, 0, 0);
    expect(
      projectRemainingSeconds(600, fetchedAt, now: fetchedAt.add(const Duration(seconds: 45))),
      555,
    );
  });

  test('истёкший остаток не уходит в минус', () {
    final fetchedAt = DateTime.utc(2026, 8, 12, 10, 0, 0);
    expect(
      projectRemainingSeconds(30, fetchedAt, now: fetchedAt.add(const Duration(minutes: 5))),
      0,
    );
  });

  // Спокойные цифры до последней секунды — это то, как игрока молча выбрасывает из-за
  // компьютера.
  test('исход оплаченного времени отличается от спокойного', () {
    expect(remainingUrgency(3600), RemainingUrgency.calm);
    expect(remainingUrgency(endingSoonSeconds + 1), RemainingUrgency.calm);
    expect(remainingUrgency(endingSoonSeconds), RemainingUrgency.endingSoon);
    expect(remainingUrgency(1), RemainingUrgency.endingSoon);
    expect(remainingUrgency(0), RemainingUrgency.ended);
  });

  // Общие примеры с `formatCountdown` из `@afk4/formatting`: те же читает `bun test`.
  test('остаток и прошедшее время пишутся как в вебе: «05:09», с часа «1:05:09»', () {
    final vectors =
        jsonDecode(File('../../packages/formatting/test-vectors.json').readAsStringSync())
            as Map<String, dynamic>;
    for (final v in (vectors['countdown'] as List).cast<Map<String, dynamic>>()) {
      // Дробные секунды в вебе округляются вниз сами; в Dart секунды целые, как у сервера.
      final seconds = (v['seconds'] as num).floor();
      expect(formatCountdown(seconds), v['expected'], reason: '${v['seconds']}');
    }
  });
}
