import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/play/start_session_screen.dart';

import 'support/fake_http.dart';

Map<String, dynamic> _seat({
  required String id,
  required String name,
  bool available = true,
  String? reason,
}) => {
  'seatId': id,
  'deviceId': 'device-$id',
  'seatName': name,
  'zoneName': 'Зал A',
  'isAvailable': available,
  'unavailableReason': reason,
};

String _tariffsJson() => jsonEncode([
  {
    'tariffId': 't1',
    'tariffVersionId': 'v1',
    'name': 'Дневной',
    'tariffRuleVersionId': 'v1',
    'versionNumber': 1,
    'currencyCode': 'TJS',
    'pricePerHourMinorUnits': 1500,
    'minimumBillableMinutes': 0,
    'roundingIncrementMinutes': 1,
    'effectiveFromUtc': '2026-01-01T00:00:00Z',
  },
]);

Map<String, dynamic> _money(int minor) => {'currencyCode': 'TJS', 'minorUnits': minor};

/// Ответ сервера «что можно купить, сев за этот ПК»: цены и набор времени назначает он.
Map<String, dynamic> _option(int minutes, {int pricePerHour = 1500}) => {
  'minutes': minutes,
  'billableMinutes': minutes,
  'endsAtUtc': '2026-09-14T12:00:00Z',
  'amount': _money(pricePerHour * minutes ~/ 60),
  'balanceAfter': _money(100000),
  'affordable': true,
};

Map<String, dynamic> _offerTariff(
  String id,
  String name, {
  bool appliesNow = true,
  List<int> minutes = const [60, 120, 180, 300],
  int pricePerHour = 1500,
}) => {
  'tariffVersionId': id,
  'tariffRuleVersionId': id,
  'name': name,
  'pricePerHour': _money(pricePerHour),
  'appliesNow': appliesNow,
  'options': appliesNow ? [for (final m in minutes) _option(m, pricePerHour: pricePerHour)] : [],
};

Map<String, dynamic> _package(String id, String name, {required int usable}) => {
  'playerPackageId': id,
  'name': name,
  'remainingMinutes': 300,
  'usableMinutes': usable,
};

String _offersJson({
  List<Map<String, dynamic>>? tariffs,
  List<Map<String, dynamic>> packages = const [],
}) => jsonEncode({
  'seatLabel': 'PC-01',
  'zoneName': 'Зал A',
  'timeZone': 'Asia/Dushanbe',
  'balance': _money(100000),
  'tariffs': tariffs ?? [_offerTariff('v1', 'Дневной')],
  'packages': packages,
});

FakeHttpClient _serve({
  String seats = '[]',
  (String, int)? start,
  String? tariffs,
  String? offers,
  (String, int)? offersError,
}) => FakeHttpClient(
  (request) => switch (request.url.path) {
    '/api/me/branches/branch-1/seats' => (seats, 200),
    '/api/me/branches/branch-1/tariffs' => (tariffs ?? _tariffsJson(), 200),
    '/api/me/this-pc/start-offers' => offersError ?? (offers ?? _offersJson(), 200),
    '/api/me/sessions/start' => start ?? ('{}', 500),
    _ => ('[]', 200),
  },
);

/// Второй шаг «Сесть за ПК»: код с монитора уже прочитан на первом, здесь только тариф и время.
Widget harness(
  FakeHttpClient http, {
  void Function(SitDownOutcome?)? onClosed,
  String code = '482913',
  bool canTopUp = false,
}) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: Builder(
    builder: (context) => Scaffold(
      body: TextButton(
        onPressed: () async {
          final result = await Navigator.of(context).push<SitDownOutcome>(
            MaterialPageRoute(
              builder: (_) => StartSessionScreen(
                api: PlayerApiClient(baseUrl: 'https://api', httpClient: http),
                branchId: 'branch-1',
                seatingCode: code,
                canTopUp: canTopUp,
              ),
            ),
          );
          onClosed?.call(result);
        },
        child: const Text('открыть'),
      ),
    ),
  ),
);

Future<void> open(WidgetTester tester) async {
  await tester.tap(find.text('открыть'));
  await tester.pumpAndSettle();
}

