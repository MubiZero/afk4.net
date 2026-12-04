import 'dart:convert';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/demo/demo_backend.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

void main() {
  late DemoBackend backend;
  setUp(() => backend = DemoBackend());

  Future<(int, dynamic)> call(String method, String path, [Object? body]) async {
    final request = http.Request(method, Uri.parse('http://demo$path'))
      ..headers['Authorization'] = 'Bearer ${DemoBackend.accessToken}'
      ..headers['X-AFK4-Organization'] = DemoBackend.organizationId;
    if (body != null) request.body = jsonEncode(body);
    final response = await http.Response.fromStream(await backend.send(request));
    final text = utf8.decode(response.bodyBytes);
    return (response.statusCode, text.isEmpty ? null : jsonDecode(text));
  }

  test('вход любым номером и кодом 1111', () async {
    final (started, _) = await call('POST', '/api/public/register/start', {'phoneNumber': '+992930000000'});
    expect(started, 200);
    final (wrong, _) = await call('POST', '/api/public/register/confirm', {'phoneNumber': '+992930000000', 'code': '0000'});
    expect(wrong, 400);
    final (ok, _) = await call('POST', '/api/public/register/confirm', {'phoneNumber': '+992930000000', 'code': DemoBackend.smsCode});
    expect(ok, 200);
  });

  test('пополнение меняет баланс', () async {
    final (_, before) = await call('GET', '/api/me/dashboard');
    final was = PlayerDashboardDto.fromJson(before as Map<String, dynamic>).walletBalance.minorUnits;
    final (status, intent) = await call('POST', '/api/me/wallet/top-up-intent',
        {'amountMinorUnits': 5000, 'method': 'online', 'idempotencyKey': 'k1'});
    expect(status, 200);
    expect(PlayerTopUpIntentDto.fromJson(intent as Map<String, dynamic>).state, 'fulfilled');
    final (_, after) = await call('GET', '/api/me/dashboard');
    expect(PlayerDashboardDto.fromJson(after as Map<String, dynamic>).walletBalance.minorUnits, was + 5000);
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

  test('покупка пакета дороже баланса — 409, баланс не уходит в минус', () async {
    final (status, _) = await call('POST',
        '/api/me/branches/${DemoBackend.rudakiBranchId}/packages/${DemoBackend.nightPackageId}/purchase',
        {'idempotencyKey': 'p1'});
    expect(status, 409);
    final (_, dashboard) = await call('GET', '/api/me/dashboard');
    expect(PlayerDashboardDto.fromJson(dashboard as Map<String, dynamic>).walletBalance.minorUnits, greaterThanOrEqualTo(0));
  });

  test('неизвестный путь — 404 и запись в unhandled', () async {
    final (status, _) = await call('GET', '/api/me/nope');
    expect(status, 404);
    expect(backend.unhandled, ['GET /api/me/nope']);
  });
}
