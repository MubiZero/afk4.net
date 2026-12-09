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
    final app = buildDemoApp(locale: const Locale('ru'));
    expect(app.pushTokens, isNull);
    await tester.pumpWidget(app);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    // Первый экран — вход без клуба; клуб игрока придёт после кода (см. demo_walkthrough_test).
    expect(find.text('Вход'), findsOneWidget);
    expect(find.text(DemoData.clubName), findsNothing);
    expect(find.textContaining('Учебный режим'), findsOneWidget);
    expect(find.textContaining(DemoBackend.smsCode), findsOneWidget);
  });

  testWidgets('на таджикском полоса тоже есть', (tester) async {
    await tester.pumpWidget(buildDemoApp(locale: const Locale('tg')));
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.textContaining('Реҷаи омӯзишӣ'), findsOneWidget);
  });

  testWidgets('боевая сборка не отвечает учебным клубом', (tester) async {
    final app = buildApp();
    expect(app.demo, isFalse);
    expect(app.pushTokens, isNotNull);
    await tester.pumpWidget(app);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    // В тестах настоящая сеть отвечает 400 на всё: учебный клуб мог прийти только из DemoBackend.
    expect(find.text(DemoData.clubName), findsNothing);
    expect(find.textContaining('Учебный режим'), findsNothing);
  });
}
