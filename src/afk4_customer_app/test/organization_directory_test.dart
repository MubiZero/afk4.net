import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'package:afk4_customer_app/organization/organization.dart';
import 'package:afk4_customer_app/organization/organization_directory.dart';

http.Client clientReturning(String body, {int status = 200, void Function(Uri)? onRequest}) =>
    _FakeClient((request) {
      onRequest?.call(request.url);
      return http.Response(
        body,
        status,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });

class _FakeClient extends http.BaseClient {
  _FakeClient(this.handler);

  final http.Response Function(http.BaseRequest request) handler;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final response = handler(request);
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
    );
  }
}

/// Принимает запрос и никогда не отвечает.
class _HangingClient extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      Completer<http.StreamedResponse>().future;
}

void main() {
  const listJson = '''
[
  {"organizationId":"11111111-1111-1111-1111-111111111111","slug":"cyberx","name":"CyberX","logoUrl":"https://cdn/x.png","accentColor":"#2cc592"},
  {"organizationId":"22222222-2222-2222-2222-222222222222","slug":"arena","name":"Arena","logoUrl":null,"accentColor":null}
]''';

  test('разбирает каталог, включая клуб без логотипа', () async {
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: clientReturning(listJson),
    );

    final clubs = await directory.search();

    expect(clubs, hasLength(2));
    expect(clubs.first.name, 'CyberX');
    expect(clubs.first.logoUrl, 'https://cdn/x.png');
    expect(clubs.last.logoUrl, isNull);
  });

  test('строка поиска уезжает в запрос, а не фильтруется на клиенте', () async {
    Uri? requested;
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: clientReturning(listJson, onRequest: (uri) => requested = uri),
    );

    await directory.search(query: 'аре');

    expect(requested!.path, '/api/public/organizations');
    expect(requested!.queryParameters['query'], 'аре');
  });

  test('пустой запрос не шлёт параметр — сервер не должен фильтровать по пустоте', () async {
    Uri? requested;
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: clientReturning(listJson, onRequest: (uri) => requested = uri),
    );

    await directory.search(query: '   ');

    expect(requested!.queryParameters.containsKey('query'), isFalse);
  });

  // Список клубов — единственный вход в приложение. Сетевой сбой должен доходить до экрана
  // как ошибка с возможностью повторить, а не как пустой список, который читается «клубов нет».
  test('ошибка сервера поднимается наверх, а не превращается в пустой список', () async {
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: clientReturning('{"error":"boom"}', status: 500),
    );

    expect(() => directory.search(), throwsA(isA<OrganizationDirectoryException>()));
  });

  // «Не дозвонились» и «ответ пришёл, но не разобрался» раньше оба приходили с пустым
  // statusCode, и экран не мог сказать игроку, что дело в его интернете. Игрок читал «не
  // удалось загрузить» как поломку клуба и шёл звонить.
  test('потеря связи отличается от прочих отказов', () async {
    final offline = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: _FakeClient((_) => throw const SocketException('нет сети')),
    );
    await expectLater(
      offline.search(),
      throwsA(isA<OrganizationDirectoryException>().having((e) => e.isOffline, 'isOffline', true)),
    );

    final broken = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: clientReturning('not json at all'),
    );
    await expectLater(
      broken.search(),
      throwsA(isA<OrganizationDirectoryException>().having((e) => e.isOffline, 'isOffline', false)),
    );
  });

  test('модель переживает круг через JSON — её кладут в хранилище устройства', () {
    const club = Organization(
      organizationId: '11111111-1111-1111-1111-111111111111',
      slug: 'cyberx',
      name: 'CyberX',
      logoUrl: 'https://cdn/x.png',
      accentColor: '#2cc592',
    );

    expect(
      Organization.fromJson(jsonDecode(jsonEncode(club.toJson())) as Map<String, dynamic>),
      club,
    );
  });

  // Сеть приняла соединение и замолчала: без предела экран выбора клуба и отзывов висел бы в
  // загрузке вечно. Подвисший запрос — это «нет связи», с кнопкой «повторить».
  test('подвисший запрос каталога кончается ошибкой «нет связи»', () async {
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: _HangingClient(),
      timeout: const Duration(milliseconds: 50),
    );

    await expectLater(
      directory.search(),
      throwsA(isA<OrganizationDirectoryException>().having((e) => e.isOffline, 'isOffline', true)),
    );
  });

  test('подвисший запрос отзывов кончается ошибкой «нет связи»', () async {
    final directory = OrganizationDirectory(
      baseUrl: 'https://api.example',
      httpClient: _HangingClient(),
      timeout: const Duration(milliseconds: 50),
    );

    await expectLater(
      directory.reviews('11111111-1111-1111-1111-111111111111'),
      throwsA(isA<OrganizationDirectoryException>().having((e) => e.isOffline, 'isOffline', true)),
    );
  });
}
