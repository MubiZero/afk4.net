import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/auth/player_session.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/play/pc_sign_in_screen.dart';
import 'package:afk4_customer_app/theme/app_theme.dart';

import 'support/fake_http.dart';

PlayerApiClient _api(FakeHttpClient http) {
  final api = PlayerApiClient(baseUrl: 'https://api', httpClient: http);
  api.updateSession(
    PlayerSession(
      displayName: 'Азиз',
      phoneVerified: true,
      accessToken: 'token',
      accessTokenExpiresAtUtc: DateTime.utc(2030),
      refreshToken: 'refresh',
      refreshTokenExpiresAtUtc: DateTime.utc(2030),
    ),
  );
  return api;
}

Widget _harness(PlayerApiClient api, PcSignInLink link) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: PcSignInScreen(api: api, initialLink: link, enableCamera: false),
);

void main() {
  group('parsePcSignInLink', () {
    test('читает код и клуб из QR на мониторе', () {
      final link = parsePcSignInLink(
        'https://afk4.net/s/482913?o=11111111-1111-1111-1111-111111111111',
      );
      expect(link?.code, '482913');
      expect(link?.organizationId, '11111111-1111-1111-1111-111111111111');
    });

    test('годится ссылка без клуба и голый код, набранный руками', () {
      expect(parsePcSignInLink('https://afk4.net/s/482913')?.organizationId, isNull);
      expect(parsePcSignInLink(' 482913 ')?.code, '482913');
    });

    // Код вставляют из сообщения или набирают с пробелом; сервер такой принимает, а приложение
    // раньше отвергало.
    test('набранный код чистится от пробелов и дефисов, как на сервере', () {
      expect(parsePcSignInLink('123 456', typed: true)?.code, '123456');
      expect(parsePcSignInLink('123-456', typed: true)?.code, '123456');
      expect(parsePcSignInLink('12345', typed: true), isNull);
    });

    test('с камеры чужой текст с шестью цифрами кодом не считается', () {
      expect(parsePcSignInLink('WIFI:S:club;T:WPA;P:123456;;'), isNull);
      expect(parsePcSignInLink('123 456'), isNull);
    });

    // Чужой QR не должен превращаться в заявку на вход.
    test('чужие QR и неполные коды не принимает', () {
      expect(parsePcSignInLink('https://evil.example/s/482913'), isNull);
      expect(parsePcSignInLink('https://afk4.net/s/48291'), isNull);
      expect(parsePcSignInLink('WIFI:S:club;T:WPA;P:secret;;'), isNull);
    });
  });

  testWidgets('ПК забрал заявку — «Вы вошли на ПК 07», клуб — из QR', (tester) async {
    final http = FakeHttpClient(
      (_) => (
        jsonEncode({
          'claimId': 'c1',
          'status': 'redeemed',
          'expiresAtUtc': '2030-01-01T00:00:00Z',
          'seatLabel': 'ПК 07',
        }),
        200,
      ),
    );
    await tester.pumpWidget(
      _harness(_api(http), const PcSignInLink('482913', organizationId: 'org-2')),
    );
    await tester.pumpAndSettle();

    expect(find.text('Вы вошли на ПК 07'), findsOneWidget);
    expect(http.requests.single.headers['X-AFK4-Organization'], 'org-2');
    expect(http.bodies.single['seatingCode'], '482913');
  });

  testWidgets('отвергнутый код не остаётся в поле: «Повторить» просит новый', (tester) async {
    final http = FakeHttpClient((_) => (jsonEncode({'error': 'seating_code_invalid'}), 400));
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: PcSignInScreen(api: _api(http), enableCamera: false),
      ),
    );

    await tester.enterText(find.byType(TextField), '482913');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();
    expect(find.text('Код сменился. Введите новый с экрана ПК.'), findsOneWidget);

    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, isEmpty);
    expect(http.requests, hasLength(1));
  });

  // Камера всё ещё смотрит на отвергнутый QR: без памяти о нём шаг тарифа открывался бы по кругу,
  // пока не кончатся попытки.
  testWidgets('отвергнутый код с камеры не открывает тариф снова', (tester) async {
    final http = FakeHttpClient(
      (request) => request.url.path.contains('start-offers')
          ? (jsonEncode({'error': 'seating_code_invalid'}), 400)
          : ('[]', 200),
    );
    // Под квадратом камеры поле кода должно оставаться построенным.
    tester.view.physicalSize = const Size(400, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: PcSignInScreen(api: _api(http), branchId: 'b1'),
      ),
    );
    void scan() => tester
        .widget<MobileScanner>(find.byType(MobileScanner))
        .onDetect!(
          const BarcodeCapture(
            barcodes: [Barcode(rawValue: 'https://afk4.net/s/482913')],
          ),
        );

    scan();
    await tester.pumpAndSettle();
    expect(find.text('Код сменился. Введите новый с экрана ПК.'), findsOneWidget);
    final asked = http.requests.length;

    scan();
    await tester.pumpAndSettle();
    expect(http.requests, hasLength(asked));
  });

  testWidgets('неполный код не советует сканировать и читается целиком', (tester) async {
    tester.view.physicalSize = const Size(390, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        theme: AppTheme.light(),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: PcSignInScreen(
          api: _api(FakeHttpClient((_) => ('{}', 500))),
          enableCamera: false,
        ),
      ),
    );

    await tester.enterText(find.byType(TextField), '48');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();

    final message = find.textContaining('Проверьте 6 цифр');
    expect(message, findsOneWidget);
    expect(find.textContaining('Отсканируйте'), findsNothing);
    final paragraph = tester.renderObject<RenderParagraph>(
      find.descendant(of: message, matching: find.byType(RichText)),
    );
    expect(paragraph.didExceedMaxLines, isFalse);
  });

  testWidgets('ПК сверх тарифа клуба — говорит словами, а не общей ошибкой', (tester) async {
    final http = FakeHttpClient((_) => (jsonEncode({'error': 'device_outside_plan'}), 400));
    await tester.pumpWidget(_harness(_api(http), const PcSignInLink('482913')));
    await tester.pumpAndSettle();

    expect(find.textContaining('не принимает новые сессии'), findsOneWidget);
  });

  // Первый ответ теряется в пути (сервер мог его и принять — код на этом ПК уже одноразовый
  // и погашается первой попыткой). Честный повтор обязан прийти с тем же ключом идемпотентности,
  // иначе сервер увидит уже погашенный код второй раз и ответит «код неверен», хотя игрок просто
  // жмёт ещё раз после обрыва связи.
  testWidgets('сетевой обрыв — повтор несёт тот же ключ идемпотентности', (tester) async {
    var attempt = 0;
    final http = FakeHttpClient((_) {
      attempt++;
      if (attempt == 1) throw Exception('connection reset');
      return (
        jsonEncode({
          'claimId': 'c1',
          'status': 'redeemed',
          'expiresAtUtc': '2030-01-01T00:00:00Z',
          'seatLabel': 'ПК 07',
        }),
        200,
      );
    });
    await tester.pumpWidget(_harness(_api(http), const PcSignInLink('482913')));
    await tester.pumpAndSettle();

    expect(find.textContaining('Нет связи'), findsOneWidget);

    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '482913');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();

    expect(find.text('Вы вошли на ПК 07'), findsOneWidget);
    expect(http.bodies, hasLength(2));
    expect(http.bodies[1]['idempotencyKey'], http.bodies[0]['idempotencyKey']);
  });

  // Сервер упал или попросил подождать (5xx, 408, 425, 429) — исход неизвестен: он мог принять
  // заявку и погасить код. Ключ обязан пережить такой ответ так же, как обрыв связи.
  for (final status in [500, 503, 408, 425, 429]) {
    testWidgets('ответ $status — повтор несёт тот же ключ идемпотентности', (tester) async {
      var attempt = 0;
      final http = FakeHttpClient((_) {
        attempt++;
        if (attempt == 1) return (jsonEncode({'error': 'unavailable'}), status);
        return (
          jsonEncode({
            'claimId': 'c1',
            'status': 'redeemed',
            'expiresAtUtc': '2030-01-01T00:00:00Z',
            'seatLabel': 'ПК 07',
          }),
          200,
        );
      });
      await tester.pumpWidget(_harness(_api(http), const PcSignInLink('482913')));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Повторить'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '482913');
      await tester.tap(find.text('Дальше'));
      await tester.pumpAndSettle();

      expect(find.text('Вы вошли на ПК 07'), findsOneWidget);
      expect(http.bodies, hasLength(2));
      expect(http.bodies[1]['idempotencyKey'], http.bodies[0]['idempotencyKey']);
    });
  }

  // Отказ с кодом (400) решён сервером: следующая попытка — новая заявка и новый ключ.
  testWidgets('решённый отказ 400 — повтор идёт с новым ключом', (tester) async {
    var attempt = 0;
    final http = FakeHttpClient((_) {
      attempt++;
      if (attempt == 1) return (jsonEncode({'error': 'seating_code_invalid'}), 400);
      return (
        jsonEncode({
          'claimId': 'c1',
          'status': 'redeemed',
          'expiresAtUtc': '2030-01-01T00:00:00Z',
          'seatLabel': 'ПК 07',
        }),
        200,
      );
    });
    await tester.pumpWidget(_harness(_api(http), const PcSignInLink('482913')));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '482913');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();

    expect(http.bodies, hasLength(2));
    expect(http.bodies[1]['idempotencyKey'], isNot(http.bodies[0]['idempotencyKey']));
  });

  // Одна дверь вместо двух: код с монитора ведёт к тарифу на телефоне, когда телефону есть из
  // чего выбрать — зал известен и QR этого же клуба.
  testWidgets('код своего клуба при известном зале ведёт к выбору тарифа', (tester) async {
    final http = FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/branches/b1/seats' => (
          jsonEncode([
            {'seatId': 's1', 'seatName': 'ПК 07', 'zoneName': 'Зал', 'isAvailable': true},
          ]),
          200,
        ),
        _ => ('[]', 200),
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: PcSignInScreen(api: _api(http), enableCamera: false, branchId: 'b1'),
      ),
    );
    await tester.enterText(find.byType(TextField), '482913');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();

    expect(find.text('Начать игру'), findsWidgets);
    expect(http.paths, isNot(contains('/api/me/devices/sign-in-claims')));
  });

  // Зал неизвестен — на телефоне не из чего выбрать тариф, и ПК просто впускает игрока.
  testWidgets('без зала код сразу впускает на ПК', (tester) async {
    final http = FakeHttpClient(
      (_) => (
        jsonEncode({
          'claimId': 'c1',
          'status': 'redeemed',
          'expiresAtUtc': '2030-01-01T00:00:00Z',
          'seatLabel': 'ПК 07',
        }),
        200,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: PcSignInScreen(api: _api(http), enableCamera: false),
      ),
    );
    await tester.enterText(find.byType(TextField), '482913');
    await tester.tap(find.text('Дальше'));
    await tester.pumpAndSettle();

    expect(find.text('Вы вошли на ПК 07'), findsOneWidget);
  });
}
