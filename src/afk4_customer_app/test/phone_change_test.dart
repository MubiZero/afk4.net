import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' show BaseRequest;

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/profile/profile_screen.dart';

import 'support/fake_http.dart';

MePersonDto _person({bool pinSet = true}) => MePersonDto.fromJson({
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

final String _changedPerson = jsonEncode(_person().toJson()..['phoneNumber'] = '+992900000077');

Widget harness(FakeHttpClient http, {required MePersonDto person}) => MaterialApp(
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

(String, int) _server(
  BaseRequest request, {
  (String, int) start = const ('{"expiresInSeconds":300,"resendAfterSeconds":60}', 200),
  (String, int) confirm = const ('', 200),
}) => switch (request.url.path) {
  '/api/me/profile' => (_profileJson, 200),
  '/api/me/phone-change/start' => start,
  '/api/me/phone-change/confirm' => confirm.$1.isEmpty ? (_changedPerson, 200) : confirm,
  _ => ('', 204),
};

Future<void> _openAndSendCode(WidgetTester tester) async {
  await tester.tap(find.text('Изменить номер'));
  await tester.pumpAndSettle();
  expect(find.text('Смена номера'), findsOneWidget);
  await tester.enterText(find.byType(TextField), '+992900000077');
  await tester.tap(find.widgetWithText(FilledButton, 'Прислать код'));
  await tester.pumpAndSettle();
}

Future<void> _confirm(WidgetTester tester, {String code = '123456', String pin = '135790'}) async {
  await tester.enterText(find.widgetWithText(TextField, 'Код из SMS'), code);
  await tester.enterText(find.widgetWithText(TextField, 'Ваш ПИН-код'), pin);
  await tester.tap(find.widgetWithText(FilledButton, 'Подтвердить'));
  await tester.pumpAndSettle();
}

void main() {
  // Номер принадлежит аккаунту: одна кнопка, и она ведёт в смену номера всего аккаунта, а не в
  // клубное подтверждение карточки.
  testWidgets('смена номера идёт кодом на новый номер и PIN, без клубного подтверждения', (
    tester,
  ) async {
    final http = FakeHttpClient((request) => _server(request));
    await tester.pumpWidget(harness(http, person: _person()));
    await tester.pumpAndSettle();

    expect(find.text('Изменить номер'), findsOneWidget);
    expect(find.text('Подтвердить номер'), findsNothing);

    await _openAndSendCode(tester);
    await _confirm(tester);

    expect(http.paths, contains('/api/me/phone-change/start'));
    expect(http.paths, contains('/api/me/phone-change/confirm'));
    expect(http.paths, isNot(contains('/api/me/phone/start-verification')));
    final confirm = http.bodies.last;
    expect(confirm['phone'], '+992900000077');
    expect(confirm['code'], '123456');
    expect(confirm['pin'], '135790');
    expect(find.text('Смена номера'), findsNothing);
    expect(find.text('Номер изменён'), findsOneWidget);
  });

  testWidgets('неверный код называет оставшиеся попытки и не закрывает лист', (tester) async {
    final http = FakeHttpClient(
      (request) =>
          _server(request, confirm: ('{"error":"invalid_code","remainingAttempts":2}', 400)),
    );
    await tester.pumpWidget(harness(http, person: _person()));
    await tester.pumpAndSettle();

    await _openAndSendCode(tester);
    await _confirm(tester, code: '000000');

    expect(find.text('Смена номера'), findsOneWidget);
    expect(find.textContaining('Осталось 2 попытки'), findsOneWidget);
  });

  testWidgets('занятый номер отправляет в клуб, а не просит повторить', (tester) async {
    final http = FakeHttpClient(
      (request) => _server(request, confirm: ('{"error":"phone_already_in_use"}', 409)),
    );
    await tester.pumpWidget(harness(http, person: _person()));
    await tester.pumpAndSettle();

    await _openAndSendCode(tester);
    await _confirm(tester);

    expect(find.text('Этот номер привязан к другому аккаунту. Обратитесь в клуб'), findsOneWidget);
  });

  // PIN подтверждает смену. Без него сначала просим задать его, а не отказываем в конце.
  testWidgets('без PIN сначала предлагает задать его', (tester) async {
    final http = FakeHttpClient((request) => _server(request));
    await tester.pumpWidget(harness(http, person: _person(pinSet: false)));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Изменить номер'));
    await tester.pumpAndSettle();

    expect(find.text('Сначала задайте ПИН-код'), findsOneWidget);
    expect(http.paths, isNot(contains('/api/me/phone-change/start')));
  });

  // Свежим PIN номер не меняют: лист говорит, сколько ждать, а не «не удалось».
  testWidgets('свежий PIN: лист называет, через сколько часов можно сменить номер', (tester) async {
    final http = FakeHttpClient(
      (request) =>
          _server(request, start: ('{"error":"pin_too_fresh","retryAfterSeconds":82800}', 409)),
    );
    await tester.pumpWidget(harness(http, person: _person()));
    await tester.pumpAndSettle();

    await _openAndSendCode(tester);

    expect(find.text('ПИН-код задан недавно. Номер можно сменить через 23 ч'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Код из SMS'), findsNothing);
  });

  // Только что заданным PIN сервер номер не сменит: лист смены после него не открывается.
  testWidgets('без PIN после его задания лист смены не открывается сразу', (tester) async {
    final http = FakeHttpClient((request) => _server(request));
    await tester.pumpWidget(harness(http, person: _person(pinSet: false)));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Изменить номер'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Задать ПИН-код'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Новый ПИН-код'), '432109');
    await tester.enterText(find.widgetWithText(TextField, 'Повторите ПИН-код'), '432109');
    await tester.tap(find.widgetWithText(FilledButton, 'Сохранить'));
    await tester.pumpAndSettle();

    expect(http.paths, contains('/api/me/pin'));
    expect(find.text('Смена номера'), findsNothing);
    expect(find.text('ПИН-код сохранён'), findsOneWidget);
  });
}
