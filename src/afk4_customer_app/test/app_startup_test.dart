import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/app.dart';
import 'package:afk4_customer_app/auth/player_session.dart';
import 'package:afk4_customer_app/auth/player_session_store.dart';
import 'package:afk4_customer_app/organization/organization.dart';
import 'package:afk4_customer_app/profile/profile_screen.dart';
import 'package:afk4_customer_app/organization/organization_directory.dart';

import 'support/real_fonts.dart';

class _StubDirectory extends OrganizationDirectory {
  _StubDirectory(this.clubs) : super(baseUrl: 'https://stub');

  final List<Organization> clubs;

  @override
  Future<List<Organization>> search({String? query}) async => clubs;
}

/// Отвечает как настоящий сервер: сессия на вход, деньги и сессия на главную, пустые
/// списки на всё остальное.
class _FakeHttp extends http.BaseClient {
  _FakeHttp({this.me = _meJson});

  /// Кто вошёл и в каких клубах у него счета: от этого зависит, куда приложение ведёт после входа.
  final String me;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final body = switch (request.url.path) {
      '/api/me' => me,
      '/api/me/dashboard' => _dashboardJson,
      '/api/me/profile' => _profileJson,
      '/api/me/features' => '{"features":["online_topup"]}',
      '/api/me/wallet/top-up-intents' => '[]',
      '/api/public/register/start' => '{"expiresInSeconds":300,"resendAfterSeconds":60}',
      _ => _sessionJson,
    };
    return http.StreamedResponse(
      Stream.value(utf8.encode(body)),
      200,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );
  }
}

const _cyberx = Organization(
  organizationId: '11111111-1111-1111-1111-111111111111',
  slug: 'cyberx',
  name: 'CyberX',
);

const _arena = Organization(
  organizationId: '22222222-2222-2222-2222-222222222222',
  slug: 'arena',
  name: 'Арена',
);

const _sessionJson = '''
{"playerAccountId":"p1","organizationId":"11111111-1111-1111-1111-111111111111",
 "displayName":"Иван","phoneVerified":true,
 "accessToken":"access-1","accessTokenExpiresAtUtc":"2026-08-11T12:00:00Z",
 "refreshToken":"refresh-1","refreshTokenExpiresAtUtc":"2026-09-11T12:00:00Z"}''';

/// Пара, выданная при продлении. refresh-токен ДРУГОЙ: сервер одноразовый старый отзывает.
const _rotatedSessionJson = '''
{"playerAccountId":"p1","organizationId":"11111111-1111-1111-1111-111111111111",
 "displayName":"Иван","phoneVerified":true,
 "accessToken":"access-2","accessTokenExpiresAtUtc":"2026-08-11T13:00:00Z",
 "refreshToken":"refresh-2","refreshTokenExpiresAtUtc":"2026-09-11T12:00:00Z"}''';

/// «Кто я и где у меня счета»: личность одна, клуб один — тот самый, что выбран.
const _meJson = '''
{"person":{"platformPersonId":"pp1","phoneNumber":"+992900000000","displayName":"Иван",
 "preferredLocale":null,"phoneVerified":true,"pinSet":false,"networkBanned":false},
 "clubs":[{"organizationId":"11111111-1111-1111-1111-111111111111","organizationName":"CyberX",
 "playerAccountId":"p1","homeBranchId":"b1","currencyCode":"TJS",
 "walletBalanceMinorUnits":120050,"heldMinorUnits":0,"debtMinorUnits":0,"visitCount":3}]}''';

/// Игрок с двумя клубами: счёт у каждого свой, и деньги тоже.
const _meTwoClubsJson = '''
{"person":{"platformPersonId":"pp1","phoneNumber":"+992900000000","displayName":"Иван",
 "preferredLocale":null,"phoneVerified":true,"pinSet":false,"networkBanned":false},
 "clubs":[{"organizationId":"11111111-1111-1111-1111-111111111111","organizationName":"CyberX",
 "playerAccountId":"p1","homeBranchId":"b1","currencyCode":"TJS",
 "walletBalanceMinorUnits":120050,"heldMinorUnits":0,"debtMinorUnits":0,"visitCount":3},
 {"organizationId":"22222222-2222-2222-2222-222222222222","organizationName":"Арена",
 "playerAccountId":"p2","homeBranchId":"b2","currencyCode":"TJS",
 "walletBalanceMinorUnits":5000,"heldMinorUnits":0,"debtMinorUnits":0,"visitCount":1}]}''';

