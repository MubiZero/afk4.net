import 'dart:ui' show Locale;

import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/app_localizations.dart';
import 'package:afk4_customer_app/shell/api_error_text.dart';

void main() {
  final l = lookupL(const Locale('ru'));
  String describe(PlayerApiException error) => error.describe(
    l,
    codes: {
      BillingErrorCodeNames.insufficientFunds: 'нет денег',
      PlatformFeatureNames.disabledError: 'свой текст',
    },
    statuses: {409: 'занято'},
    fallback: 'общий',
  );

  test('встреча двух действий: не «занято», и ключ повтора остаётся', () {
    const race = PlayerApiException(409, CommonErrorCodeNames.concurrentChange);

    expect(describe(race), l.customerErrorConcurrentChange);
    expect(race.isOutcomeUnknown, isTrue);
  });

  test('обрыв связи важнее всего остального', () {
    expect(describe(const PlayerApiException(null, 'network')), l.customerErrorOffline);
  });

  test('код экрана важнее общего кода и статуса', () {
    expect(
      describe(const PlayerApiException(409, BillingErrorCodeNames.insufficientFunds)),
      'нет денег',
    );
    expect(
      describe(const PlayerApiException(403, PlatformFeatureNames.disabledError)),
      'свой текст',
    );
  });

  test('общий код важнее статуса, статус важнее запасного текста', () {
    expect(
      describe(const PlayerApiException(409, PlayerAccessErrorCodeNames.networkBanned)),
      l.customerBanTitle,
    );
    expect(describe(const PlayerApiException(409, 'something_new')), 'занято');
    expect(describe(const PlayerApiException(500, 'HTTP 500')), 'общий');
    // Тело не разобрано, но ответ был: это не обрыв связи.
    expect(describe(const PlayerApiException(null, 'malformed-body')), 'общий');
  });

  test('попытки: ноль и отсутствие поля одинаково значат «попыток нет»', () {
    expect(const PlayerApiException(400, 'x', details: {'remainingAttempts': 2}).attemptsLeft, 2);
    expect(
      const PlayerApiException(400, 'x', details: {'remainingAttempts': 0}).attemptsLeft,
      isNull,
    );
    expect(const PlayerApiException(400, 'x').attemptsLeft, isNull);
  });

  test('приостановленный клуб называется своим именем на любом экране', () {
    expect(
      describe(const PlayerApiException(403, OrganizationSuspendedErrorNames.error)),
      l.customerClubErrSuspended,
    );
  });
}
