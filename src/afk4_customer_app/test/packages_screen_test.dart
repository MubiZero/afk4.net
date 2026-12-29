import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/packages/packages_screen.dart';

import 'support/fake_http.dart';

const _branchId = 'b1';
final _now = DateTime(2026, 8, 15, 12);

String _offersJson() => jsonEncode([
  {
    'packageDefinitionId': 'pkg1',
    'name': 'Ночной 5ч',
    'priceMinorUnits': 40000,
    'currencyCode': 'TJS',
    'includedSeconds': 18000,
    'bonusSeconds': 1800,
    'expiresAfterDays': 30,
  },
  {
    'packageDefinitionId': 'pkg2',
    'name': 'Дневной 2ч',
    'priceMinorUnits': 20000,
    'currencyCode': 'TJS',
    'includedSeconds': 7200,
    'bonusSeconds': 0,
    'expiresAfterDays': 0,
  },
]);

Map<String, dynamic> _mine({
  String id = 'own1',
  String name = 'Ночной 5ч',
  int remainingIncluded = 9000,
  int remainingBonus = 0,
  String? expiresAtUtc,
}) => {
  'playerPackageId': id,
  'packageDefinitionId': 'pkg1',
  'playerAccountId': 'player1',
  'name': name,
  'purchasedPrice': {'currencyCode': 'TJS', 'minorUnits': 40000},
  'includedSeconds': 18000,
  'bonusSeconds': 1800,
  'remainingIncludedSeconds': remainingIncluded,
  'remainingBonusSeconds': remainingBonus,
  'purchasedAtUtc': '2026-08-01T10:00:00Z',
  'expiresAtUtc': expiresAtUtc ?? '2026-09-01T10:00:00Z',
};

Widget harness(PlayerApiClient api) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: PackagesScreen(api: api, branchId: _branchId, clock: () => _now),
);

PlayerApiClient clientWith(FakeHttpClient http) =>
    PlayerApiClient(baseUrl: 'https://api', httpClient: http);

FakeHttpClient _serve({String offers = '[]', String mine = '[]', (String, int)? purchase}) =>
    FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/branches/$_branchId/packages' => (offers, 200),
        '/api/me/packages' => (mine, 200),
        '/api/me/branches/$_branchId/packages/pkg1/purchase' => purchase ?? ('{}', 500),
        _ => ('[]', 200),
      },
    );

