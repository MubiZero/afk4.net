import 'package:afk4_customer_app/api/player_api_client.dart';
import 'package:afk4_customer_app/app.dart';
import 'package:afk4_customer_app/demo/demo_backend.dart';
import 'package:afk4_customer_app/demo/demo_data.dart';
import 'package:afk4_customer_app/organization/organization_directory.dart';
import 'package:afk4_customer_app/shell/load_failure.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Учебный режим годится для показа, только если каждый экран отвечает учебным сервером:
/// пропущенный маршрут в показе выглядел бы как «нет связи» посреди презентации.
void main() {
  late DemoBackend backend;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    backend = DemoBackend(latency: Duration.zero);
  });

  Future<void> settle(WidgetTester tester) async {
    await tester.pumpAndSettle();
    expect(backend.unhandled, isEmpty, reason: backend.unhandled.join('\n'));
    expect(find.byType(LoadFailure), findsNothing);
  }

  testWidgets('вход и обход всех вкладок без пропущенных маршрутов', (tester) async {
    await tester.pumpWidget(
      CustomerApp(
        locale: const Locale('ru'),
        directory: OrganizationDirectory(baseUrl: '', httpClient: backend),
        api: PlayerApiClient(baseUrl: '', httpClient: backend),
      ),
    );
    await settle(tester);

    // Первый запуск: вход без выбора клуба. У игрока учебного режима один клуб — после кода
    // он открывается сам.
    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.text(DemoData.clubName), findsNothing);

    await tester.enterText(find.byType(TextField).first, '+992930000000');
    await tester.tap(find.widgetWithText(FilledButton, 'Прислать код'));
    await settle(tester);
    await tester.enterText(find.byType(TextField).last, DemoBackend.smsCode);
    await tester.tap(find.widgetWithText(FilledButton, 'Войти'));
    await settle(tester);
    expect(find.text('Выберите клуб'), findsNothing);
    expect(find.text(DemoData.playerName), findsWidgets);
    // Единственный клуб открылся сам: его цвет и название теперь в приложении.
    expect(find.textContaining(DemoData.clubName), findsWidgets);

    for (final tab in ['Брони', 'Баланс', 'Профиль', 'Главная']) {
      await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)));
      await settle(tester);
    }
  });
}
