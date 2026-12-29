import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/wallet/top_up_sheet.dart';
import 'package:afk4_customer_app/wallet/wallet_screen.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';

import 'support/fake_http.dart';

final _now = DateTime.utc(2026, 8, 12, 12, 0, 0);

Map<String, dynamic> _visit({
  String id = 's1',
  String seat = 'PC-07',
  bool hasReceipt = true,
  int total = 4500,
}) => {
  'sessionId': id,
  'seatId': 'seat-1',
  'seatName': seat,
  'startedAtUtc': _now.subtract(const Duration(hours: 3)).toIso8601String(),
  'endedAtUtc': _now.subtract(const Duration(minutes: 30)).toIso8601String(),
  'timeChargeMinorUnits': total,
  'posTotalMinorUnits': 0,
  'grandTotalMinorUnits': total,
  'currencyCode': 'TJS',
  'hasReceipt': hasReceipt,
};

Map<String, dynamic> _purchase({String id = 'p1', int total = 1500}) => {
  'posSaleId': id,
  'createdAtUtc': _now.subtract(const Duration(days: 1)).toIso8601String(),
  'totalMinorUnits': total,
  'currencyCode': 'TJS',
  'lines': [
    {
      'productName': 'Кола',
      'quantity': 2,
      'unitPriceMinorUnits': 750,
      'lineTotalMinorUnits': total,
    },
  ],
};

String _page(List<Map<String, dynamic>> items, {String? next}) =>
    jsonEncode({'items': items, 'nextCursor': next});

Widget harness(PlayerApiClient api, {bool active = true}) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: WalletScreen(
    api: api,
    phoneVerified: true,
    features: const ['online_topup'],
    active: active,
    clock: () => _now,
  ),
);

PlayerApiClient clientWith(FakeHttpClient inner) =>
    PlayerApiClient(baseUrl: 'https://api', httpClient: inner);

String _dashboard({int wallet = 120050, int held = 0, int debt = 0}) => jsonEncode({
  'walletBalance': {'currencyCode': 'TJS', 'minorUnits': wallet},
  'heldBalance': {'currencyCode': 'TJS', 'minorUnits': held},
  'debtBalance': {'currencyCode': 'TJS', 'minorUnits': debt},
  'activeSession': null,
});

FakeHttpClient _serve({
  String? visits,
  String? purchases,
  String? receipt,
  String? dashboard,
  String? ledger,
}) => FakeHttpClient((request) {
  final path = request.url.path;
  if (path.endsWith('/receipt')) {
    return (receipt ?? '{"error":"missing"}', receipt == null ? 404 : 200);
  }
  if (path == '/api/me/dashboard') return (dashboard ?? _dashboard(), 200);
  if (path == '/api/me/visits') return (visits ?? _page([]), 200);
  if (path == '/api/me/purchases') return (purchases ?? _page([]), 200);
  if (path == '/api/me/wallet/ledger') return (ledger ?? _page([]), 200);
  return ('[]', 200);
});