void main() {
  testWidgets('витрина показывает цену, часы и бонус', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(offers: _offersJson()))));
    await tester.pumpAndSettle();

    expect(find.text('Ночной 5ч'), findsOneWidget);
    expect(find.textContaining('400'), findsOneWidget);
    expect(find.text('5 ч'), findsOneWidget);
    expect(find.textContaining('+30 мин в подарок'), findsOneWidget);
  });

  // Ночные часы днём не тратятся: сказать об этом надо до того, как взяты деньги.
  testWidgets('часы действия видны в предложении, подтверждении и у купленного', (tester) async {
    final offers = (jsonDecode(_offersJson()) as List).cast<Map<String, dynamic>>();
    offers.first['appliesFromMinuteOfDay'] = 0;
    offers.first['appliesToMinuteOfDay'] = 480;
    final mine = _mine()
      ..['appliesFromMinuteOfDay'] = 0
      ..['appliesToMinuteOfDay'] = 480;
    await tester.pumpWidget(
      harness(clientWith(_serve(offers: jsonEncode(offers), mine: jsonEncode([mine])))),
    );
    await tester.pumpAndSettle();

    expect(find.text('Действует с 00:00 до 08:00'), findsNWidgets(2));

    await tester.tap(find.text('Купить').first);
    await tester.pumpAndSettle();
    expect(find.textContaining('08:00'), findsNWidgets(3));
  });

  testWidgets('возвращённый пакет подписан «Возвращён», а не «Время потрачено»', (tester) async {
    final mine = _mine()
      ..['refunded'] = true
      ..['remainingIncludedSeconds'] = 0
      ..['remainingBonusSeconds'] = 0;
    await tester.pumpWidget(harness(clientWith(_serve(mine: jsonEncode([mine])))));
    await tester.pumpAndSettle();

    expect(find.text('Возвращён'), findsOneWidget);
    expect(find.text('Время потрачено'), findsNothing);
  });

  // Бонуса нет — строки о нём быть не должно: «+0 в подарок» выглядит как насмешка.
  testWidgets('пакет без бонуса о нём молчит', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(offers: _offersJson()))));
    await tester.pumpAndSettle();

    expect(find.textContaining('+0'), findsNothing);
  });

  testWidgets('клуб без пакетов объясняется словами, а не пустотой', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve())));
    await tester.pumpAndSettle();

    expect(find.text('Клуб не продаёт пакеты часов'), findsOneWidget);
  });

  /// Упавшая загрузка без кнопки — тупик: человек видит, что сломалось, и не видит, что с этим
  /// делать, хотя достаточно повторить. Жест «потянуть вниз» этого не заменяет: он невидим.
  testWidgets('упавшая загрузка предлагает повторить, и повтор грузит', (tester) async {
    var fail = true;
    final http = FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/branches/$_branchId/packages' => fail ? ('{}', 500) : (_offersJson(), 200),
        _ => ('[]', 200),
      },
    );
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();

    expect(find.text('Повторить'), findsOneWidget);

    fail = false;
    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();

    expect(find.text('Ночной 5ч'), findsOneWidget);
  });

  // Деньги списываются молча только у мошенников: сумма и время стоят в вопросе.
  testWidgets('покупка спрашивает подтверждение с суммой и временем', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(offers: _offersJson()))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Купить').first);
    await tester.pumpAndSettle();

    expect(find.textContaining('400'), findsWidgets);
    expect(find.textContaining('5 ч 30 мин'), findsOneWidget);
  });

  testWidgets('отказ в подтверждении ничего не покупает', (tester) async {
    var purchaseCalls = 0;
    final http = FakeHttpClient((request) {
      if (request.url.path.endsWith('/purchase')) purchaseCalls++;
      return switch (request.url.path) {
        '/api/me/branches/$_branchId/packages' => (_offersJson(), 200),
        '/api/me/packages' => ('[]', 200),
        _ => ('{}', 200),
      };
    });

    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Купить').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Отмена'));
    await tester.pumpAndSettle();

    expect(purchaseCalls, 0);
  });

  testWidgets('удачная покупка подтверждается и обновляет список', (tester) async {
    var purchased = false;
    final http = FakeHttpClient((request) {
      if (request.url.path.endsWith('/purchase')) {
        purchased = true;
        return (jsonEncode(_mine(remainingIncluded: 18000, remainingBonus: 1800)), 200);
      }
      return switch (request.url.path) {
        '/api/me/branches/$_branchId/packages' => (_offersJson(), 200),
        '/api/me/packages' => (purchased ? jsonEncode([_mine()]) : '[]', 200),
        _ => ('{}', 200),
      };
    });

    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Купить').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Купить').last);
    await tester.pumpAndSettle();

    expect(find.textContaining('куплен'), findsOneWidget);
    expect(find.text('Мои пакеты'), findsOneWidget);
    expect(find.text('Осталось 2 ч 30 мин'), findsOneWidget);
  });

  // Отказ по деньгам обязан быть назван словами: «не получилось» отправляет игрока гадать.
  testWidgets('нехватка денег названа своей причиной', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(offers: _offersJson(), purchase: ('{"error":"insufficient_funds"}', 409)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Купить').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Купить').last);
    await tester.pumpAndSettle();

    expect(find.text('На балансе не хватает денег на этот пакет'), findsOneWidget);
  });

  /// Ответ на покупку мог потеряться уже после списания. Повтор обязан нести тот же ключ —
  /// по нему сервер узнаёт ту же покупку и не берёт деньги второй раз.
  testWidgets('повтор покупки после сбоя идёт с прежним ключом', (tester) async {
    final http = _serve(offers: _offersJson(), purchase: ('{"error":"server_down"}', 500));
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();

    for (var attempt = 0; attempt < 2; attempt++) {
      await tester.tap(find.text('Купить').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Купить').last);
      await tester.pumpAndSettle();
    }

    final keys = http.bodies.map((body) => body['idempotencyKey']).toList();
    expect(keys, hasLength(2));
    expect(keys.first, isNotNull);
    expect(keys.first, keys.last);
  });

  // Другой пакет — другая покупка: с прежним ключом сервер ответил бы конфликтом.
  testWidgets('покупка другого пакета берёт свой ключ', (tester) async {
    final http = FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/branches/$_branchId/packages' => (_offersJson(), 200),
        '/api/me/packages' => ('[]', 200),
        _ => ('{"error":"server_down"}', 500),
      },
    );
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();

    for (final offer in [0, 1]) {
      await tester.tap(find.text('Купить').at(offer));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Купить').last);
      await tester.pumpAndSettle();
    }

    final keys = http.bodies.map((body) => body['idempotencyKey']).toList();
    expect(keys, hasLength(2));
    expect(keys.first, isNot(keys.last));
  });

  // Потраченный и просроченный пакеты не исчезают: пропавшая покупка читается как пропажа денег.
  testWidgets('потраченные пакеты остаются в отдельном разделе', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            offers: _offersJson(),
            mine: jsonEncode([
              _mine(id: 'spent', name: 'Потраченный', remainingIncluded: 0),
              _mine(id: 'old', name: 'Просроченный', expiresAtUtc: '2026-08-01T10:00:00Z'),
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Кнопки покупки теперь главные — во всю ширину и высотой 54, и раздел потраченных уезжает
    // ниже первого экрана: до него листают, как и игрок.
    await tester.scrollUntilVisible(find.text('Срок вышел'), 200);
    expect(find.text('Использованные'), findsOneWidget);
    expect(find.text('Время потрачено'), findsOneWidget);
    expect(find.text('Срок вышел'), findsOneWidget);
    expect(find.text('Мои пакеты'), findsNothing);
  });
}
