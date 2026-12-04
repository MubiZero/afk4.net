import 'package:flutter/material.dart';

import 'api/player_api_client.dart';
import 'app.dart';
import 'demo/demo_backend.dart';
import 'organization/organization_directory.dart';
import 'push/push_messages.dart';
import 'push/push_tokens.dart';

/// Адрес API задаётся при сборке: `--dart-define=AFK4_API_BASE=https://…`.
/// Пустая строка означает «тот же источник» и годится только для веб-сборки.
const String apiBase = String.fromEnvironment('AFK4_API_BASE');

/// Учебная сборка: `--dart-define=AFK4_DEMO=true`. Ветвление стоит прямо здесь, на константе,
/// поэтому в боевой сборке `buildDemoApp` и учебный сервер компилятор выбрасывает.
const bool demoMode = bool.fromEnvironment('AFK4_DEMO');

void main() => runApp(demoMode ? buildDemoApp() : buildApp());

CustomerApp buildApp({Locale? locale}) => CustomerApp(
      locale: locale,
      directory: OrganizationDirectory(baseUrl: apiBase),
      api: PlayerApiClient(baseUrl: apiBase),
      // На вебе и в тестах Firebase недоступен — там служба сама сообщает, что не поддержана,
      // и переключатель уведомлений не показывается.
      pushTokens: FirebasePushTokens(),
      pushMessages: FirebasePushMessages(),
    );

CustomerApp buildDemoApp({Locale? locale}) {
  final backend = DemoBackend();
  return CustomerApp(
    locale: locale,
    demo: true,
    directory: OrganizationDirectory(baseUrl: '', httpClient: backend),
    api: PlayerApiClient(baseUrl: '', httpClient: backend),
  );
}
