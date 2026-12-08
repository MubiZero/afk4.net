import 'dart:convert';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/demo/demo_backend.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

void main() {
  late DemoBackend backend;
  var now = DateTime.utc(2026, 12, 4, 18);
  setUp(() {
    now = DateTime.utc(2026, 12, 4, 18);
    backend = DemoBackend(latency: Duration.zero, clock: () => now);
  });

  Future<(int, dynamic)> call(String method, String path, [Object? body]) async {
    final request = http.Request(method, Uri.parse('http://demo$path'))
      ..headers['Authorization'] = 'Bearer ${DemoBackend.accessToken}'
      ..headers['X-AFK4-Organization'] = DemoBackend.organizationId;
    if (body != null) request.body = jsonEncode(body);
    final response = await http.Response.fromStream(await backend.send(request));
    final text = utf8.decode(response.bodyBytes);
    return (response.statusCode, text.isEmpty ? null : jsonDecode(text));
  }

  int balanceOf(dynamic dashboard) =>
      PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).walletBalance.minorUnits;
  Future<int> balance() async => balanceOf((await call('GET', '/api/me/dashboard')).$2);

  test('вход любым номером и кодом 1111', () async {
    final (started, _) = await call('POST', '/api/public/register/start', {
      'phoneNumber': '+992930000000',
    });
    expect(started, 200);
    final (wrong, _) = await call('POST', '/api/public/register/confirm', {
      'phoneNumber': '+992930000000',
      'code': '0000',
    });
    expect(wrong, 400);
    final (ok, _) = await call('POST', '/api/public/register/confirm', {
      'phoneNumber': '+992930000000',
      'code': DemoBackend.smsCode,
    });
    expect(ok, 200);
  });

  test('пополнение у стойки ждёт администратора, через 5 с деньги на балансе', () async {
    final was = await balance();
    final (status, intent) = await call('POST', '/api/me/wallet/top-up-intent', {
      'amountMinorUnits': 5000,
      'currencyCode': 'TJS',
      'method': 'counter',
      'idempotencyKey': 'k1',
    });
    expect(status, 200);
    expect(PlayerTopUpIntentDto.fromJson(intent as Map<String, dynamic>).state, 'pending');
    expect(await balance(), was);
    now = now.add(const Duration(seconds: 6));
    expect(await balance(), was + 5000);
    final (_, intents) = await call('GET', '/api/me/wallet/top-up-intents');
    expect(((intents as List).first as Map)['state'], 'fulfilled');
  });

  test('онлайн-оплата в учебном режиме не предлагается: пилот идёт на наличных', () async {
    final (_, methods) = await call('GET', '/api/me/wallet/top-up-methods');
    expect(PlayerTopUpMethodsDto.fromJson(methods as Map<String, dynamic>).online, isFalse);
  });

  test('ожидающее пополнение можно отменить', () async {
    final (_, intent) = await call('POST', '/api/me/wallet/top-up-intent', {
      'amountMinorUnits': 5000,
      'method': 'counter',
      'idempotencyKey': 'k2',
    });
    final id = (intent as Map)['paymentIntentId'];
    final (status, cancelled) = await call('DELETE', '/api/me/wallet/top-up-intents/$id');
    expect(status, 200);
    expect((cancelled as Map)['state'], 'cancelled');
  });

  test('бар и бонусы включены', () async {
    final (_, body) = await call('GET', '/api/me/features');
    expect(
      (body as Map)['features'],
      containsAll([
        PlatformFeatureNames.playerShop,
        PlatformFeatureNames.loyalty,
        PlatformFeatureNames.onlineBooking,
      ]),
    );
  });

  test('вход на ПК по коду: заявка принята сразу, идёт сессия, деньги списаны', () async {
    final was = await balance();
    final (status, claim) = await call('POST', '/api/me/devices/sign-in-claims', {
      'seatingCode': '418207',
      'idempotencyKey': 'c1',
    });
    expect(status, 200);
    final dto = PlayerSignInClaimDto.fromJson(claim as Map<String, dynamic>);
    expect(dto.status, 'redeemed');
    final (_, again) = await call('GET', '/api/me/devices/sign-in-claims/${dto.claimId}');
    expect((again as Map)['status'], 'redeemed');
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    final session = PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).activeSession;
    expect(session, isNotNull);
    expect(session!.durationMode, 'fixed');
    expect(balanceOf(dashboard), lessThan(was));
  });

  test('старт сессии с телефона списывает по тарифу, денег мало — 409', () async {
    final was = await balance();
    final (ok, _) = await call('POST', '/api/me/sessions/start', {
      'seatingCode': '418207',
      'tariffRuleVersionId': 'trv-t1',
      'durationMinutes': 60,
      'idempotencyKey': 's1',
    });
    expect(ok, 200);
    expect(await balance(), was - 60 * 14);
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    final sessionId = PlayerDashboardDto.fromJson(
      dashboard as Map<String, dynamic>,
    ).activeSession!.sessionId;
    final (tooMuch, _) = await call('POST', '/api/me/sessions/$sessionId/extend', {
      'additionalMinutes': 6000,
      'idempotencyKey': 'e0',
    });
    expect(tooMuch, 409);
  });

  test('продление: предложения с ценой, списание и больше времени', () async {
    await call('POST', '/api/me/sessions/start', {
      'seatingCode': '1',
      'tariffRuleVersionId': 'trv-t1',
      'durationMinutes': 60,
      'idempotencyKey': 's2',
    });
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    final session = PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).activeSession!;
    final (_, offers) = await call('GET', '/api/me/sessions/${session.sessionId}/extend-offers');
    final options = PlayerExtendOffersDto.fromJson(offers as Map<String, dynamic>).options;
    expect(options.map((o) => o.minutes), [30, 60, 120]);
    final was = await balance();
    final (status, _) = await call('POST', '/api/me/sessions/${session.sessionId}/extend', {
      'additionalMinutes': 30,
      'idempotencyKey': 'e1',
    });
    expect(status, 204);
    expect(await balance(), was - 30 * 14);
    final (_, after) = await call('GET', '/api/me/dashboard');
    expect(
      PlayerDashboardDto.fromJson(after as Map<String, dynamic>).activeSession!.remainingSeconds,
      90 * 60,
    );
  });

  test('встать раньше: остаток возвращается, сессии больше нет', () async {
    await call('POST', '/api/me/sessions/start', {
      'seatingCode': '1',
      'tariffRuleVersionId': 'trv-t1',
      'durationMinutes': 60,
      'idempotencyKey': 's3',
    });
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    final sessionId = PlayerDashboardDto.fromJson(
      dashboard as Map<String, dynamic>,
    ).activeSession!.sessionId;
    now = now.add(const Duration(minutes: 20));
    final (_, quote) = await call('GET', '/api/me/sessions/$sessionId/end-quote');
    expect(PlayerEndQuoteDto.fromJson(quote as Map<String, dynamic>).refund.minorUnits, 40 * 14);
    final was = await balance();
    final (status, _) = await call('POST', '/api/me/sessions/$sessionId/end', {
      'idempotencyKey': 'x1',
    });
    expect(status, 200);
    expect(await balance(), was + 40 * 14);
    final (_, after) = await call('GET', '/api/me/dashboard');
    expect(PlayerDashboardDto.fromJson(after as Map<String, dynamic>).activeSession, isNull);
  });

  test('бронь появляется в списке', () async {
    final starts = DateTime.now().toUtc().add(const Duration(days: 1));
    final (status, created) = await call('POST', '/api/me/reservations', {
      'branchId': DemoBackend.rudakiBranchId,
      'startsAtUtc': starts.toIso8601String(),
      'endsAtUtc': starts.add(const Duration(hours: 2)).toIso8601String(),
      'idempotencyKey': 'r1',
    });
    expect(status, 200);
    final id = PlayerReservationDto.fromJson(created as Map<String, dynamic>).reservationId;
    final (_, list) = await call('GET', '/api/me/reservations');
    expect((list as List).map((r) => (r as Map)['reservationId']), contains(id));
  });

  test('бронь замораживает деньги по выбранному тарифу, активных не больше трёх', () async {
    final starts = now.add(const Duration(days: 2));
    Future<int> book(int i) async => (await call('POST', '/api/me/reservations', {
      'branchId': DemoBackend.rudakiBranchId,
      'tariffVersionId': 'tv-t2',
      'startsAtUtc': starts.add(Duration(hours: i * 3)).toIso8601String(),
      'endsAtUtc': starts.add(Duration(hours: i * 3 + 1)).toIso8601String(),
      'idempotencyKey': 'rr$i',
    })).$1;
    final (_, quote) = await call('POST', '/api/me/reservations/quote', {
      'tariffVersionId': 'tv-t2',
      'startsAtUtc': starts.toIso8601String(),
      'endsAtUtc': starts.add(const Duration(hours: 1)).toIso8601String(),
    });
    expect(ReservationQuoteDto.fromJson(quote as Map<String, dynamic>).amountMinorUnits, 60 * 20);
    expect(await book(0), 200);
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    expect(
      PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).heldBalance.minorUnits,
      greaterThanOrEqualTo(60 * 20),
    );
    expect(await book(1), 200); // третья активная вместе с засеянной
    expect(await book(2), 409);
  });

  test('бронь переносится и отменяется, отмена отпускает деньги', () async {
    final (_, list) = await call('GET', '/api/me/reservations');
    final id = ((list as List).first as Map)['reservationId'];
    final moved = now.add(const Duration(days: 3));
    final (status, body) = await call('PATCH', '/api/me/reservations/$id', {
      'startsAtUtc': moved.toIso8601String(),
    });
    expect(status, 200);
    expect(PlayerReservationDto.fromJson(body as Map<String, dynamic>).startsAtUtc, moved);
    final (cancel, _) = await call('DELETE', '/api/me/reservations/$id');
    expect(cancel, 200);
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    expect(
      PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).heldBalance.minorUnits,
      0,
    );
  });

  test('бронь на компанию и её отмена', () async {
    final starts = now.add(const Duration(days: 1));
    final (status, group) = await call('POST', '/api/me/reservations/group', {
      'seatCount': 3,
      'startsAtUtc': starts.toIso8601String(),
      'endsAtUtc': starts.add(const Duration(hours: 1)).toIso8601String(),
      'idempotencyKey': 'g1',
    });
    expect(status, 200);
    final dto = PlayerReservationGroupDto.fromJson(group as Map<String, dynamic>);
    expect(dto.reservations, hasLength(3));
    final (cancel, _) = await call(
      'DELETE',
      '/api/me/reservations/group/${dto.reservationGroupId}',
    );
    expect(cancel, 200);
  });

  test('бар: заказ к месту и его отмена возвращает деньги', () async {
    final was = await balance();
    final (status, order) = await call('POST', '/api/me/shop/orders', {
      'lines': [
        {'productId': 'shop-1', 'quantity': 2},
      ],
      'idempotencyKey': 'o1',
    });
    expect(status, 200);
    expect(await balance(), was - 1600);
    final (cancel, _) = await call('POST', '/api/me/shop/orders/${(order as Map)['id']}/cancel');
    expect(cancel, 200);
    expect(await balance(), was);
  });

  test('отзывы клуба, профиль и ПИН отвечают', () async {
    final (reviews, page) = await call(
      'GET',
      '/api/public/organizations/${DemoBackend.organizationId}/reviews',
    );
    expect(reviews, 200);
    expect(ClubReviewsPageDto.fromJson(page as Map<String, dynamic>).items, isNotEmpty);
    expect((await call('PATCH', '/api/me/profile', {'preferredLocale': 'tg'})).$1, 200);
    expect((await call('PUT', '/api/me/pin', {'pin': '4821'})).$1, 204);
  });

  test('покупка пакета дороже баланса — 409, баланс не уходит в минус', () async {
    final (status, _) = await call(
      'POST',
      '/api/me/branches/${DemoBackend.rudakiBranchId}/packages/${DemoBackend.nightPackageId}/purchase',
      {'idempotencyKey': 'p1'},
    );
    expect(status, 409);
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    expect(
      PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).walletBalance.minorUnits,
      greaterThanOrEqualTo(0),
    );
  });

  test('неизвестный путь — 501 demo_unsupported и запись в unhandled', () async {
    final (status, body) = await call('GET', '/api/me/nope');
    expect(status, 501);
    expect((body as Map)['error'], 'demo_unsupported');
    expect(backend.unhandled, ['GET /api/me/nope']);
  });

  test('доменный 404 (нет такой брони) не считается дырой учебного сервера', () async {
    final (status, _) = await call('DELETE', '/api/me/reservations/missing');
    expect(status, 404);
    expect(backend.unhandled, isEmpty);
  });
}
