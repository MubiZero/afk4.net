import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/profile/pin_sheet.dart';
import 'package:afk4_customer_app/profile/profile_screen.dart';

import 'support/fake_http.dart';

MePersonDto _person({bool pinSet = false}) => MePersonDto.fromJson({
  'platformPersonId': 'pp1',
  'phoneNumber': '+992900000000',
  'displayName': 'Иван',
  'preferredLocale': 'ru',
  'phoneVerified': true,
  'pinSet': pinSet,
  'networkBanned': false,
});

const String _profileJson = '''
{"playerAccountId":"p1","displayName":"Иван","phoneNumber":"+992900000000",
 "phoneVerified":true,"preferredLocale":null,"marketingOptIn":false}''';

Widget sheetHarness(FakeHttpClient http, {bool pinSet = false}) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: Scaffold(
    body: PinSheet(
      api: PlayerApiClient(baseUrl: 'https://api', httpClient: http),
      pinSet: pinSet,
      phoneNumber: '+992900000000',
    ),
  ),
);

Future<void> enterField(WidgetTester tester, String label, String value) =>
    tester.enterText(find.widgetWithText(TextField, label), value);

Future<void> tapSave(WidgetTester tester) async {
  await tester.tap(find.widgetWithText(FilledButton, 'Сохранить'));
  await tester.pumpAndSettle();
}

Widget profileHarness(FakeHttpClient http, {MePersonDto? person}) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: ProfileScreen(
    api: PlayerApiClient(baseUrl: 'https://api', httpClient: http),
    person: person,
    onSignOut: () {},
    onChangeClub: () {},
    onLocaleChanged: (_) {},
  ),
);

Future<void> enterPin(WidgetTester tester, String pin, String repeat) async {
  await tester.enterText(find.byType(TextField).first, pin);
  await tester.enterText(find.byType(TextField).last, repeat);
  await tester.tap(find.widgetWithText(FilledButton, 'Сохранить'));
  await tester.pumpAndSettle();
}