/// Новый человек: личность есть, счетов нигде нет.
const _meNoClubsJson = '''
{"person":{"platformPersonId":"pp1","phoneNumber":"+992900000000","displayName":"Иван",
 "preferredLocale":null,"phoneVerified":true,"pinSet":false,"networkBanned":false},
 "clubs":[]}''';

const _profileJson = '''
{"playerAccountId":"p1","displayName":"Иван","phoneNumber":"+992900000000",
 "phoneVerified":true,"preferredLocale":null,"marketingOptIn":false}''';

const _dashboardJson = '''
{"walletBalance":{"currencyCode":"TJS","minorUnits":120050},
 "heldBalance":{"currencyCode":"TJS","minorUnits":0},
 "debtBalance":{"currencyCode":"TJS","minorUnits":0},
 "activeSession":null}''';

/// Хранилище, запись в которое ждёт своего часа: медленный телефон и плохая сеть.
class _SlowSessionStore extends PlayerSessionStore {
  final release = Completer<void>();

  @override
  Future<void> write(PlayerSession session) async {
    await release.future;
    await super.write(session);
  }
}

/// Штатный мок пакета пишет сюда же — заглядываем внутрь, чтобы проверить, что выход
/// действительно стирает сессию с устройства, а не только убирает её с экрана.
late Map<String, String> secureValues;

/// Сервер, у которого протух токен доступа. Продление либо выдаёт новую пару, либо отвергает
/// уже отозванный refresh-токен — второе и видит игрок, не заходивший сутки.
class _ExpiredTokenHttp extends http.BaseClient {
  _ExpiredTokenHttp({required this.refreshSucceeds});

  final bool refreshSucceeds;
  int refreshCalls = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    if (request.url.path == '/api/public/player/refresh') {
      refreshCalls++;
      return _respond(
        refreshSucceeds ? _rotatedSessionJson : '{"error":"revoked"}',
        refreshSucceeds ? 200 : 401,
      );
    }

    final authorized = request.headers['Authorization'] == 'Bearer access-2';
    if (!authorized) return _respond('{"error":"expired"}', 401);

    return _respond(switch (request.url.path) {
      '/api/me' => _meJson,
      '/api/me/dashboard' => _dashboardJson,
      '/api/me/profile' => _profileJson,
      '/api/me/features' => '{"features":["online_topup"]}',
      _ => '[]',
    }, 200);
  }

  static http.StreamedResponse _respond(String body, int status) => http.StreamedResponse(
    Stream.value(utf8.encode(body)),
    status,
    headers: const {'content-type': 'application/json; charset=utf-8'},
  );
}

/// Новый человек: номера сервер не знал, имени у него нет, пока он его не назовёт.
class _NewPersonHttp extends _FakeHttp {
  _NewPersonHttp() : super(me: _meNoClubsJson);

  bool named = false;
  final paths = <String>[];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    paths.add('${request.method} ${request.url.path}');
    final body = switch ((request.method, request.url.path)) {
      (_, '/api/public/register/confirm') => _sessionJson.replaceFirst(
        '"Иван"',
        '"","profileCompleted":false',
      ),
      ('PATCH', '/api/me') =>
        '{"platformPersonId":"pp1","phoneNumber":"+992900000000","displayName":"Иван",'
            '"preferredLocale":"ru","phoneVerified":true,"pinSet":false,"networkBanned":false}',
      _ => null,
    };
    if (body == null) return super.send(request);
    if (request.method == 'PATCH') named = true;
    return http.StreamedResponse(
      Stream.value(utf8.encode(body)),
      200,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );
  }
}

Future<void> nameSelf(WidgetTester tester) async {
  await tester.enterText(find.byType(TextField).first, 'Иван');
  await tester.tap(find.byType(FilledButton));
  await tester.pumpAndSettle();
}

Widget buildApp({
  Locale? locale = const Locale('ru'),
  http.Client? httpClient,
  List<Organization> clubs = const [_cyberx],
  PlayerSessionStore sessionStore = const PlayerSessionStore(),
}) => CustomerApp(
  locale: locale,
  directory: _StubDirectory(clubs),
  api: PlayerApiClient(baseUrl: 'https://api', httpClient: httpClient ?? _FakeHttp()),
  sessionStore: sessionStore,
);

