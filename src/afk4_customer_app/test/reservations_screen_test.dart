import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/l10n/app_localizations.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/reservations/reservations_screen.dart';

import 'support/fake_http.dart';

final _now = DateTime(2026, 8, 12, 12, 0, 0);

Map<String, dynamic> _reservation({
  String id = 'r1',
  String? seat = 'PC-07',
  String state = 'confirmed',
  String? groupId,
  int? costMinorUnits,
  Duration? respondIn,
}) => {
  'reservationId': id,
  'seatId': 'seat-1',
  'seatName': seat,
  'startsAtUtc': _now.add(const Duration(days: 1)).toUtc().toIso8601String(),
  'endsAtUtc': _now.add(const Duration(days: 1, hours: 2)).toUtc().toIso8601String(),
  'state': state,
  'note': null,
  'reservationGroupId': groupId,
  'estimatedCostMinorUnits': costMinorUnits,
  'currencyCode': costMinorUnits == null ? null : 'TJS',
  'respondByUtc': respondIn == null ? null : _now.add(respondIn).toUtc().toIso8601String(),
};

/// Компания: несколько мест с общим идентификатором группы, как их отдаёт сервер.
String _companyJson({int seats = 3, String state = 'confirmed', int perSeat = 1500}) => jsonEncode([
  for (var index = 0; index < seats; index++)
    _reservation(
      id: 'g$index',
      seat: null,
      state: state,
      groupId: 'group-1',
      costMinorUnits: perSeat,
    ),
]);

Widget harness(FakeHttpClient http, {bool phoneVerified = true, bool active = true}) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: ReservationsScreen(
    api: PlayerApiClient(baseUrl: 'https://api', httpClient: http),
    phoneVerified: phoneVerified,
    active: active,
    clock: () => _now,
  ),
);

FakeHttpClient _serve(String list, {(String, int)? onWrite}) =>
    FakeHttpClient((request) => request.method == 'GET' ? (list, 200) : (onWrite ?? (list, 200)));

/// Клуб с заполненными часами и своим поясом: профиль называет зал, правила — часы и смещение.
FakeHttpClient _club({required int offset, String list = '[]', (String, int)? onWrite}) =>
    FakeHttpClient((request) {
      final path = request.url.path;
      if (request.method != 'GET') return onWrite ?? (list, 200);
      if (path.endsWith('/profile')) {
        return (
          jsonEncode({
            'playerAccountId': 'p1',
            'displayName': 'Иван',
            'phoneNumber': '+992900000000',
            'phoneVerified': true,
            'preferredLocale': 'ru',
            'marketingOptIn': false,
            'homeBranchId': 'b1',
          }),
          200,
        );
      }
      if (path.endsWith('/booking-rules')) {
        return (
          jsonEncode({
            'branchId': 'b1',
            'acceptanceMode': 'auto',
            'respondWithinMinutes': 15,
            'prepaymentRequired': false,
            'activeReservations': 0,
            'maxActiveReservations': null,
            'holdSeatAfterStartMinutes': 20,
            'workingHours': [
              for (var day = 1; day <= 7; day++)
                {'dayOfWeek': day, 'isClosed': false, 'openTime': '10:00', 'closeTime': '22:00'},
            ],
            'utcOffsetMinutes': offset,
          }),
          200,
        );
      }
      if (path.endsWith('/tariffs')) return ('[]', 200);
      return (list, 200);
    });

/// Кнопка подтверждения системного диалога. Пишется по-разному в зависимости от языка
/// («ОК» кириллицей на русском), поэтому ищется по обоим написаниям.
final confirmButton = find.byWidgetPredicate(
  (widget) => widget is Text && (widget.data == 'OK' || widget.data == 'ОК'),
);

/// Открывает лист новой брони: форма живёт там, а раздел начинается со списка.
Future<void> openForm(WidgetTester tester) async {
  await tester.tap(find.byType(FloatingActionButton));
  await tester.pumpAndSettle();
}