void main() {
  // Клуб не завёл цены — начать игру из приложения нельзя. Раньше блок тарифов просто исчезал,
  // а кнопка оставалась серой: экран выглядел сломанным, хотя дело в настройках клуба.
  testWidgets('без тарифов экран объясняет, почему играть нельзя', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(tariffs: []),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('Клуб пока не назначил цены'), findsOneWidget);
    expect(find.textContaining('администратор посадит вас за ПК'), findsOneWidget);
    // Кнопки старта нет вовсе: серая кнопка без объяснения — та же поломка, что и была. Выход
    // остаётся один — выбрать время на самом ПК.
    expect(find.byType(FilledButton), findsNothing);
    expect(find.text('Выбрать время на экране ПК'), findsOneWidget);
  });

  // Список мест перестал быть выбором: машину называет её собственный монитор. Но «есть ли
  // вообще куда сесть» — вопрос живой, и ответ на него остаётся.
  testWidgets('экран говорит, сколько мест свободно', (tester) async {
    final http = _serve(
      seats: jsonEncode([
        _seat(id: 's1', name: 'PC-01'),
        _seat(id: 's2', name: 'PC-02', available: false, reason: 'session'),
        _seat(id: 's3', name: 'PC-03', available: false, reason: 'offline'),
      ]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.textContaining('Свободных мест: 1'), findsOneWidget);
    // Выбирать место больше нечем: клик по «PC-01» ничего не значит и его на экране нет.
    expect(find.text('PC-01'), findsNothing);
  });

  testWidgets('цена времени приходит от сервера и стоит на кнопке', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    // Код с монитора уходит с запросом: он же и доказывает, за каким ПК человек стоит.
    final offersRequest = http.requests.firstWhere(
      (r) => r.url.path == '/api/me/this-pc/start-offers',
    );
    expect(offersRequest.url.queryParameters['seatingCode'], '482913');
    // Своей арифметики и отдельного расчёта цены в приложении нет.
    expect(http.paths, isNot(contains('/api/me/reservations/quote')));
    expect(find.textContaining('Начать на PC-01 за'), findsOneWidget);
    expect(find.textContaining('15'), findsOneWidget);
  });

  // Варианты времени назначает сервер: приложение раньше держало свои три и не знало про пять часов.
  testWidgets('варианты времени и цены берутся из ответа сервера, включая 5 часов', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('1 ч'), findsOneWidget);
    expect(find.text('5 ч'), findsOneWidget);

    await tester.tap(find.text('5 ч'));
    await tester.pumpAndSettle();

    expect(find.textContaining('75'), findsOneWidget);
  });

  testWidgets('сервер сузил набор времени, и лишнего на экране нет', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(
        tariffs: [
          _offerTariff('v1', 'Дневной', minutes: [60, 120]),
        ],
      ),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('2 ч'), findsOneWidget);
    expect(find.text('3 ч'), findsNothing);
    expect(find.text('5 ч'), findsNothing);
  });

  testWidgets('отвергнутый при загрузке код возвращает на ввод, а не предлагает повтор', (
    tester,
  ) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offersError: ('{"error":"seating_code_invalid"}', 400),
    );
    SitDownOutcome? closedWith;
    await tester.pumpWidget(harness(http, code: '000000', onClosed: (o) => closedWith = o));
    await open(tester);

    expect(closedWith, isA<CodeExpired>());
  });

  // Играют сию секунду — значит и тариф нужен действующий сию секунду. Тариф вне своих часов не
  // прячется: пропавший из списка «Утренний» читается как сбой. Но и выбрать его нельзя, иначе
  // человек жмёт «Начать» и получает отказ сервера, так и не поняв, при чём тут утро.
  testWidgets('тариф вне своих часов назван, но не выбирается', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(tariffs: [_offerTariff('v1', 'Утренний', appliesNow: false)]),
      tariffs: jsonEncode([
        {
          'tariffId': 't1',
          'tariffVersionId': 'v1',
          'name': 'Утренний',
          'tariffRuleVersionId': 'v1',
          'versionNumber': 1,
          'currencyCode': 'TJS',
          'pricePerHourMinorUnits': 1500,
          'minimumBillableMinutes': 0,
          'roundingIncrementMinutes': 1,
          'effectiveFromUtc': '2026-01-01T00:00:00Z',
          'appliesOnDaysMask': 0,
          'appliesFromMinuteOfDay': 480,
          'appliesToMinuteOfDay': 960,
          'appliesNow': false,
        },
      ]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.textContaining('Утренний'), findsOneWidget);
    expect(find.textContaining('08:00–16:00'), findsOneWidget);
    expect(find.textContaining('Сейчас недоступен'), findsOneWidget);

    // На экране есть и другие чипы (места, длительность) — берём именно тарифный.
    final chip = tester.widget<ChoiceChip>(
      find.ancestor(of: find.textContaining('Утренний'), matching: find.byType(ChoiceChip)),
    );
    expect(chip.onSelected, isNull);
  });

  // Код с монитора — доказательство, что человек стоит перед этой машиной. Раньше здесь уходил
  // идентификатор устройства, выбранный из списка, и занять ПК можно было не приходя в клуб.
  testWidgets('старт уходит с кодом, тарифом и временем', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01'), _seat(id: 's2', name: 'PC-02')]),
      start: ('{"session":{"seatId":"s2"}}', 200),
    );
    SitDownOutcome? closedWith;
    await tester.pumpWidget(harness(http, onClosed: (result) => closedWith = result));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    final started = http.bodies.firstWhere((body) => body.containsKey('seatingCode'));
    expect(started['seatingCode'], '482913');
    expect(started['tariffRuleVersionId'], 'v1');
    expect(started['durationMinutes'], 60);
    // Платное действие — ключ идемпотентности защищает от двойного списания.
    expect(started['idempotencyKey'], isA<String>());
    // Имя места подтверждает, что человек не ошибся монитором.
    expect(closedWith, isA<SessionStarted>().having((o) => o.seatName, 'seat', 'PC-02'));
  });

  // Код не подошёл — это не общий сбой: он истёк, набран с чужого экрана или с опечаткой, и
  // человеку надо сказать, куда смотреть.
  testWidgets('код, протухший пока выбирали, возвращает на ввод, а не оставляет тупик', (
    tester,
  ) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      start: ('{"error":"seating_code_invalid"}', 400),
    );
    SitDownOutcome? closedWith;
    await tester.pumpWidget(harness(http, onClosed: (o) => closedWith = o));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    expect(closedWith, isA<CodeExpired>());
  });

  testWidgets('до списания видно, за какой ПК и в каком зале садишься, и баланс', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('PC-01 · Зал A'), findsOneWidget);
    expect(find.textContaining('Доступно: 1'), findsOneWidget);
  });

  testWidgets('свой пакет предвыбран первым, и старт идёт по нему, а не за деньги', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(packages: [_package('p1', 'Ночь 5 часов', usable: 90)]),
      start: ('{"session":{"seatId":"s1"}}', 200),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.textContaining('Ночь 5 часов · Осталось 5 ч'), findsOneWidget);
    // До конца окна пакета — полтора часа: больше из него сейчас не взять.
    expect(find.text('1 ч 30 мин'), findsOneWidget);
    expect(find.text('2 ч'), findsNothing);

    await tester.tap(find.text('Начать на PC-01 по пакету'));
    await tester.pumpAndSettle();

    final started = http.bodies.single;
    expect(started['playerPackageId'], 'p1');
    expect(started['tariffRuleVersionId'], '');
    expect(started['durationMinutes'], 60);
  });

  testWidgets('пакет вне своих часов назван, но не выбирается', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(packages: [_package('p1', 'Ночь 5 часов', usable: 0)]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('Сейчас пакет не действует'), findsOneWidget);
    // Остаётся тариф за деньги.
    expect(find.textContaining('Начать на PC-01 за'), findsOneWidget);
  });

  testWidgets('на что не хватает денег — не нажать, и есть где пополнить', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: _offersJson(
        tariffs: [
          {
            ..._offerTariff('v1', 'VIP'),
            'options': [
              _option(60),
              {..._option(300), 'affordable': false, 'balanceAfter': _money(-35800)},
            ],
          },
        ],
      ),
    );
    await tester.pumpWidget(harness(http, canTopUp: true));
    await open(tester);

    final chip = tester.widget<ChoiceChip>(
      find.ancestor(of: find.text('5 ч · не хватает 358 с.'), matching: find.byType(ChoiceChip)),
    );
    expect(chip.onSelected, isNull);
    expect(find.text('Пополнить баланс'), findsOneWidget);
  });

  /// ПК показывает код, но к платформе не привязан — сам игрок этого не исправит. Общее
  /// «попробуйте ещё раз» отправляло его набирать те же цифры до бесконечности.
  testWidgets('непривязанный ПК зовёт администратора, а не повтор', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      start: ('{"error":"device_not_assigned"}', 404),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    expect(find.textContaining('позовите администратора'), findsOneWidget);
    expect(find.textContaining('Попробуйте ещё раз'), findsNothing);
  });

  testWidgets('нехватка денег названа своей причиной', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      start: ('{"error":"insufficient_balance"}', 409),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    expect(find.textContaining('не хватает денег'), findsOneWidget);
  });

  // Клуб увёл ПК на обслуживание: это не «место заняли», и сказать надо именно это.
  testWidgets('ПК на обслуживании назван своей причиной', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      start: ('{"error":"device_in_maintenance"}', 409),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    expect(find.textContaining('на обслуживании'), findsOneWidget);
    expect(find.textContaining('только что заняли'), findsNothing);
  });

  // Место могли занять за те секунды, что игрок выбирал: об этом надо сказать прямо.
  testWidgets('занятое за секунду до старта место просит выбрать другое', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      start: ('{"error":"seat_busy"}', 409),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    await tester.tap(find.textContaining('Начать на PC-01 за'));
    await tester.pumpAndSettle();

    expect(find.textContaining('только что заняли'), findsOneWidget);
  });

  testWidgets('когда мест нет, экран говорит что делать, а не молчит', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01', available: false, reason: 'session')]),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('Свободных мест нет'), findsOneWidget);
    expect(find.textContaining('стойке'), findsOneWidget);
    // Кнопки старта нет: нажимать её было бы не по чему.
    expect(find.textContaining('Начать на PC-01 за'), findsNothing);
  });

  // Выключенная кнопка без объяснения читается как поломка приложения.
  testWidgets('пока тариф не выбран, кнопка говорит чего ждёт', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      // Два тарифа — предвыбирать нечего, игрок должен выбрать сам.
      offers: _offersJson(
        tariffs: [_offerTariff('v1', 'Дневной'), _offerTariff('v2', 'Ночной', pricePerHour: 900)],
      ),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    // Код прочитан на первом шаге; без тарифа начинать нечего. Чего кнопка ждёт, сказано
    // строкой над ней — сама она по-прежнему называет действие.
    expect(find.text('Выберите тариф'), findsOneWidget);
    final start = tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Начать игру'));
    expect(start.onPressed, isNull);

    await tester.tap(find.text('Ночной'));
    await tester.pumpAndSettle();

    expect(find.text('Выберите тариф'), findsNothing);
  });

  testWidgets('сбой загрузки мест не выдаётся за пустой зал', (tester) async {
    final http = FakeHttpClient((_) => ('{"error":"boom"}', 500));
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('Не удалось загрузить места'), findsOneWidget);
    expect(find.text('Свободных мест нет'), findsNothing);
  });

  // Начавшему с телефона ПК войдёт сам: спрашивать ПИН-код на этом шаге не о чем.
  testWidgets('чужая бронь впритык: вместо цен сказано, на какое время ПК занят', (tester) async {
    final offers = jsonDecode(_offersJson()) as Map<String, dynamic>;
    for (final tariff in offers['tariffs'] as List<dynamic>) {
      (tariff as Map<String, dynamic>)['options'] = <dynamic>[];
    }
    offers['packages'] = <dynamic>[];
    offers['reservedFromUtc'] = '2026-10-01T05:00:00Z';
    offers['utcOffsetMinutes'] = 300;
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: jsonEncode(offers),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    expect(find.text('Этот ПК забронирован на 10:00. Выберите другой.'), findsOneWidget);
    expect(find.textContaining('ПИН'), findsNothing);
    // Начинать нечего: выключенная кнопка под отказом звала бы нажимать ещё.
    expect(find.text('Начать игру'), findsOneWidget, reason: 'только заголовок экрана');
  });

  // Свой пакет ещё помещается, а тарифы — нет: это не «не хватает денег».
  testWidgets('бронь срезала все цены тарифа: выбранный тариф не жалуется на деньги', (
    tester,
  ) async {
    final offers =
        jsonDecode(
              _offersJson(
                tariffs: [_offerTariff('v1', 'Дневной', minutes: const [])],
                packages: [_package('p1', 'Пакет 5 часов', usable: 30)],
              ),
            )
            as Map<String, dynamic>;
    offers['reservedFromUtc'] = '2026-10-01T05:00:00Z';
    offers['utcOffsetMinutes'] = 300;
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
      offers: jsonEncode(offers),
    );
    await tester.pumpWidget(harness(http));
    await open(tester);

    await tester.tap(find.widgetWithText(ChoiceChip, 'Дневной'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Не хватает'), findsNothing);
    expect(find.text('Длительность'), findsNothing);
    expect(find.textContaining('С 10:00 этот ПК забронирован'), findsNWidgets(2));
  });

  // Выбирать на телефоне не обязательно: тот же прайс есть на экране ПК, и кому-то удобнее
  // решать, уже сев. Тогда телефон только впускает — это решает первый шаг.
  testWidgets('время можно выбрать на самом ПК', (tester) async {
    final http = _serve(
      seats: jsonEncode([_seat(id: 's1', name: 'PC-01')]),
    );
    SitDownOutcome? closedWith;
    await tester.pumpWidget(harness(http, onClosed: (result) => closedWith = result));
    await open(tester);

    await tester.tap(find.text('Выбрать время на экране ПК'));
    await tester.pumpAndSettle();

    expect(closedWith, isA<ChooseOnPc>());
    expect(http.paths, isNot(contains('/api/me/sessions/start')));
  });
}