void main() {
  // Заявку приняли на стойке, пока игрок был на другой вкладке: остаток обновлялся, а плашка
  // «ждёт зачисления» оставалась до перезапуска приложения.
  testWidgets('вернувшись в раздел, кошелёк перечитывает и заявки', (tester) async {
    var paid = false;
    final api = clientWith(
      FakeHttpClient((request) {
        final path = request.url.path;
        if (path.endsWith('/top-up-intents')) {
          return (
            jsonEncode([
              {
                'paymentIntentId': 'i1',
                'amountMinorUnits': 10000,
                'currencyCode': 'TJS',
                'state': paid ? 'fulfilled' : 'pending',
                'purpose': 'wallet_topup',
                'method': 'cash',
                'createdAtUtc': _now.toIso8601String(),
                'fulfilledAtUtc': null,
                'isExpired': false,
              },
            ]),
            200,
          );
        }
        if (path.endsWith('/dashboard')) return (_dashboard(wallet: paid ? 10000 : 0), 200);
        return (_page(const []), 200);
      }),
    );
    await tester.pumpWidget(harness(api));
    await tester.pumpAndSettle();
    expect(find.textContaining('ждёт зачисления'), findsOneWidget);

    paid = true;
    await tester.pumpWidget(harness(api, active: false));
    await tester.pumpWidget(harness(api));
    await tester.pumpAndSettle();

    expect(find.textContaining('ждёт зачисления'), findsNothing);
  });

  // Деньги и их движение — один вопрос игрока, поэтому и раздел один: остаток сверху,
  // визиты и покупки под ним.
  testWidgets('остаток стоит над списками трат', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(visits: _page([_visit()])))));
    await tester.pumpAndSettle();

    expect(find.text('Доступно'), findsOneWidget);
    expect(find.textContaining('200,5'), findsOneWidget);
    expect(
      tester.getTopLeft(find.textContaining('200,5')).dy,
      lessThan(tester.getTopLeft(find.text('PC-07')).dy),
    );
  });

  testWidgets('пополнение доступно прямо из раздела', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve())));
    await tester.pumpAndSettle();

    expect(find.text('Пополнить баланс'), findsOneWidget);
  });

  // Сбой сети на балансе не должен уносить с собой списки: у них своя загрузка и свои
  // сообщения об ошибке.
  /// Разделы живут в одной стопке и не пересоздаются. Без этого кошелёк показывал остаток,
  /// прочитанный при запуске: человек платил онлайн, деньги приходили, а цифра оставалась
  /// вчерашней — и два экрана одного приложения расходились в главном числе.
  testWidgets('возвращение в раздел перечитывает остаток', (tester) async {
    var balance = 120050;
    final http = FakeHttpClient((request) {
      if (request.url.path == '/api/me/dashboard') return (_dashboard(wallet: balance), 200);
      return (_page([]), 200);
    });
    final api = clientWith(http);

    await tester.pumpWidget(harness(api, active: false));
    await tester.pumpAndSettle();
    expect(find.textContaining('200,5'), findsOneWidget);

    balance = 200000;
    await tester.pumpWidget(harness(api, active: true));
    await tester.pumpAndSettle();

    expect(find.textContaining('000 с.'), findsOneWidget);
  });

  // Раздел денег на общем каркасе: потянуть вниз список трат — перечитать и остаток над ним.
  // Раньше жест обновлял только список, а цифра баланса оставалась прежней.
  testWidgets('потянуть список вниз — перечитывается и остаток', (tester) async {
    var balance = 120050;
    final http = FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/dashboard' => (_dashboard(wallet: balance), 200),
        '/api/me/visits' => (_page([_visit()]), 200),
        _ => (_page([]), 200),
      },
    );
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    expect(find.textContaining('200,5'), findsOneWidget);

    balance = 200000;
    await tester.fling(find.text('PC-07'), const Offset(0, 400), 1000);
    await tester.pumpAndSettle();

    expect(find.textContaining('000 с.'), findsOneWidget);
  });

  testWidgets('не загрузившийся остаток не ломает списки', (tester) async {
    final http = FakeHttpClient(
      (request) => switch (request.url.path) {
        '/api/me/dashboard' => ('{"error":"boom"}', 500),
        '/api/me/visits' => (_page([_visit()]), 200),
        _ => ('[]', 200),
      },
    );
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
  });

  testWidgets('визиты показывают место, длительность и сумму', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(visits: _page([_visit()])))));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
    expect(find.textContaining('45'), findsOneWidget);
    expect(find.textContaining('2 ч 30 мин'), findsOneWidget);
  });

  // Визиты и покупки построены не на деньгах: пополнение, кэшбек и бонус за друга не видны там
  // нигде. Человек видел, за что списали, и не видел, откуда пришло, — кошелёк не сходился.
  testWidgets('движения по кошельку названы словами и со знаком', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l1',
                'entryType': 'top_up',
                'amount': {'currencyCode': 'TJS', 'minorUnits': 20000},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T07:00:00Z',
              },
              {
                'ledgerEntryId': 'l2',
                'entryType': 'reservation_no_show_fee',
                'amount': {'currencyCode': 'TJS', 'minorUnits': -1500},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T10:00:00Z',
              },
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();

    expect(find.text('Пополнение'), findsOneWidget);
    expect(find.textContaining('+200'), findsOneWidget);
    expect(find.text('Удержано за неявку'), findsOneWidget);
    expect(find.textContaining('−15'), findsOneWidget);
  });

  testWidgets('пустая история говорит об этом словами', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve())));
    await tester.pumpAndSettle();

    expect(find.text('Пока нет визитов'), findsOneWidget);
  });

  testWidgets('ошибка загрузки предлагает повторить, и повтор срабатывает', (tester) async {
    var attempt = 0;
    final http = FakeHttpClient((request) {
      if (request.url.path == '/api/me/dashboard') return (_dashboard(), 200);
      if (request.url.path != '/api/me/visits') return (_page([]), 200);
      return ++attempt == 1 ? ('{"error":"boom"}', 500) : (_page([_visit()]), 200);
    });
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    expect(find.text('Не удалось загрузить историю.'), findsOneWidget);

    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();

    expect(find.text('PC-07'), findsOneWidget);
  });

  // Лишнее касание «показать ещё» на телефоне ничего не решает: следующая страница
  // подтягивается сама у края списка.
  testWidgets('следующая страница подтягивается сама', (tester) async {
    final http = FakeHttpClient((request) {
      if (request.url.path == '/api/me/dashboard') return (_dashboard(), 200);
      if (request.url.path != '/api/me/visits') return (_page([]), 200);
      return request.url.queryParameters['cursor'] == null
          ? (_page([_visit(seat: 'PC-01')], next: 'c2'), 200)
          : (_page([_visit(id: 's2', seat: 'PC-02')]), 200);
    });
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    await tester.pumpAndSettle();

    expect(find.text('PC-01'), findsOneWidget);
    expect(find.text('PC-02'), findsOneWidget);
  });

  // Молча зациклить запрос на ошибке хуже, чем показать кнопку: игрок сам решает, повторять
  // ли, и видит, что список неполон.
  testWidgets('сорвавшаяся подгрузка предлагает повтор, а не крутится вечно', (tester) async {
    var attempt = 0;
    final http = FakeHttpClient((request) {
      if (request.url.path == '/api/me/dashboard') return (_dashboard(), 200);
      if (request.url.path != '/api/me/visits') return (_page([]), 200);
      if (request.url.queryParameters['cursor'] == null) {
        return (_page([_visit(seat: 'PC-01')], next: 'c2'), 200);
      }
      return ++attempt == 1
          ? ('{"error":"boom"}', 500)
          : (_page([_visit(id: 's2', seat: 'PC-02')]), 200);
    });
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();

    expect(find.text('PC-01'), findsOneWidget);
    expect(find.textContaining('Не удалось подгрузить'), findsOneWidget);

    await tester.tap(find.textContaining('Не удалось подгрузить'));
    await tester.pumpAndSettle();

    expect(find.text('PC-02'), findsOneWidget);
  });

  // Жест, выученный на главной, должен работать и в списках.
  testWidgets('список обновляется потягиванием вниз', (tester) async {
    final http = _serve(visits: _page([_visit(seat: 'PC-01')]));
    await tester.pumpWidget(harness(clientWith(http)));
    await tester.pumpAndSettle();
    final before = http.paths.where((path) => path == '/api/me/visits').length;

    await tester.fling(find.byType(RefreshIndicator).first, const Offset(0, 300), 1000);
    await tester.pumpAndSettle();

    expect(http.paths.where((path) => path == '/api/me/visits').length, greaterThan(before));
  });

  // Кнопка чека обещает то, чего может не быть, — поэтому её нет там, где чека нет.
  testWidgets('у визита без чека кнопки чека нет', (tester) async {
    await tester.pumpWidget(
      harness(clientWith(_serve(visits: _page([_visit(hasReceipt: false)])))),
    );
    await tester.pumpAndSettle();

    expect(find.text('Чек →'), findsNothing);
  });

  testWidgets('вкладка покупок показывает состав и сумму', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(purchases: _page([_purchase()])))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Покупки'));
    await tester.pumpAndSettle();

    expect(find.text('Кола × 2'), findsOneWidget);
    expect(find.textContaining('15'), findsOneWidget);
  });

  testWidgets('чек открывается из визита и показывает итог', (tester) async {
    final receipt = jsonEncode({
      'receiptNumber': 'Ч-000123',
      'createdAtUtc': _now.toIso8601String(),
      'sessionId': 's1',
      'seatName': 'PC-07',
      'startedAtUtc': _now.subtract(const Duration(hours: 2)).toIso8601String(),
      'endedAtUtc': _now.toIso8601String(),
      'timeChargeMinorUnits': 3000,
      'posLines': [
        {
          'productName': 'Кола',
          'quantity': 1,
          'unitPriceMinorUnits': 1500,
          'lineTotalMinorUnits': 1500,
        },
      ],
      'posTotalMinorUnits': 1500,
      'grandTotalMinorUnits': 4500,
      'currencyCode': 'TJS',
    });
    await tester.pumpWidget(
      harness(clientWith(_serve(visits: _page([_visit()]), receipt: receipt))),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Чек →'));
    await tester.pumpAndSettle();

    expect(find.text('Ч-000123'), findsOneWidget);
    expect(find.text('Кола × 1'), findsOneWidget);
    expect(find.textContaining('45'), findsOneWidget);
  });

  // «Чека нет» и «не смогли загрузить» — разные новости: первое окончательно, второе нет.
  testWidgets('пропавший чек говорит «не найден», а не «ошибка»', (tester) async {
    await tester.pumpWidget(harness(clientWith(_serve(visits: _page([_visit()])))));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Чек →'));
    await tester.pumpAndSettle();

    expect(find.text('Чек не найден'), findsOneWidget);
  });

  testWidgets('сбой загрузки чека говорит именно об ошибке', (tester) async {
    final failing = FakeHttpClient(
      (request) => switch (request.url.path) {
        final path when path.endsWith('/receipt') => ('{"error":"boom"}', 500),
        '/api/me/dashboard' => (_dashboard(), 200),
        _ => (_page([_visit()]), 200),
      },
    );
    await tester.pumpWidget(harness(clientWith(failing)));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Чек →'));
    await tester.pumpAndSettle();

    expect(find.text('Не удалось загрузить чек.'), findsOneWidget);
  });

  // Счёт открывается первым действием — бронью или пополнением, — и раздел денег обязан это
  // заметить. Пока он этого не замечал, на месте кошелька оставался вечно мерцающий скелет:
  // обещание карточки, которая уже не придёт.
  testWidgets('открывшийся счёт заставляет раздел спросить кошелёк', (tester) async {
    final http = _serve();
    final api = clientWith(http);

    Widget shell({required bool accountOpen}) => MaterialApp(
      locale: const Locale('ru'),
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: appSupportedLocales,
      home: WalletScreen(
        api: api,
        phoneVerified: true,
        features: const ['online_topup'],
        accountOpen: accountOpen,
        clock: () => _now,
      ),
    );

    await tester.pumpWidget(shell(accountOpen: false));
    await tester.pumpAndSettle();
    expect(find.text('Здесь вы ещё не играли'), findsOneWidget);
    expect(http.paths, isNot(contains('/api/me/dashboard')));

    await tester.pumpWidget(shell(accountOpen: true));
    await tester.pumpAndSettle();

    expect(http.paths, contains('/api/me/dashboard'));
    expect(find.text('Доступно'), findsOneWidget);
  });

  // Пополнить можно и в клубе, который игрока ещё не знает: этим счёт и открывается.
  testWidgets('клуб без счёта всё равно даёт пополнить', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: WalletScreen(
          api: clientWith(_serve()),
          phoneVerified: true,
          features: const ['online_topup'],
          accountOpen: false,
          clock: () => _now,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.widgetWithText(FilledButton, 'Пополнить баланс'));
    await tester.pumpAndSettle();

    // Кнопка и заголовок листа теперь называются одинаково — лист узнаём по нему самому.
    expect(find.byType(TopUpSheet), findsOneWidget);
  });

  testWidgets('в новом клубе неподтверждённый номер не открывает пополнение', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ru'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appSupportedLocales,
        home: WalletScreen(
          api: clientWith(_serve()),
          phoneVerified: false,
          features: const ['online_topup'],
          accountOpen: false,
          clock: () => _now,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Пополнить баланс'), findsNothing);
    expect(find.text('Подтвердить номер'), findsNothing);
  });

  /// Сколько времени за списанием, сервер присылал всегда, а строка молчала: две «Списание за
  /// игру» за один вечер ничем не различались, и сойтись с кошельком было нечем.
  testWidgets('списание за игру называет, за сколько времени', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l1',
                'entryType': 'gameplay_charge',
                'amount': {'currencyCode': 'TJS', 'minorUnits': -4500},
                'quantitySeconds': 5400,
                'createdAtUtc': '2026-09-12T07:00:00Z',
              },
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();

    expect(find.textContaining('1 ч 30 мин'), findsOneWidget);
  });

  // Выписка читается игроком, а не бухгалтером: «Сторно» и «Долг (постоплата)» — слова стойки.
  testWidgets('движения названы словами игрока, а не бухгалтерии', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l1',
                'entryType': 'reversal',
                'amount': {'currencyCode': 'TJS', 'minorUnits': 1500},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T07:00:00Z',
              },
              {
                'ledgerEntryId': 'l2',
                'entryType': 'postpaid_debt',
                'amount': {'currencyCode': 'TJS', 'minorUnits': -2000},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T08:00:00Z',
              },
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();

    expect(find.text('Отмена операции'), findsOneWidget);
    expect(find.text('Записано в долг'), findsOneWidget);
  });

  // Удержание под бронь видно, а у его снятия — почему вернулись деньги. Под суммой — остаток
  // после строки, чтобы выписка сходилась с балансом наверху.
  testWidgets('удержание под бронь и его возврат названы, у строк есть остаток', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l2',
                'entryType': 'reversal',
                'amount': {'currencyCode': 'TJS', 'minorUnits': 1500},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T09:00:00Z',
                'holdReleaseCause': 'cancelled',
                'walletBalanceAfter': {'currencyCode': 'TJS', 'minorUnits': 20000},
              },
              {
                'ledgerEntryId': 'l1',
                'entryType': 'reservation_hold',
                'amount': {'currencyCode': 'TJS', 'minorUnits': -1500},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T08:00:00Z',
                'walletBalanceAfter': {'currencyCode': 'TJS', 'minorUnits': 18500},
              },
              {
                'ledgerEntryId': 'l0',
                'entryType': 'bonus_grant',
                'amount': {'currencyCode': 'TJS', 'minorUnits': 0},
                'quantitySeconds': 3600,
                'createdAtUtc': '2026-09-12T07:00:00Z',
              },
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();

    expect(find.text('Придержано под бронь'), findsOneWidget);
    expect(find.text('Бронь отменена, деньги вернулись'), findsOneWidget);
    expect(find.text('Отмена операции'), findsNothing);
    expect(find.textContaining('Остаток 200'), findsOneWidget);
    expect(find.textContaining('Остаток 185'), findsOneWidget);
    // Строка про время кошелёк не двигает — остатка у неё нет.
    expect(find.textContaining('Остаток'), findsNWidgets(2));
  });

  /// Сумма без состава — половина ответа на «за что»: чек рядом и давно работает, но добраться
  /// до него можно было только через другую вкладку и сопоставление по времени на глаз.
  testWidgets('строка про визит ведёт в его чек', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l1',
                'entryType': 'gameplay_charge',
                'amount': {'currencyCode': 'TJS', 'minorUnits': -4500},
                'quantitySeconds': 5400,
                'createdAtUtc': '2026-09-12T07:00:00Z',
                'receiptSessionId': 's1',
              },
            ]),
            receipt: jsonEncode({
              'receiptNumber': 'Ч-000777',
              'createdAtUtc': _now.toIso8601String(),
              'sessionId': 's1',
              'seatName': 'PC-07',
              'startedAtUtc': _now.subtract(const Duration(hours: 2)).toIso8601String(),
              'endedAtUtc': _now.toIso8601String(),
              'timeChargeMinorUnits': 4500,
              'posLines': <Map<String, dynamic>>[],
              'posTotalMinorUnits': 0,
              'grandTotalMinorUnits': 4500,
              'currencyCode': 'TJS',
            }),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Списание за игру'));
    await tester.pumpAndSettle();

    expect(find.text('Ч-000777'), findsOneWidget);
  });

  // Ссылка, ведущая в «чека нет», хуже её отсутствия: сервер и не присылает визит без чека.
  testWidgets('строка без чека никуда не ведёт', (tester) async {
    await tester.pumpWidget(
      harness(
        clientWith(
          _serve(
            ledger: _page([
              {
                'ledgerEntryId': 'l1',
                'entryType': 'top_up',
                'amount': {'currencyCode': 'TJS', 'minorUnits': 20000},
                'quantitySeconds': 0,
                'createdAtUtc': '2026-09-12T07:00:00Z',
              },
            ]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Деньги'));
    await tester.pumpAndSettle();

    final row = tester.widget<InkWell>(
      find.ancestor(of: find.text('Пополнение'), matching: find.byType(InkWell)).first,
    );
    expect(row.onTap, isNull);
  });
}