/// Кнопка подтверждения внутри листа — у неё то же слово, что и у кнопки открытия.
final submitButton = find.widgetWithText(FilledButton, 'Забронировать');

/// Проходит оба системных диалога, соглашаясь с предложенными значениями.
Future<void> pickDateTime(WidgetTester tester, String fieldLabel) async {
  await tester.tap(find.text(fieldLabel));
  await tester.pumpAndSettle();
  await tester.tap(confirmButton);
  await tester.pumpAndSettle();
  await tester.tap(confirmButton);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('бронь показывает место, время и состояние', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
    expect(find.text('Подтверждена'), findsOneWidget);
  });

  testWidgets('бронь без назначенного места говорит об этом', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation(seat: null)]))));
    await tester.pumpAndSettle();

    expect(find.text('Без места'), findsOneWidget);
  });

  testWidgets('пустой список говорит «броней пока нет»', (tester) async {
    await tester.pumpWidget(harness(_serve('[]')));
    await tester.pumpAndSettle();

    expect(find.text('Броней пока нет'), findsOneWidget);
  });

  // «Броней нет» и «мы их не увидели» — разные новости: на первой игрок спокойно уйдёт
  // мимо собственной брони.
  testWidgets('сбой загрузки не выдаётся за отсутствие броней', (tester) async {
    var attempt = 0;
    final http = FakeHttpClient(
      (_) => ++attempt == 1 ? ('{"error":"boom"}', 500) : (jsonEncode([_reservation()]), 200),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    expect(find.text('Броней пока нет'), findsNothing);
    expect(find.text('Не удалось загрузить брони.'), findsOneWidget);

    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
  });

  testWidgets('список броней обновляется потягиванием вниз', (tester) async {
    final http = _serve(jsonEncode([_reservation()]));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();
    final before = http.requests.where((r) => r.method == 'GET').length;

    await tester.fling(find.byType(RefreshIndicator), const Offset(0, 300), 1000);
    await tester.pumpAndSettle();

    expect(http.requests.where((r) => r.method == 'GET').length, greaterThan(before));
  });

  // Бронь на завтра важнее знать днём недели, чем датой: «12 авг.» заставляет считать.
  testWidgets('время брони называет соседний день словом', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    expect(find.textContaining('Завтра'), findsOneWidget);
  });

  // Подтверждать номер в клубе нечем: клубного подтверждения больше нет, номер подтверждается
  // при входе в аккаунт AFK4.
  testWidgets('неподтверждённый телефон не открывает бронирование', (tester) async {
    await tester.pumpWidget(harness(_serve('[]'), phoneVerified: false));
    await tester.pumpAndSettle();

    expect(find.text('Забронировать'), findsNothing);
    expect(find.text('Подтвердить номер'), findsNothing);
  });

  // Раздел открывают, чтобы посмотреть свои брони: развёрнутая форма занимала первый экран
  // у всех, включая тех, кто бронировать не собирался.
  testWidgets('раздел начинается со списка, а форма ждёт за кнопкой', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
    expect(find.text('Начало'), findsNothing);

    await openForm(tester);
    expect(find.text('Новая бронь'), findsOneWidget);
    expect(find.text('Начало'), findsOneWidget);
  });

  // В киберклубе выбор машины — половина смысла брони, и молчать о том, что место назначает
  // клуб, значит оставить игрока в неведении.
  testWidgets('форма говорит, кто назначает место', (tester) async {
    await tester.pumpWidget(harness(_serve('[]')));
    await tester.pumpAndSettle();
    await openForm(tester);

    expect(find.textContaining('Место назначит администратор клуба'), findsOneWidget);
  });

  // Пустое «Начало» только готовило отказ: ближайший час стоит сразу, и бронь уходит без диалогов.
  testWidgets('начало стоит сразу: ближайший целый час', (tester) async {
    final http = _serve('[]', onWrite: (jsonEncode(_reservation()), 200));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    expect(find.text('Не выбрано'), findsNothing);
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(
      DateTime.parse(http.bodies.single['startsAtUtc'] as String),
      DateTime(2026, 8, 12, 13).toUtc(),
    );
  });

  // Часы работы и предложенное начало — по часам клуба, какой бы пояс ни стоял на телефоне.
  testWidgets('начало и часы считаются по поясу филиала', (tester) async {
    final http = _club(offset: 300, onWrite: (jsonEncode(_reservation()), 200));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    expect(find.text('Часы клуба в этот день: 10:00–22:00'), findsOneWidget);
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    // Ближайший целый час по клубу (UTC+5), когда он открыт.
    final sent = DateTime.parse(http.bodies.single['startsAtUtc'] as String);
    final wall = sent.add(const Duration(hours: 5));
    expect(wall.minute, 0);
    expect(wall.hour, inInclusiveRange(10, 21));
    expect(sent.isAfter(_now.toUtc()), isTrue);
    expect(sent.difference(_now.toUtc()), lessThan(const Duration(hours: 24)));
  });

  // Лист переноса называет часы и не отдаёт закрытое время.
  testWidgets('перенос показывает часы работы клуба', (tester) async {
    await tester.pumpWidget(harness(_club(offset: 300, list: jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Перенести'));
    await tester.pumpAndSettle();

    expect(find.text('Часы клуба в этот день: 10:00–22:00'), findsOneWidget);
  });

  // Залы сети работают по разным часам: перенос сверяется с залом брони, а не с домашним.
  testWidgets('перенос брони в другом зале берёт часы этого зала', (tester) async {
    final club = _club(
      offset: 300,
      list: jsonEncode([
        {..._reservation(), 'branchId': 'b2'},
      ]),
    );
    await tester.pumpWidget(harness(club));
    await tester.pumpAndSettle();

    final asked = club.requests.map((r) => r.url.path).where((p) => p.endsWith('/booking-rules'));
    expect(asked, ['/api/me/branches/b2/booking-rules']);
  });

  testWidgets('выбранное время уходит на сервер в UTC', (tester) async {
    final http = _serve('[]', onWrite: (jsonEncode(_reservation()), 200));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(http.bodies, hasLength(1));
    expect(http.bodies.single['startsAtUtc'], endsWith('Z'));
    expect(http.bodies.single['endsAtUtc'], endsWith('Z'));
    expect(find.text('Бронь создана'), findsOneWidget);
  });

  // В киберклуб ходят компанией, и это ровно один шаг в форме — счётчик мест.
  testWidgets('несколько мест уходят одной групповой бронью', (tester) async {
    final http = _serve(
      '[]',
      onWrite: (
        jsonEncode({
          'reservationGroupId': 'group-1',
          'reservations': [_reservation(id: 'g0', seat: null, groupId: 'group-1')],
          'totalEstimatedCostMinorUnits': 4500,
          'currencyCode': 'TJS',
        }),
        200,
      ),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    // Время выбирается первым: счётчик мест стоит ниже, и после него поля уезжают за край
    // невысокого экрана — как и у настоящего игрока, до них надо прокрутить.
    await pickDateTime(tester, 'Начало');
    await tester.tap(find.byTooltip('Больше мест'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Больше мест'));
    await tester.pumpAndSettle();
    expect(find.text('3'), findsOneWidget);
    expect(find.text('Бронь на компанию'), findsOneWidget);

    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    final writes = http.requests.where((r) => r.method == 'POST').toList();
    expect(writes.single.url.path, '/api/me/reservations/group');
    expect(http.bodies.single['seatCount'], 3);
  });

  // Одно место — обычная бронь: групповой маршрут для одиночки был бы лишней сущностью.
  testWidgets('одно место уходит обычной бронью, а не группой', (tester) async {
    final http = _serve('[]', onWrite: (jsonEncode(_reservation()), 200));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    expect(find.text('Бронь на одного'), findsOneWidget);
    await pickDateTime(tester, 'Начало');
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    final writes = http.requests.where((r) => r.method == 'POST').toList();
    expect(writes.single.url.path, '/api/me/reservations');
  });

  /// Бронь замораживает деньги. Ответ мог потеряться уже после этого: повтор той же попытки
  /// обязан нести тот же ключ, иначе на кошельке окажется заморожено вдвое.
  testWidgets('повтор брони после сбоя идёт с прежним ключом', (tester) async {
    final http = _serve('[]', onWrite: ('{"error":"server_down"}', 500));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(submitButton);
    await tester.pumpAndSettle();
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    final keys = http.bodies.map((body) => body['idempotencyKey']).toList();
    expect(keys, hasLength(2));
    expect(keys.first, isNotNull);
    expect(keys.first, keys.last);
  });

  // Границу видно кнопкой, а не отказом после нажатия.
  testWidgets('меньше одного места не выбрать', (tester) async {
    await tester.pumpWidget(harness(_serve('[]')));
    await tester.pumpAndSettle();

    await openForm(tester);

    // Проверяется исход, а не форма дерева виджетов: нажатие на «минус» на одном месте не
    // должно ни уменьшать счёт, ни ронять экран.
    await tester.tap(find.byTooltip('Меньше мест'), warnIfMissed: false);
    await tester.pumpAndSettle();

    expect(find.text('1'), findsOneWidget);
    expect(find.text('0'), findsNothing);
    expect(find.text('Бронь на одного'), findsOneWidget);
  });

  // Денег не хватило на всю компанию — говорим именно это, а не «пополните кошелёк»:
  // выход отсюда ещё и в том, чтобы взять меньше мест.
  testWidgets('нехватка денег на компанию названа своей причиной', (tester) async {
    await tester.pumpWidget(
      harness(_serve('[]', onWrite: ('{"error":"insufficient_funds"}', 409))),
    );
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(find.byTooltip('Больше мест'));
    await tester.pumpAndSettle();
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(find.textContaining('на всю компанию'), findsOneWidget);
  });

  // Зал полон — это не «время занято»: время свободно, кончились машины. Выход отсюда другой,
  // и назвать его надо словами.
  testWidgets('заполненный зал объясняется машинами, а не занятым временем', (tester) async {
    await tester.pumpWidget(
      harness(_serve('[]', onWrite: ('{"error":"no_seats_available"}', 409))),
    );
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(find.textContaining('свободных ПК'), findsOneWidget);
    expect(find.text('Это время уже занято'), findsNothing);
  });

  // Компании добавляется выход, которого у одиночной брони нет: взять меньше мест.
  testWidgets('компании, которая не влезла, предлагают взять меньше мест', (tester) async {
    await tester.pumpWidget(
      harness(_serve('[]', onWrite: ('{"error":"no_seats_available"}', 409))),
    );
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(find.byTooltip('Больше мест'));
    await tester.pumpAndSettle();
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(find.textContaining('меньше мест'), findsOneWidget);
  });

  // 409 — не сбой, а «время уже занято». Общая «не удалось создать» тут врёт про причину.
  testWidgets('занятое время объясняется занятостью, а не общей ошибкой', (tester) async {
    await tester.pumpWidget(harness(_serve('[]', onWrite: ('{"error":"taken"}', 409))));
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    expect(find.text('Это время уже занято'), findsOneWidget);
    expect(find.text('Не удалось создать бронь'), findsNothing);
  });

  testWidgets('отмена спрашивает подтверждение и без него ничего не шлёт', (tester) async {
    final http = _serve(jsonEncode([_reservation()]));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();
    expect(find.text('Отменить бронь?'), findsOneWidget);

    await tester.tap(find.text('Оставить'));
    await tester.pumpAndSettle();

    expect(http.requests.where((r) => r.method == 'DELETE'), isEmpty);
  });

  // Пара «Отменить» / «Назад» читалась как два способа закрыть диалог: игрок, выходивший из
  // него, с равной вероятностью отменял свою бронь.
  testWidgets('обе кнопки диалога называют своё действие целиком', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(TextButton, 'Оставить'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Отменить бронь'), findsOneWidget);
    expect(find.widgetWithText(TextButton, '← Назад'), findsNothing);
  });

  // При двух бронях безымянный вопрос «Отменить бронь?» не говорит, какую именно.
  testWidgets('диалог называет отменяемую бронь', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation()]))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();

    expect(
      find.descendant(of: find.byType(AlertDialog), matching: find.textContaining('PC-07')),
      findsOneWidget,
    );
  });

  testWidgets('подтверждённая отмена уходит на сервер', (tester) async {
    final http = _serve(
      jsonEncode([_reservation()]),
      onWrite: (jsonEncode(_reservation(state: 'cancelled')), 200),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Отменить бронь'));
    await tester.pumpAndSettle();

    expect(http.requests.where((r) => r.method == 'DELETE'), hasLength(1));
    expect(find.text('Бронь отменена'), findsOneWidget);
  });

  testWidgets('у отменённой брони отменять нечего', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation(state: 'cancelled')]))));
    await tester.pumpAndSettle();

    expect(find.text('Отменена'), findsOneWidget);
    expect(find.text('Отменить'), findsNothing);
  });

  // Четыре брони с общим идентификатором — это одна компания, а не четыре одинаковые карточки:
  // из четырёх строк подряд игрок не поймёт, четыре у него брони или одна на четверых.
  testWidgets('компания показывается одной карточкой с числом мест', (tester) async {
    await tester.pumpWidget(harness(_serve(_companyJson(seats: 3))));
    await tester.pumpAndSettle();

    expect(find.text('3 места'), findsOneWidget);
    expect(find.text('Без места'), findsNothing);
    // Сумма по всей компании: 3 × 15,00.
    expect(find.textContaining('45'), findsOneWidget);
  });

  testWidgets('отменённые места компании не идут в счёт', (tester) async {
    final list = jsonEncode([
      _reservation(id: 'g0', seat: null, groupId: 'group-1', costMinorUnits: 1500),
      _reservation(id: 'g1', seat: null, groupId: 'group-1', costMinorUnits: 1500),
      _reservation(
        id: 'g2',
        seat: null,
        state: 'cancelled',
        groupId: 'group-1',
        costMinorUnits: 1500,
      ),
    ]);
    await tester.pumpWidget(harness(_serve(list)));
    await tester.pumpAndSettle();

    expect(find.text('2 места'), findsOneWidget);
    expect(find.textContaining('30'), findsOneWidget);
  });

  // Отмена компании — одно действие с одним исходом: четыре отдельных запроса это четыре
  // шанса оборваться на полпути и оставить часть денег замороженной.
  testWidgets('компания отменяется одним запросом к группе', (tester) async {
    final http = _serve(_companyJson(seats: 3));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить всю компанию'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Отменить бронь'));
    await tester.pumpAndSettle();

    final deletes = http.requests.where((r) => r.method == 'DELETE').toList();
    expect(deletes, hasLength(1));
    expect(deletes.single.url.path, '/api/me/reservations/group/group-1');
  });

  testWidgets('одиночная бронь по-прежнему отменяется по себе', (tester) async {
    final http = _serve(jsonEncode([_reservation()]));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Отменить бронь'));
    await tester.pumpAndSettle();

    final deletes = http.requests.where((r) => r.method == 'DELETE').toList();
    expect(deletes.single.url.path, '/api/me/reservations/r1');
  });

  testWidgets('незнакомое состояние показывается как есть, а не выдумывается', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation(state: 'teleported')]))));
    await tester.pumpAndSettle();

    expect(find.text('teleported'), findsOneWidget);
  });

  // Отказ клуба без причины — это исчезнувшая бронь: человек видит, что её нет, и не понимает
  // почему. Причина и судьба денег важнее самого факта отказа.
  testWidgets('отказ клуба показывает причину и судьбу денег', (tester) async {
    await tester.pumpWidget(
      harness(
        _serve(
          jsonEncode([
            _reservation(state: 'rejected')
              ..['rejectReasonCode'] = 'maintenance'
              ..['rejectReasonNote'] = 'Меняем проводку в зале',
          ]),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Клуб отказал'), findsOneWidget);
    expect(find.text('Зал закрыт на техработы'), findsOneWidget);
    expect(find.text('Меняем проводку в зале'), findsOneWidget);
    expect(find.text('Деньги вернулись целиком.'), findsOneWidget);
  });

  // «Не приехал» перестал быть незнакомым состоянием: у него своя подпись. Показывать человеку
  // сырое no_show значит требовать от него читать по-английски внутренности сервера.
  testWidgets('неявка называется словами, а не кодом состояния', (tester) async {
    await tester.pumpWidget(harness(_serve(jsonEncode([_reservation(state: 'no_show')]))));
    await tester.pumpAndSettle();

    expect(find.text('Вы не приехали'), findsOneWidget);
    expect(find.text('no_show'), findsNothing);
  });

  group('проверка времени до отправки', () {
    late L l;

    Future<void> load(WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ru'),
          localizationsDelegates: appLocalizationsDelegates,
          supportedLocales: appSupportedLocales,
          home: Builder(
            builder: (context) {
              l = L.of(context);
              return const SizedBox.shrink();
            },
          ),
        ),
      );
    }

    testWidgets('начало в прошлом отклоняется с понятной причиной', (tester) async {
      await load(tester);
      final problem = reservationTimeProblem(
        l,
        _now.subtract(const Duration(hours: 1)),
        _now.add(const Duration(hours: 1)),
        now: _now,
      );

      expect(problem, 'Начало должно быть в будущем');
    });

    testWidgets('конец раньше начала отклоняется с понятной причиной', (tester) async {
      await load(tester);
      final problem = reservationTimeProblem(
        l,
        _now.add(const Duration(hours: 3)),
        _now.add(const Duration(hours: 1)),
        now: _now,
      );

      expect(problem, 'Конец должен быть позже начала');
    });

    testWidgets('корректный промежуток проходит', (tester) async {
      await load(tester);
      final problem = reservationTimeProblem(
        l,
        _now.add(const Duration(hours: 1)),
        _now.add(const Duration(hours: 3)),
        now: _now,
      );

      expect(problem, isNull);
    });
  });

  // Заявка, которую смотрит администратор, больше не висит без срока: клуб обязан ответить,
  // а молчание снимает её и возвращает деньги. Игрок должен видеть и срок, и остаток времени.
  testWidgets('у заявки в ожидании идёт обратный отсчёт ответа клуба', (tester) async {
    final list = jsonEncode([
      _reservation(state: 'pending', respondIn: const Duration(minutes: 12)),
    ]);
    await tester.pumpWidget(harness(_serve(list)));
    await tester.pumpAndSettle();

    expect(find.textContaining('Клуб ответит до'), findsOneWidget);
    expect(find.textContaining('осталось 12 мин'), findsOneWidget);
  });

  // Срок вышел — это не отказ и не потеря денег, и молчать об этом хуже всего.
  testWidgets('истёкший срок ответа объясняет, что будет дальше', (tester) async {
    final list = jsonEncode([
      _reservation(state: 'pending', respondIn: const Duration(minutes: -1)),
    ]);
    await tester.pumpWidget(harness(_serve(list)));
    await tester.pumpAndSettle();

    expect(find.text('Клуб не ответил вовремя: заявка снимется, деньги вернутся.'), findsOneWidget);
  });

  // У подтверждённой брони отвечать больше не на что: отсчёт там был бы обещанием из воздуха.
  testWidgets('подтверждённая бронь отсчёта не показывает', (tester) async {
    final list = jsonEncode([
      _reservation(state: 'confirmed', respondIn: const Duration(minutes: 12)),
    ]);
    await tester.pumpWidget(harness(_serve(list)));
    await tester.pumpAndSettle();

    expect(find.textContaining('Клуб ответит до'), findsNothing);
  });

  // Счёта в клубе ещё нет — значит и броней нет. Это пустой раздел, а не сбой загрузки.
  testWidgets('клуб без счёта показывает пустой раздел, а не ошибку', (tester) async {
    await tester.pumpWidget(harness(FakeHttpClient((_) => ('{"error":"club_not_selected"}', 409))));
    await tester.pumpAndSettle();

    expect(find.text('Броней пока нет'), findsOneWidget);
    expect(find.text('Не удалось загрузить брони.'), findsNothing);
  });

  // Переносили отменой и повторной бронью: место на те секунды, что человек ищет новое время,
  // уходило в общий доступ, а предоплата возвращалась и замораживалась заново.
  testWidgets('бронь переносится на новое время', (tester) async {
    late final FakeHttpClient http;
    http = FakeHttpClient(
      (request) => request.method == 'PATCH'
          ? (jsonEncode(_reservation()), 200)
          : (jsonEncode([_reservation()]), 200),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Перенести'));
    await tester.pumpAndSettle();
    expect(find.text('Перенести бронь'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, 'Перенести'));
    await tester.pumpAndSettle();

    final sent = http.requests.where((r) => r.method == 'PATCH').toList();
    expect(sent, hasLength(1));
    expect(sent.single.url.path, '/api/me/reservations/r1');
    expect(http.bodies.last.containsKey('startsAtUtc'), isTrue);
    // Длительности в запросе нет: «перенести» отвечает на вопрос «когда», а не «как теперь».
    expect(http.bodies.last.containsKey('durationMinutes'), isFalse);
  });

  // Занятый слот — не поломка, а «выберите другое время»: это разные надписи.
  testWidgets('занятое время названо занятым, а не ошибкой', (tester) async {
    final http = FakeHttpClient(
      (request) => request.method == 'PATCH'
          ? (jsonEncode({'error': 'seat_taken'}), 409)
          : (jsonEncode([_reservation()]), 200),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Перенести'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Перенести'));
    await tester.pumpAndSettle();

    expect(find.text('На это время место занято. Выберите другое.'), findsOneWidget);
  });

  // У компании несколько мест, и перенос половины разделил бы её на две брони — это другое
  /// Раздел про ожидание чужого ответа: вернувшись в него, игрок обязан увидеть решение клуба,
  /// а не список, прочитанный полчаса назад.
  testWidgets('возвращение в раздел перечитывает ответ клуба', (tester) async {
    var state = 'pending';
    final http = FakeHttpClient((_) => (jsonEncode([_reservation(state: state)]), 200));

    await tester.pumpWidget(harness(http, active: false));
    await tester.pumpAndSettle();
    expect(find.textContaining('Ожидает подтверждения'), findsOneWidget);

    state = 'confirmed';
    await tester.pumpWidget(harness(http, active: true));
    await tester.pumpAndSettle();

    expect(find.textContaining('Подтверждена'), findsOneWidget);
  });

  /// Отмена ключа идемпотентности не несёт: второе нажатие уходит на сервер отдельной
  /// командой, а для компании это второй возврат денег в очереди.
  testWidgets('отмена не уходит на сервер дважды от двойного нажатия', (tester) async {
    var cancels = 0;
    final http = FakeHttpClient((request) {
      if (request.method == 'DELETE') {
        cancels++;
        return ('{}', 204);
      }
      return (jsonEncode([_reservation()]), 200);
    }, delay: const Duration(milliseconds: 80));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Отменить'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Отменить бронь'));
    await tester.pump();

    // Ответа ещё нет — кнопка не нажимается, и повторного запроса не случается.
    await tester.tap(find.text('Отменить'), warnIfMissed: false);
    await tester.pumpAndSettle();

    expect(cancels, 1);
  });

  /// Бронь, которую уже отменили или чьё время началось, перенести нельзя — «попробуйте ещё
  /// раз» звало бы жать кнопку, которая не сработает никогда.
  testWidgets('бронь, которую уже не перенести, названа своими словами', (tester) async {
    final http = FakeHttpClient(
      (request) => request.method == 'PATCH' ? ('{}', 404) : (jsonEncode([_reservation()]), 200),
    );
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Перенести'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Перенести'));
    await tester.pumpAndSettle();

    expect(find.textContaining('уже не перенести'), findsOneWidget);
  });

  // решение, а не та же кнопка.
  testWidgets('у брони на компанию кнопки переноса нет', (tester) async {
    await tester.pumpWidget(harness(_serve(_companyJson())));
    await tester.pumpAndSettle();

    expect(find.text('Перенести'), findsNothing);
  });

  /// В кошельке лежит один общий «придержано», а в списке были карточки без чисел: какая бронь
  /// держит сколько — восстановить нечем. Сумму видели только компании.
  testWidgets('живая бронь называет, сколько денег держит', (tester) async {
    await tester.pumpWidget(
      harness(_serve(jsonEncode([_reservation(state: 'confirmed', costMinorUnits: 24000)]))),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('придержано под бронь'), findsOneWidget);
    expect(find.textContaining('240'), findsOneWidget);
  });

  // Отыгранная бронь ничего не держит: там сумма — просто цена вечера.
  testWidgets('у законченной брони сумма не выдаётся за заморозку', (tester) async {
    await tester.pumpWidget(
      harness(_serve(jsonEncode([_reservation(state: 'seated', costMinorUnits: 24000)]))),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('придержано'), findsNothing);
    expect(find.textContaining('240'), findsOneWidget);
  });

  /// «Деньги вернулись целиком» без единого слова о причине выглядит капризом клуба: код
  /// «другое» текста не имеет, а примечание администратор пишет не всегда.
  testWidgets('отказ без причины говорит, что причины нет', (tester) async {
    await tester.pumpWidget(
      harness(
        _serve(jsonEncode([_reservation(state: 'rejected')..['rejectReasonCode'] = 'other'])),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Клуб не назвал причину'), findsOneWidget);
  });

  /// «Сегодня с 19 до 22» человек держит в голове как «в 19 на три часа». Раньше форма просила
  /// два полных выбора даты со временем — четыре системных диалога на одну бронь.
  testWidgets('конец брони считается из длительности, а не выбирается вторым диалогом', (
    tester,
  ) async {
    final http = _serve('[]', onWrite: (jsonEncode(_reservation()), 200));
    await tester.pumpWidget(harness(http));
    await tester.pumpAndSettle();

    await openForm(tester);
    await pickDateTime(tester, 'Начало');
    await tester.tap(find.widgetWithText(ChoiceChip, '3 ч'));
    await tester.pumpAndSettle();
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    final body = http.bodies.last;
    final starts = DateTime.parse(body['startsAtUtc'] as String);
    final ends = DateTime.parse(body['endsAtUtc'] as String);
    expect(ends.difference(starts), const Duration(hours: 3));
  });

  // Отыграл и ушёл: сервер помечает бронь сыгранной, и «Вы за местом» ей больше не идёт.
  testWidgets('сыгранная бронь не говорит, что игрок за местом', (tester) async {
    final played = {..._reservation(state: 'seated'), 'played': true};
    await tester.pumpWidget(harness(_serve(jsonEncode([played]))));
    await tester.pumpAndSettle();

    expect(find.text('Сыграна'), findsOneWidget);
    expect(find.text('Вы за местом'), findsNothing);
  });
}