/// Снимает дерево: у главной экрана есть опрос раз в 30 секунд, и оставленный таймер
/// валит тест как «pending timer».
Future<void> unmount(WidgetTester tester) => tester.pumpWidget(const SizedBox.shrink());

/// Выход и смена клуба живут в разделе «Профиль».
Future<void> openProfile(WidgetTester tester) async {
  await tester.tap(find.text('Профиль'));
  await tester.pumpAndSettle();
}

/// Нажимает кнопку в профиле. На невысоком экране до неё надо доскроллить, и кнопка ставится
/// в середину списка: прокрутка «до видимости» оставляет её под прилипшей шапкой, а рывок на
/// фиксированное расстояние разгоняет список по инерции и уносит её за край, как только ниже
/// появляется ещё одна карточка. Список указывается явно — разделы живут в IndexedStack, и
/// «первый Scrollable» это главная.
Future<void> tapInProfile(WidgetTester tester, Finder target) async {
  final profileList = find.descendant(
    of: find.byType(ProfileScreen),
    matching: find.byType(Scrollable),
  );
  await tester.scrollUntilVisible(target, 200, scrollable: profileList);
  await Scrollable.ensureVisible(tester.element(target), alignment: 0.5);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> signOut(WidgetTester tester) async {
  await openProfile(tester);
  await tapInProfile(tester, find.text('Выйти'));
}

/// Вход по коду из SMS — единственный, который есть, и клуб он не спрашивает. Кнопки ищутся по
/// типу, а не по подписи: тест языка запускает приложение на английском.
Future<void> signIn(WidgetTester tester) async {
  await tester.enterText(find.byType(TextField).first, '+992900000000');
  await tester.tap(find.byType(FilledButton));
  await tester.pumpAndSettle();
  await tester.enterText(find.byType(TextField).last, '4321');
  await tester.tap(find.byType(FilledButton));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    secureValues = {};
    FlutterSecureStorage.setMockInitialValues(secureValues);
  });

  // Аккаунт один на все клубы: игрока сперва узнают, а уже потом спрашивают, где он играет.
  testWidgets('первый запуск открывает вход, а не выбор клуба', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();

    expect(find.text('Вход'), findsOneWidget);
    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.text('CyberX'), findsNothing);
    expect(find.text('Выбрать другой клуб'), findsNothing);
  });

  // Гость смотрит клубы без входа (решение владельца 20.12), а выбор клуба ведёт ко входу и
  // после него открывает именно этот клуб, без второго выбора.
  testWidgets('гость смотрит клубы без входа и входит ради клуба', (tester) async {
    await tester.pumpWidget(buildApp(clubs: const [_cyberx, _arena]));
    await tester.pumpAndSettle();

    await tester.ensureVisible(find.text('Посмотреть клубы'));
    await tester.tap(find.text('Посмотреть клубы'));
    await tester.pumpAndSettle();
    expect(find.text('Выберите клуб'), findsOneWidget);
    expect(find.text('Цены, места и отзывы видны без входа'), findsOneWidget);

    await tester.tap(find.text('CyberX').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Войти и выбрать клуб'));
    await tester.pumpAndSettle();

    expect(find.text('Войдите, чтобы выбрать CyberX'), findsOneWidget);
    await signIn(tester);

    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.text('Доступно'), findsOneWidget);
    await unmount(tester);
  });

  // Вход нового человека кончается не кодом из SMS, а именем: без него не открыть ни клуб, ни
  // бронь. Экран входа обязан дожить до этого шага, а не сняться, едва появилась сессия.
  testWidgets('нового игрока спрашивают об имени и ведут дальше', (tester) async {
    final server = _NewPersonHttp();
    await tester.pumpWidget(buildApp(httpClient: server));
    await tester.pumpAndSettle();
    await signIn(tester);

    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.widgetWithText(TextField, 'Имя'), findsOneWidget);
    await nameSelf(tester);

    expect(server.named, isTrue);
    expect(find.text('Выберите клуб'), findsOneWidget);
    // Вход доведён до конца: клубы игрока спрошены, а не пропущены.
    expect(server.paths, contains('GET /api/me'));
    await unmount(tester);
  });

  testWidgets('шаг имени переживает перезапуск приложения', (tester) async {
    final server = _NewPersonHttp();
    await tester.pumpWidget(buildApp(httpClient: server));
    await tester.pumpAndSettle();
    await signIn(tester);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(buildApp(httpClient: server));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(TextField, 'Имя'), findsOneWidget);
    expect(find.text('Выберите клуб'), findsNothing);
    await nameSelf(tester);
    expect(find.text('Выберите клуб'), findsOneWidget);
    await unmount(tester);
  });

  // Шаг имени после перезапуска говорит на языке приложения, а не телефона: иначе кнопка «Готово»
  // молча переключила бы его на язык устройства.
  testWidgets('после перезапуска на шаге имени выбран язык приложения', (tester) async {
    final server = _NewPersonHttp();
    await tester.pumpWidget(buildApp(httpClient: server, locale: const Locale('tg')));
    await tester.pumpAndSettle();
    await signIn(tester);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(buildApp(httpClient: server, locale: const Locale('tg')));
    await tester.pumpAndSettle();

    final picker = tester.widget<SegmentedButton<String>>(find.byType(SegmentedButton<String>));
    expect(picker.selected, {'tg'});
    await unmount(tester);
  });

  // Пока сессия пишется на диск, нельзя мелькать экраном, на который человека не поведут.
  testWidgets('после имени выбор клуба не мелькает у вошедшего ради клуба', (tester) async {
    final store = _SlowSessionStore();
    await tester.pumpWidget(
      buildApp(httpClient: _NewPersonHttp(), clubs: const [_cyberx, _arena], sessionStore: store),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Посмотреть клубы'));
    await tester.tap(find.text('Посмотреть клубы'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('CyberX').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Войти и выбрать клуб'));
    await tester.pumpAndSettle();
    await signIn(tester);
    await tester.enterText(find.byType(TextField).first, 'Иван');
    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    await tester.pump();

    expect(find.text('Выберите клуб'), findsNothing);
    store.release.complete();
    await tester.pumpAndSettle();
    expect(find.byKey(ValueKey(_cyberx.organizationId)), findsOneWidget);
    await unmount(tester);
  });

  testWidgets('новый гость входит ради клуба: после имени открывается он', (tester) async {
    await tester.pumpWidget(buildApp(httpClient: _NewPersonHttp(), clubs: const [_cyberx, _arena]));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Посмотреть клубы'));
    await tester.tap(find.text('Посмотреть клубы'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('CyberX').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Войти и выбрать клуб'));
    await tester.pumpAndSettle();
    await signIn(tester);
    await nameSelf(tester);

    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.byKey(ValueKey(_cyberx.organizationId)), findsOneWidget);
    await unmount(tester);
  });

  // Приложение закрыли на шаге имени (пошли смотреть SMS, телефон выгрузил его) — клуб, ради
  // которого входили, спрашивать второй раз незачем.
  testWidgets('выбранный гостем клуб переживает перезапуск на шаге имени', (tester) async {
    final server = _NewPersonHttp();
    await tester.pumpWidget(buildApp(httpClient: server, clubs: const [_cyberx, _arena]));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Посмотреть клубы'));
    await tester.tap(find.text('Посмотреть клубы'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('CyberX').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Войти и выбрать клуб'));
    await tester.pumpAndSettle();
    await signIn(tester);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(buildApp(httpClient: server, clubs: const [_cyberx, _arena]));
    await tester.pumpAndSettle();
    await nameSelf(tester);

    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.byKey(ValueKey(_cyberx.organizationId)), findsOneWidget);
    await unmount(tester);
  });

  testWidgets('единственный клуб игрока открывается сам, без выбора', (tester) async {
    await tester.pumpWidget(buildApp(clubs: const [_cyberx, _arena]));
    await tester.pumpAndSettle();
    await signIn(tester);

    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.text('Иван'), findsOneWidget);
    expect(find.text('Доступно'), findsOneWidget);
    await unmount(tester);
  });

  testWidgets('два клуба: выбор, оба наверху и с балансами', (tester) async {
    await tester.pumpWidget(
      buildApp(
        httpClient: _FakeHttp(me: _meTwoClubsJson),
        clubs: const [_cyberx, _arena],
      ),
    );
    await tester.pumpAndSettle();
    await signIn(tester);

    expect(find.text('Выберите клуб'), findsOneWidget);
    expect(find.text('Ваши клубы'), findsOneWidget);
    expect(find.text('Доступно'), findsNothing);
    // Баланс каждого клуба виден до того, как в него войдёшь.
    expect(find.textContaining('1\u00a0200,5'), findsOneWidget);
    expect(find.textContaining('50'), findsWidgets);

    await tester.tap(find.text('Арена').first);
    await tester.pumpAndSettle();
    expect(find.text('Доступно'), findsOneWidget);
    await unmount(tester);
  });

  testWidgets('нет ни одного клуба с счётом: показывается выбор', (tester) async {
    await tester.pumpWidget(buildApp(httpClient: _FakeHttp(me: _meNoClubsJson)));
    await tester.pumpAndSettle();
    await signIn(tester);

    expect(find.text('Выберите клуб'), findsOneWidget);
    expect(find.text('Ваши клубы'), findsNothing);
    expect(find.text('CyberX'), findsOneWidget);
    await unmount(tester);
  });

  // Спрашивать клуб и пароль при каждом запуске — то же, что выкидывать игрока из аккаунта.
  testWidgets('вход переживает перезапуск приложения', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);
    expect(find.text('Иван'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();

    expect(find.text('Иван'), findsOneWidget);
    expect(find.text('Выберите клуб'), findsNothing);
    await unmount(tester);
  });

  // Продление выдаёт НОВЫЙ refresh-токен, старый сервер отзывает. Пока продлённую сессию не
  // писали на диск, там оставался отозванный токен: приложение доживало до перезапуска, а на
  // следующий день встречало игрока ошибкой, которую снимал только повторный вход.
  testWidgets('продлённый токен сохраняется на устройство, а не только в память', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);
    await unmount(tester);

    // Следующий запуск: токен доступа протух, продление проходит.
    final server = _ExpiredTokenHttp(refreshSucceeds: true);
    await tester.pumpWidget(buildApp(httpClient: server));
    await tester.pumpAndSettle();

    expect(server.refreshCalls, 1);
    expect(find.text('Иван'), findsOneWidget);
    expect(secureValues.values.join(), contains('refresh-2'));
    expect(secureValues.values.join(), isNot(contains('refresh-1')));
    await unmount(tester);
  });

  // То, что игрок видел на самом деле: связь в порядке, а на экране «проверьте соединение».
  // Мёртвая сессия — это вопрос входа, и ответ на него экран входа, а не совет про интернет.
  testWidgets('отозванный токен уводит на вход, а не в ошибку соединения', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);
    await unmount(tester);

    await tester.pumpWidget(buildApp(httpClient: _ExpiredTokenHttp(refreshSucceeds: false)));
    await tester.pumpAndSettle();

    expect(find.text('Вход'), findsOneWidget);
    expect(find.textContaining('соединение'), findsNothing);
    expect(secureValues, isEmpty);
  });

  // Устройство бывает общим: после выхода следующий вошедший не должен видеть чужие данные.
  testWidgets('выход стирает сохранённую сессию, а не только экран', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);

    await signOut(tester);

    expect(find.text('Вход'), findsOneWidget);
    expect(secureValues, isEmpty);
  });

  // Экран входа клуба не показывает, даже если игрок только что из него вышел: человек ещё не
  // назвался, и его клуб, как и он сам, пока неизвестен.
  testWidgets('после выхода вход не называет клуб, а следующий вход ведёт в него', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);

    await signOut(tester);

    expect(find.text('Вход'), findsOneWidget);
    expect(find.text('CyberX'), findsNothing);
    expect(find.text('Выберите клуб'), findsNothing);

    await signIn(tester);
    expect(find.text('Иван'), findsOneWidget);
    await unmount(tester);
  });

  // Аккаунт один на всю сеть, поэтому переход в соседнее заведение — это не повторный вход.
  // Раньше «сменить клуб» выбрасывало из аккаунта, и игрок вводил код заново ради соседа.
  testWidgets('смена клуба ведёт на витрину и НЕ выбрасывает из аккаунта', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();
    await signIn(tester);
    await openProfile(tester);
    await tapInProfile(tester, find.text('Выбрать другой клуб'));

    expect(find.text('Выберите клуб'), findsOneWidget);
    // Сессия на месте: вернувшись в клуб, игрок попадает на главную, а не на экран входа.
    expect(secureValues, isNotEmpty);

    await tester.tap(find.text('CyberX').last);
    await tester.pumpAndSettle();

    expect(find.text('Иван'), findsOneWidget);
    expect(find.text('Вход'), findsNothing);
    await unmount(tester);
  });

  // Состояние оболочки принадлежит клубу: у другого клуба другой ключ, и оболочка пересоздаётся.
  testWidgets('оболочка привязана к клубу: у соседнего клуба новая оболочка', (tester) async {
    await tester.pumpWidget(
      buildApp(
        httpClient: _FakeHttp(me: _meTwoClubsJson),
        clubs: const [_cyberx, _arena],
      ),
    );
    await tester.pumpAndSettle();
    await signIn(tester);
    await tester.tap(find.text('CyberX').first);
    await tester.pumpAndSettle();
    expect(find.byKey(ValueKey(_cyberx.organizationId)), findsOneWidget);

    await openProfile(tester);
    await tapInProfile(tester, find.text('Выбрать другой клуб'));
    await tester.tap(find.text('Арена').first);
    await tester.pumpAndSettle();

    expect(find.byKey(ValueKey(_arena.organizationId)), findsOneWidget);
    expect(find.byKey(ValueKey(_cyberx.organizationId)), findsNothing);
    await unmount(tester);
  });

  // Язык — предпочтение, а не разовая настройка сессии: спрашивать его каждый запуск
  // означает возвращать игрока к языку телефона, который он только что отверг.
  testWidgets('выбранный язык переживает перезапуск приложения', (tester) async {
    await tester.pumpWidget(buildApp(locale: null));
    await tester.pumpAndSettle();
    await signIn(tester);

    await tester.tap(find.text('Profile'));
    await tester.pumpAndSettle();
    await tapInProfile(tester, find.text('Русский'));
    expect(find.text('Профиль'), findsWidgets);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(buildApp(locale: null));
    await tester.pumpAndSettle();

    expect(find.text('Главная'), findsOneWidget);
    await unmount(tester);
  });

  // Крупный системный шрифт — настройка доступности, и приложение её слышит. Но у вёрстки есть
  // потолок: на двукратном шрифте суммы и кнопки перестают помещаться в строку, и экран
  // разваливается раньше, чем становится удобнее.
  group('системный размер шрифта', () {
    Future<double> scaleOf(WidgetTester tester, double system) async {
      tester.platformDispatcher.textScaleFactorTestValue = system;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await tester.pumpWidget(buildApp());
      await tester.pumpAndSettle();
      final context = tester.element(find.text('Вход'));
      return MediaQuery.textScalerOf(context).scale(10) / 10;
    }

    testWidgets('крупнее потолка упирается в потолок', (tester) async {
      expect(await scaleOf(tester, 2.0), closeTo(maxTextScale, 0.001));
    });

    // Потолок не выключает масштаб: умеренное увеличение и уменьшение доходят как есть.
    testWidgets('в пределах потолка доходит как есть', (tester) async {
      expect(await scaleOf(tester, 1.15), closeTo(1.15, 0.001));
    });

    testWidgets('мелкий шрифт тоже доходит как есть', (tester) async {
      expect(await scaleOf(tester, 0.85), closeTo(0.85, 0.001));
    });

    // Узкий телефон и самый крупный шрифт системы: витрина, вход, главная и профиль не
    // переполняются. Переполнение строки тест фиксирует как ошибку сам. Меряется настоящим
    // Roboto: тестовый шрифт вдвое шире и переполнял бы то, что на телефоне помещается.
    // Загруженный шрифт остаётся до конца файла, поэтому эта проверка стоит в нём последней.
    testWidgets('на узком телефоне с крупным шрифтом экраны не переполняются', (tester) async {
      await tester.runAsync(loadRealFonts);
      tester.view.physicalSize = const Size(360 * 3, 780 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      tester.platformDispatcher.textScaleFactorTestValue = 2.0;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

      await tester.pumpWidget(buildApp());
      await tester.pumpAndSettle();
      await signIn(tester);
      expect(find.text('Иван'), findsOneWidget);

      await tester.tap(find.text('Баланс'));
      await tester.pumpAndSettle();

      await openProfile(tester);
      expect(find.byType(ProfileScreen), findsOneWidget);
      await unmount(tester);
    });
  });
}