void main() {
  // PIN задаётся только в приложении: клуб сетевой PIN не назначает, и SMS на это не тратится.
  testWidgets('PIN уходит на маршрут личности и закрывает лист', (tester) async {
    final http = FakeHttpClient((_) => ('', 204));
    await tester.pumpWidget(sheetHarness(http));

    await enterPin(tester, '432109', '432109');

    expect(http.paths, ['/api/me/pin']);
    expect(http.bodies.single['pin'], '432109');
  });

  // Экран объясняет, зачем PIN нужен, — иначе игрок принимает его за второй пароль от
  // приложения и не задаёт вовсе.
  testWidgets('лист объясняет назначение PIN человеческими словами', (tester) async {
    await tester.pumpWidget(sheetHarness(FakeHttpClient((_) => ('', 204))));

    expect(find.text('ПИН-код для посадки за ПК'), findsOneWidget);
    expect(find.textContaining('на экране ПК'), findsOneWidget);
    expect(find.textContaining('входите по коду из SMS'), findsOneWidget);
  });

  testWidgets('ПИН-код не из шести цифр отклоняется до сервера', (tester) async {
    final http = FakeHttpClient((_) => ('', 204));
    await tester.pumpWidget(sheetHarness(http));

    await enterPin(tester, '12', '12');

    expect(find.text('ПИН-код: 6 цифр'), findsOneWidget);
    expect(http.paths, isEmpty);
  });

  // Опечатку в PIN игрок обнаружил бы только у ПК в клубе, где чинить её уже нечем.
  testWidgets('несовпадающий повтор называет своей причиной', (tester) async {
    final http = FakeHttpClient((_) => ('', 204));
    await tester.pumpWidget(sheetHarness(http));

    await enterPin(tester, '432109', '123490');

    expect(find.text('ПИН-коды не совпадают'), findsOneWidget);
    expect(http.paths, isEmpty);
  });

  testWidgets('отказ сервера не выдаётся за сохранённый PIN', (tester) async {
    await tester.pumpWidget(
      sheetHarness(FakeHttpClient((_) => (jsonEncode({'error': 'invalid_pin'}), 400))),
    );

    await enterPin(tester, '432109', '432109');

    expect(find.text('ПИН-код: 6 цифр'), findsOneWidget);
  });

  // Заданный PIN меняют, только доказав себя: иначе подобравший открытое приложение задал бы
  // свой PIN и им же сменил номер аккаунта.
  testWidgets('смена PIN спрашивает нынешний и отправляет его', (tester) async {
    final http = FakeHttpClient((_) => ('', 204));
    await tester.pumpWidget(sheetHarness(http, pinSet: true));

    expect(find.text('Сменить ПИН-код'), findsOneWidget);
    await enterField(tester, 'Нынешний ПИН-код', '135790');
    await enterField(tester, 'Новый ПИН-код', '432109');
    await enterField(tester, 'Повторите ПИН-код', '432109');
    await tapSave(tester);

    expect(http.paths, ['/api/me/pin']);
    expect(http.bodies.single, {'pin': '432109', 'currentPin': '135790'});
  });

  testWidgets('без нынешнего PIN смена не уходит на сервер', (tester) async {
    final http = FakeHttpClient((_) => ('', 204));
    await tester.pumpWidget(sheetHarness(http, pinSet: true));

    await enterField(tester, 'Новый ПИН-код', '432109');
    await enterField(tester, 'Повторите ПИН-код', '432109');
    await tapSave(tester);

    expect(find.text('Введите нынешний ПИН-код или получите код по SMS'), findsOneWidget);
    expect(http.paths, isEmpty);
  });

  testWidgets('неверный нынешний PIN называется своей причиной', (tester) async {
    final http = FakeHttpClient((_) => (jsonEncode({'error': 'current_pin_refused'}), 400));
    await tester.pumpWidget(sheetHarness(http, pinSet: true));

    await enterField(tester, 'Нынешний ПИН-код', '000000');
    await enterField(tester, 'Новый ПИН-код', '432109');
    await enterField(tester, 'Повторите ПИН-код', '432109');
    await tapSave(tester);

    expect(find.text('Неверный ПИН-код, или он временно заблокирован'), findsOneWidget);
  });

  // Забывший PIN доказывает себя кодом на номер аккаунта вместо нынешнего PIN.
  testWidgets('забытый PIN меняется кодом из SMS на номер аккаунта', (tester) async {
    final http = FakeHttpClient(
      (request) => request.url.path == '/api/me/pin/reset-code'
          ? ('{"expiresInSeconds":300,"resendAfterSeconds":60}', 200)
          : ('', 204),
    );
    await tester.pumpWidget(sheetHarness(http, pinSet: true));

    await tester.tap(find.text('Забыли ПИН-код?'));
    await tester.pumpAndSettle();

    expect(find.text('Код отправлен на +992 90 000 00 00'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Нынешний ПИН-код'), findsNothing);
    await enterField(tester, 'Код из SMS', '654321');
    await enterField(tester, 'Новый ПИН-код', '432109');
    await enterField(tester, 'Повторите ПИН-код', '432109');
    await tapSave(tester);

    expect(http.paths, ['/api/me/pin/reset-code', '/api/me/pin']);
    expect(http.bodies.last, {'pin': '432109', 'code': '654321'});
    // Отсчёт до повторной SMS не должен пережить лист.
    await tester.pump(const Duration(minutes: 2));
  });

  // Первый PIN задают без доказательств: человек уже вошёл по коду.
  testWidgets('первый PIN не спрашивает ни нынешний, ни код', (tester) async {
    await tester.pumpWidget(sheetHarness(FakeHttpClient((_) => ('', 204))));

    expect(find.byType(TextField), findsNWidgets(2));
    expect(find.text('Забыли ПИН-код?'), findsNothing);
  });

  // Профиль — единственная дверь к PIN, и он же говорит, задан тот или нет.
  testWidgets('профиль зовёт задать PIN, пока его нет', (tester) async {
    await tester.pumpWidget(
      profileHarness(FakeHttpClient((_) => (_profileJson, 200)), person: _person()),
    );
    await tester.pumpAndSettle();

    expect(
      find.text('ПИН-код не задан. Он нужен, чтобы войти на ПК по номеру, без телефона'),
      findsOneWidget,
    );
    expect(find.widgetWithText(OutlinedButton, 'Задать ПИН-код'), findsOneWidget);
  });

  testWidgets('заданный PIN профиль предлагает сменить, а не задать заново', (tester) async {
    await tester.pumpWidget(
      profileHarness(FakeHttpClient((_) => (_profileJson, 200)), person: _person(pinSet: true)),
    );
    await tester.pumpAndSettle();

    expect(find.text('ПИН-код задан'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Сменить ПИН-код'), findsOneWidget);
  });
}
