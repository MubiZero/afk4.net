import 'package:afk4_customer_app/demo/demo_backend.dart';
import 'package:afk4_customer_app/demo/demo_data.dart';
import 'package:afk4_customer_app/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
  });

  testWidgets('учебная сборка ходит в учебный сервер и говорит об этом', (tester) async {
    final app = buildApp(demo: true, locale: const Locale('ru'));
    expect(app.pushTokens, isNull);
    await tester.pumpWidget(app);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    // Список клубов пришёл без сети: значит, каталог ходит в учебный сервер.
    expect(find.text(DemoData.clubName), findsOneWidget);
    expect(find.textContaining('Учебный режим'), findsOneWidget);
    expect(find.textContaining(DemoBackend.smsCode), findsOneWidget);
  });

  testWidgets('на таджикском полоса тоже есть', (tester) async {
    await tester.pumpWidget(buildApp(demo: true, locale: const Locale('tg')));
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.textContaining('Реҷаи омӯзишӣ'), findsOneWidget);
  });

  test('боевая сборка учебного сервера не знает', () {
    final app = buildApp(demo: false);
    expect(app.demo, isFalse);
    expect(app.pushTokens, isNotNull);
  });
}
