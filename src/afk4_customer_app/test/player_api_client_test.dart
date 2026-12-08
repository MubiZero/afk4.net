import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'package:afk4_customer_app/api/dto_rules.dart';
import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/auth/player_session.dart';

String sessionJson({String access = 'access-1', String refresh = 'refresh-1'}) => jsonEncode({
  'playerAccountId': 'p1',
  'organizationId': 'o1',
  'displayName': 'Иван',
  'phoneVerified': true,
  'accessToken': access,
  'accessTokenExpiresAtUtc': '2026-08-11T12:00:00Z',
  'refreshToken': refresh,
  'refreshTokenExpiresAtUtc': '2026-09-11T12:00:00Z',
});

class _RecordingClient extends http.BaseClient {
  _RecordingClient(this.responder);

  final http.Response Function(http.Request request) responder;
  final List<http.Request> requests = [];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final typed = request as http.Request;
    requests.add(typed);
    final response = responder(typed);
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
    );
  }
}

PlayerSession theSession({String access = 'access-1', String refresh = 'refresh-1'}) =>
    PlayerSession.fromJson(
      jsonDecode(sessionJson(access: access, refresh: refresh)) as Map<String, dynamic>,
    );

void main() {
  // Дверь одна на всех и клуба не называет: аккаунт принадлежит человеку, а не заведению.
  test('вход по коду отдаёт сессию и запоминает её в клиенте', () async {
    final http = _RecordingClient((_) => makeResponse(sessionJson()));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    final session = await client.confirmSignIn(phoneNumber: '+992900000000', code: '123456');

    expect(session.displayName, 'Иван');
    expect(client.session, isNotNull);
    expect(http.requests.single.url.path, '/api/public/register/confirm');
    expect(jsonDecode(http.requests.single.body), isNot(contains('organizationId')));
  });

  test('просьба прислать код идёт на общую дверь и не называет клуб', () async {
    final http = _RecordingClient(
      (_) => makeResponse('{"expiresInSeconds":300,"resendAfterSeconds":60}'),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await client.startSignIn('+992900000000');

    expect(http.requests.single.url.path, '/api/public/register/start');
    expect(jsonDecode(http.requests.single.body), {'phoneNumber': '+992900000000'});
  });

  test('неверный код поднимается как ошибка с кодом, а не как пустой ответ', () async {
    final http = _RecordingClient((_) => makeResponse('{"error":"invalid_code"}', status: 400));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await expectLater(
      client.confirmSignIn(phoneNumber: '+992900000000', code: '000000'),
      throwsA(isA<PlayerApiException>().having((e) => e.statusCode, 'statusCode', 400)),
    );
  });

  // Один аккаунт на все клубы: без этого заголовка сервер не знает, чей кошелёк показывать.
  test('выбранный клуб едет заголовком на своих маршрутах', () async {
    final http = _RecordingClient((_) => makeResponse('{"ok":true}'));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession())
      ..organizationId = 'o7';

    await client.getJson('/api/me/dashboard');

    expect(http.requests.single.headers['X-AFK4-Organization'], 'o7');
  });

  test('публичная дверь заголовок клуба не несёт — там ещё нет ни клуба, ни игрока', () async {
    final http = _RecordingClient(
      (_) => makeResponse('{"expiresInSeconds":300,"resendAfterSeconds":60}'),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http)..organizationId = 'o7';

    await client.startSignIn('+992900000000');

    expect(http.requests.single.headers.containsKey('X-AFK4-Organization'), isFalse);
  });

  // 409 club_not_selected — это «счёта здесь ещё нет», а не сбой: экран показывает по нему
  // приглашение, а не сообщение об ошибке.
  test('«счёта в клубе нет» отличается от прочих отказов', () async {
    final http = _RecordingClient(
      (_) => makeResponse('{"error":"club_not_selected"}', status: 409),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await expectLater(
      client.getReservations(),
      throwsA(
        isA<PlayerApiException>().having((e) => e.isNoAccountInClub, 'isNoAccountInClub', isTrue),
      ),
    );
  });

  test('PIN уходит на маршрут личности и не ждёт тела в ответ', () async {
    final http = _RecordingClient((_) => makeResponse('', status: 204));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await client.setPin('432109');

    expect(http.requests.single.url.path, '/api/me/pin');
    expect(http.requests.single.method, 'PUT');
    expect(jsonDecode(http.requests.single.body), {'pin': '432109'});
  });

  test('смена PIN несёт нынешний PIN, а код для забывшего уходит отдельным маршрутом', () async {
    final http = _RecordingClient(
      (request) => request.url.path == '/api/me/pin/reset-code'
          ? makeResponse('{"expiresInSeconds":300,"resendAfterSeconds":60}')
          : makeResponse('', status: 204),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await client.setPin('432109', currentPin: '135790');
    final started = await client.sendPinResetCode();
    await client.setPin('432109', code: '654321');

    expect(jsonDecode(http.requests[0].body), {'pin': '432109', 'currentPin': '135790'});
    expect(http.requests[1].method, 'POST');
    expect(http.requests[1].url.path, '/api/me/pin/reset-code');
    expect(started.resendAfterSeconds, 60);
    expect(jsonDecode(http.requests[2].body), {'pin': '432109', 'code': '654321'});
  });

  test('короткий PIN поднимается ошибкой сервера, а не молча проглатывается', () async {
    final http = _RecordingClient((_) => makeResponse('{"error":"invalid_pin"}', status: 400));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await expectLater(
      client.setPin('12'),
      throwsA(isA<PlayerApiException>().having((e) => e.statusCode, 'statusCode', 400)),
    );
  });

  // Общей суммы денег у человека нет: у каждого клуба своя касса.
  test('«кто я» разбирается в личность и список клубов со своими деньгами', () async {
    final http = _RecordingClient(
      (_) => makeResponse(
        jsonEncode({
          'person': {
            'platformPersonId': 'pp1',
            'phoneNumber': '+992900000000',
            'displayName': 'Иван',
            'preferredLocale': 'ru',
            'phoneVerified': true,
            'pinSet': false,
            'networkBanned': false,
          },
          'clubs': [
            {
              'organizationId': 'o1',
              'organizationName': 'CyberX',
              'playerAccountId': 'p1',
              'homeBranchId': 'b1',
              'currencyCode': 'TJS',
              'walletBalanceMinorUnits': 12000,
              'heldMinorUnits': 5000,
              'debtMinorUnits': 0,
              'visitCount': 3,
            },
          ],
        }),
      ),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    final me = await client.getMe();

    expect(me.person.pinSet, isFalse);
    expect(me.clubs.single.heldMinorUnits, 5000);
    expect(me.clubAt('o1'), isNotNull);
    expect(me.clubAt('o2'), isNull);
  });

  // Перенос правила из веб-версии: на 401 клиент продлевает токен ОДИН раз и повторяет запрос.
  test('истёкший токен продлевается один раз, и запрос повторяется новым токеном', () async {
    var call = 0;
    final http = _RecordingClient((request) {
      call++;
      if (call == 1) return makeResponse('{"error":"expired"}', status: 401);
      if (request.url.path == '/api/public/player/refresh') {
        return makeResponse(sessionJson(access: 'access-2', refresh: 'refresh-2'));
      }
      return makeResponse('{"ok":true}');
    });
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    final body = await client.getJson('/api/me/dashboard');

    expect(body['ok'], isTrue);
    expect(client.session!.accessToken, 'access-2');
    expect(http.requests, hasLength(3));
    expect(http.requests.last.headers['Authorization'], 'Bearer access-2');
  });

  // Если продление не удалось, дальше пытаться некуда: сессия сбрасывается, приложение
  // возвращает игрока ко входу. Молча оставить мёртвый токен — значит показывать ошибки вечно.
  test('провал продления сбрасывает сессию и сообщает наверх', () async {
    PlayerSession? observed = theSession();
    final http = _RecordingClient(
      (request) => request.url.path == '/api/public/player/refresh'
          ? makeResponse('{"error":"expired"}', status: 401)
          : makeResponse('{"error":"expired"}', status: 401),
    );
    final client = PlayerApiClient(
      baseUrl: 'https://api',
      httpClient: http,
      session: theSession(),
      onSessionChanged: (next) => observed = next,
    );

    await expectLater(client.getJson('/api/me/dashboard'), throwsA(isA<PlayerApiException>()));
    expect(client.session, isNull);
    expect(observed, isNull);
  });

  // Сломавшийся сервер, заглушка прокси и рейт-лимитер отвечают не 401 — и токен от этого
  // годным быть не перестал. Стереть сессию значит выбросить человека из аккаунта из-за чужого
  // сбоя: вернуться он сможет только новым кодом из SMS.
  test('сбой сервера при продлении не выбрасывает игрока из аккаунта', () async {
    for (final status in [429, 500, 502, 503]) {
      var sessionCleared = false;
      final http = _RecordingClient(
        (request) => request.url.path == '/api/public/player/refresh'
            ? makeResponse('', status: status)
            : makeResponse('{"error":"expired"}', status: 401),
      );
      final client = PlayerApiClient(
        baseUrl: 'https://api',
        httpClient: http,
        session: theSession(),
        onSessionChanged: (next) => sessionCleared = next == null,
      );

      await expectLater(client.getJson('/api/me/dashboard'), throwsA(isA<PlayerApiException>()));

      expect(client.session, isNotNull, reason: 'сессия должна пережить ответ $status');
      expect(sessionCleared, isFalse, reason: 'об уходе сессии не сообщают на ответ $status');
    }
  });

  test('продление пробуется ровно один раз — не бесконечный цикл на упорной 401', () async {
    var refreshCalls = 0;
    final http = _RecordingClient((request) {
      if (request.url.path == '/api/public/player/refresh') {
        refreshCalls++;
        return makeResponse(sessionJson(access: 'access-2'));
      }
      return makeResponse('{"error":"expired"}', status: 401);
    });
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await expectLater(client.getJson('/api/me/dashboard'), throwsA(isA<PlayerApiException>()));
    expect(refreshCalls, 1);
  });

  // Refresh-токен одноразовый: продлив его, сервер помечает старый отозванным. Главный экран
  // открывается несколькими запросами сразу, и через час после входа все они получают 401
  // одновременно. Пока продление шло у каждого своё, первый выигрывал, а остальные предъявляли
  // уже отозванный токен, получали отказ и сносили только что выданную сессию — игрок видел
  // «проверьте соединение» на живой связи, и лечил это только повторным входом.
  test('параллельные 401 продлевают токен один раз, а не наперегонки', () async {
    var refreshCalls = 0;
    final http = _RecordingClient((request) {
      if (request.url.path == '/api/public/player/refresh') {
        refreshCalls++;
        // Второе продление тем же токеном сервер отвергает — он уже отозван.
        return refreshCalls == 1
            ? makeResponse(sessionJson(access: 'access-2', refresh: 'refresh-2'))
            : makeResponse('{"error":"revoked"}', status: 401);
      }
      return request.headers['Authorization'] == 'Bearer access-2'
          ? makeResponse('{"ok":true}')
          : makeResponse('{"error":"expired"}', status: 401);
    });
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    final results = await Future.wait([
      client.getJson('/api/me/dashboard'),
      client.getJson('/api/me/profile'),
      client.getJson('/api/me/reviews/pending'),
    ]);

    expect(refreshCalls, 1);
    expect(results.every((body) => body['ok'] == true), isTrue);
    expect(client.session, isNotNull);
    expect(client.session!.accessToken, 'access-2');
  });

  // Продление выдаёт НОВЫЙ refresh-токен, и о нём обязан узнать тот, кто хранит сессию на
  // диске. Пока об этом не сообщали, на диске оставался отозванный токен: приложение работало
  // до перезапуска, а наутро встречало игрока ошибкой.
  test('продление сообщает наверх новую сессию, а не только меняет её в памяти', () async {
    final observed = <PlayerSession?>[];
    var call = 0;
    final http = _RecordingClient((request) {
      call++;
      if (call == 1) return makeResponse('{"error":"expired"}', status: 401);
      if (request.url.path == '/api/public/player/refresh') {
        return makeResponse(sessionJson(access: 'access-2', refresh: 'refresh-2'));
      }
      return makeResponse('{"ok":true}');
    });
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());
    client.onSessionChanged = observed.add;

    await client.getJson('/api/me/dashboard');

    expect(observed, hasLength(1));
    expect(observed.single!.refreshToken, 'refresh-2');
  });

  // Правило из веб-версии: обновление сессии НЕ пересоздаёт клиента. Иначе дерево экранов
  // перемонтируется и опросы стартуют заново — на главной это видно как мигание живой сессии.
  test('смена сессии не меняет саму личность клиента', () async {
    final http = _RecordingClient((_) => makeResponse(sessionJson()));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);
    final identity = identityHashCode(client);

    await client.confirmSignIn(phoneNumber: '+992900000000', code: '123456');
    client.updateSession(null);

    expect(identityHashCode(client), identity);
    expect(client.session, isNull);
  });

  test('выход гасит пару токенов на сервере', () async {
    final http = _RecordingClient((_) => makeResponse('', status: 204));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await client.signOut();

    expect(http.requests.single.url.path, '/api/public/player/sign-out');
    expect(jsonDecode(http.requests.single.body), {'refreshToken': 'refresh-1'});
    expect(http.requests.single.headers['Authorization'], 'Bearer access-1');
  });

  // Сеть легла — человек всё равно должен уйти с экрана, поэтому отказ наверх не поднимается.
  test('выход не падает, когда сервер недоступен', () async {
    final http = _RecordingClient((_) => throw const SocketException('down'));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await client.signOut();
  });

  test('выход без сессии сервер не зовёт', () async {
    final http = _RecordingClient((_) => makeResponse('', status: 204));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await client.signOut();

    expect(http.requests, isEmpty);
  });

  // Сервер шлёт рядом с кодом то, что экран без этого сказать не может: сколько попыток
  // осталось, через сколько секунд повторить. Раньше всё, кроме самого кода, терялось в клиенте.
  test('подробности отказа доезжают до экрана вместе с кодом', () async {
    final http = _RecordingClient(
      (_) => makeResponse('{"error":"invalid_code","remainingAttempts":2}', status: 400),
    );
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await expectLater(
      client.confirmSignIn(phoneNumber: '+992900000000', code: '000000'),
      throwsA(
        isA<PlayerApiException>()
            .having((e) => e.message, 'message', 'invalid_code')
            .having((e) => e.detailAsInt('remainingAttempts'), 'remainingAttempts', 2),
      ),
    );
  });

  test('обрыв связи отличим от отказа сервера', () async {
    final http = _RecordingClient((_) => makeResponse('{"error":"invalid_code"}', status: 400));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await expectLater(
      client.confirmSignIn(phoneNumber: '+992900000000', code: '000000'),
      throwsA(isA<PlayerApiException>().having((e) => e.isOffline, 'isOffline', isFalse)),
    );
    expect(const PlayerApiException(null, 'network').isOffline, isTrue);
  });

  // Соединение, которое приняли и бросили, — обычное дело в клубной сети: без предела
  // ожидания экран остаётся в «Покупаем…» навсегда, потому что ошибки не случается вовсе.
  test('молчащий сервер заканчивается сетевой ошибкой, а не бесконечным ожиданием', () async {
    final client = PlayerApiClient(
      baseUrl: 'https://api',
      httpClient: _SilentClient(),
      timeout: const Duration(milliseconds: 20),
    );

    await expectLater(
      client.getJson('/api/public/thing'),
      throwsA(
        isA<PlayerApiException>()
            .having((e) => e.statusCode, 'statusCode', isNull)
            .having((e) => e.message, 'message', 'network'),
      ),
    );
  });

  // Тела запросов собираются из сгенерированных контрактов: переименование поля на сервере ломает
  // сборку, а эти векторы стерегут, что на проводе осталось то же самое, что слали раньше
  // (поля без значения не уходят, время всегда в UTC).
  group('тела запросов на проводе', () {
    Future<Map<String, dynamic>> sent(Future<Object?> Function(PlayerApiClient client) call) async {
      final http = _RecordingClient((_) => makeResponse('{}'));
      final client = PlayerApiClient(
        baseUrl: 'https://api',
        httpClient: http,
        session: theSession(),
      );
      try {
        await call(client);
      } catch (_) {
        // Ответ-заглушка не разберётся в DTO; здесь нужно только то, что ушло.
      }
      return jsonDecode(http.requests.single.body) as Map<String, dynamic>;
    }

    final start = DateTime.utc(2026, 9, 1, 10);
    final end = DateTime.utc(2026, 9, 1, 12);

    test('сессия, бронь, группа, примерка и перенос', () async {
      expect(
        await sent(
          (c) => c.startSession(
            seatingCode: '1234',
            tariffRuleVersionId: 't1',
            durationMinutes: 60,
            idempotencyKey: 'k',
          ),
        ),
        {
          'seatingCode': '1234',
          'tariffRuleVersionId': 't1',
          'durationMinutes': 60,
          'idempotencyKey': 'k',
        },
      );
      expect(
        await sent(
          (c) => c.createReservation(startsAtUtc: start, endsAtUtc: end, idempotencyKey: 'k'),
        ),
        {
          'startsAtUtc': '2026-09-01T10:00:00.000Z',
          'endsAtUtc': '2026-09-01T12:00:00.000Z',
          'idempotencyKey': 'k',
        },
      );
      expect(
        await sent(
          (c) => c.createReservationGroup(
            seatCount: 3,
            startsAtUtc: start,
            endsAtUtc: end,
            idempotencyKey: 'k',
            tariffVersionId: 'v',
            branchId: 'b',
          ),
        ),
        {
          'seatCount': 3,
          'idempotencyKey': 'k',
          'startsAtUtc': '2026-09-01T10:00:00.000Z',
          'endsAtUtc': '2026-09-01T12:00:00.000Z',
          'tariffVersionId': 'v',
          'branchId': 'b',
        },
      );
      expect(
        await sent(
          (c) => c.quoteReservation(tariffVersionId: 'v', startsAtUtc: start, endsAtUtc: end),
        ),
        {
          'tariffVersionId': 'v',
          'startsAtUtc': '2026-09-01T10:00:00.000Z',
          'endsAtUtc': '2026-09-01T12:00:00.000Z',
          'seatCount': 1,
        },
      );
      expect(await sent((c) => c.moveReservation('r1', startsAtUtc: start)), {
        'startsAtUtc': '2026-09-01T10:00:00.000Z',
      });
    });

    test('деньги: заказ, долг, пополнение', () async {
      expect(
        await sent((c) => c.placeShopOrder(quantitiesByProductId: {'p1': 2}, idempotencyKey: 'k')),
        {
          'lines': [
            {'productId': 'p1', 'quantity': 2},
          ],
          'idempotencyKey': 'k',
        },
      );
      expect(
        await sent(
          (c) =>
              c.payDebtFromWallet(amountMinorUnits: 500, currencyCode: 'TJS', idempotencyKey: 'k'),
        ),
        {
          'amount': {'currencyCode': 'TJS', 'minorUnits': 500},
          'idempotencyKey': 'k',
        },
      );
      expect(
        await sent(
          (c) =>
              c.createTopUpIntent(amountMinorUnits: 1000, currencyCode: 'TJS', idempotencyKey: 'k'),
        ),
        {
          'amountMinorUnits': 1000,
          'idempotencyKey': 'k',
          'currencyCode': 'TJS',
          'method': 'counter',
        },
      );
    });

    test('профиль: пустое не уходит, а день рождения стирается явным null', () async {
      expect(await sent((c) => c.updateProfile(marketingOptIn: false)), {'marketingOptIn': false});
      expect(await sent((c) => c.setBirthDate(null)), {'birthDate': null});
      expect(await sent((c) => c.submitReview(sessionId: 's', rating: 5, comment: '  ')), {
        'sessionId': 's',
        'rating': 5,
      });
      expect(await sent((c) => c.submitReview(sessionId: 's', rating: 5, comment: ' супер ')), {
        'sessionId': 's',
        'rating': 5,
        'comment': 'супер',
      });
    });
  });

  test('отметка «прочитано» тоже продлевает токен, как и остальные запросы под сессией', () async {
    var call = 0;
    final http = _RecordingClient((request) {
      call++;
      if (call == 1) return makeResponse('{"error":"expired"}', status: 401);
      if (request.url.path == '/api/public/player/refresh') {
        return makeResponse(sessionJson(access: 'access-2', refresh: 'refresh-2'));
      }
      return makeResponse('', status: 204);
    });
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http, session: theSession());

    await client.markNotificationsRead();

    expect(http.requests.last.headers['Authorization'], 'Bearer access-2');
  });

  test('запрос без сессии идёт без заголовка авторизации', () async {
    final http = _RecordingClient((_) => makeResponse('{"ok":true}'));
    final client = PlayerApiClient(baseUrl: 'https://api', httpClient: http);

    await client.getJson('/api/public/thing');

    expect(http.requests.single.headers.containsKey('Authorization'), isFalse);
  });
}

/// Сервер, который принял запрос и не ответил никогда.
class _SilentClient extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      Completer<http.StreamedResponse>().future;
}

http.Response makeResponse(String body, {int status = 200}) =>
    http.Response(body, status, headers: {'content-type': 'application/json; charset=utf-8'});
