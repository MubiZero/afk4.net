# Срез 0, часть 1: учебный режим приложения и токены из одного источника — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** приложение игрока можно открыть и пролистать без живого API, а цвета оболочки ПК и приложения берутся из одного файла.

**Architecture:** учебный режим: сервер в памяти (`http.BaseClient`) внутри `lib/demo`, включается константой сборки `AFK4_DEMO`; без неё Dart выкидывает ветку из сборки. Токены: источник `packages/tokens/tokens.css`, скрипт bun генерирует `tokens.g.dart` для Flutter, тест держит его свежим.

**Tech Stack:** Flutter (Dart 3.11, `package:http`), bun + TypeScript. Новых зависимостей нет.

**Spec:** `docs/design/2026-12-04-player-product-design.md` (срез 0, раздел 8).

Части A и B независимы, можно делать параллельно.

## Global Constraints

- Новых пакетов в `pubspec.yaml` и `package.json` не добавлять.
- Строки интерфейса только из `locales/{ru,en,tg}.json`, ключи `customer.*`; ARB генерируется `cd packages/i18n && bun run gen`. Таджикский пишется настоящий, без копий ru. Без длинного тире.
- Боевая сборка (без `--dart-define=AFK4_DEMO=true`) ведёт себя ровно как сейчас.
- Генерируемые файлы руками не править.

## Review Focus

- Экран вызывает маршрут, которого учебный сервер не знает: экран не должен молча показать «ошибка сети»; тест A2 падает, называя путь.
- Учебный режим в боевой сборке: флаг выключен, `DemoBackend` не подключён (тест A3).
- Деньги в учебном режиме меняются от действий (пополнение, бронь, покупка пакета) и не уходят в минус: тест A1.
- Полупрозрачные цвета `rgba(…)` из CSS переходят в Dart с правильной альфой: тест B1 (`0.86` → `0xDB`).
- Токен в CSS переименован или удалён: генерация падает на Dart-стороне при компиляции, а не тихо оставляет старый цвет (тест свежести B2).

---

## Часть A. Учебный режим приложения

### Task A1: сервер в памяти

**Files:**
- Create: `src/afk4_customer_app/lib/demo/demo_backend.dart`
- Create: `src/afk4_customer_app/lib/demo/demo_data.dart` (клубы, тарифы, пакеты, игры, история)
- Test: `src/afk4_customer_app/test/demo/demo_backend_test.dart`

**Interfaces:**
- Produces: `class DemoBackend extends http.BaseClient` с полями `static const String smsCode = '1111'`, `final List<String> unhandled` (пути `'МЕТОД /путь'`, на которые не нашлось ответа), `double walletBalance`.
- Образец устройства: `integration_test/support/fake_backend.dart` (состояние в памяти, ответ строкой и кодом, UTF-8). Ответы строятся по DTO из `lib/api/contracts.dart` (`toJson`), не руками собранными картами, чтобы расхождение с контрактом ловил компилятор.

Данные: сеть «Орбита», два зала (Душанбе, Рудаки и Сомони), 24 места в каждом, часть занята; игрок «Фаридун», баланс 45 сомони, один активный пакет, три визита в истории, одна бронь на завтра; тарифы и пакеты по три штуки; турниры и друзья пустые (скрыты по решению дизайна).

- [ ] **Step 1: тесты**

```dart
test('вход любым номером и кодом 1111', ...)          // POST /api/public/register/start → 200; confirm с '1111' → 200, с '0000' → 400
test('пополнение меняет баланс', ...)                   // POST /api/me/wallet/top-up-intent → баланс +50 в GET /api/me/dashboard
test('бронь появляется в списке', ...)                  // POST /api/me/reservations → GET /api/me/reservations содержит её
test('покупка пакета дороже баланса — 409', ...)        // баланс не уходит в минус
test('неизвестный путь — 404 и запись в unhandled', ...) // GET /api/me/nope → 404, unhandled == ['GET /api/me/nope']
```

- [ ] **Step 2:** `cd src/afk4_customer_app && flutter test test/demo/demo_backend_test.dart` — FAIL (нет файла).
- [ ] **Step 3:** реализовать `DemoBackend.send` маршрутизацией по методу и пути; покрыть все пути, которые зовут `PlayerApiClient` и `OrganizationDirectory` (список: `grep -o "'/api/[^']*" lib/api/player_api_client.dart lib/organization/organization_directory.dart`).
- [ ] **Step 4:** тот же запуск — PASS.
- [ ] **Step 5:** commit `Приложение игрока: учебный сервер в памяти`.

### Task A2: каждый экран отвечает учебным сервером

**Files:**
- Test: `src/afk4_customer_app/test/demo/demo_walkthrough_test.dart`

**Interfaces:**
- Consumes: `DemoBackend` из A1; `CustomerApp(directory:, api:)` из `lib/app.dart` с `OrganizationDirectory(baseUrl: '', httpClient: backend)` и `PlayerApiClient(baseUrl: '', httpClient: backend)`; хранилища подменяются как в существующих тестах (`test/app_shell_test.dart`).

- [ ] **Step 1:** тест: запуск приложения → выбор клуба «Орбита» → вход `+992 93 000 00 00`, код `1111` → обход всех вкладок нижней панели и открытие кошелька, броней, истории, профиля. В конце `expect(backend.unhandled, isEmpty, reason: backend.unhandled.join('\n'))` и ни одного виджета ошибки загрузки (`LoadFailure`).
- [ ] **Step 2:** запуск — FAIL с перечнем непокрытых путей.
- [ ] **Step 3:** дописать ответы в `DemoBackend` до зелёного.
- [ ] **Step 4:** запуск — PASS.
- [ ] **Step 5:** commit `Приложение игрока: учебный сервер покрывает все экраны`.

### Task A3: включение флагом и полоса «Учебный режим»

**Files:**
- Modify: `src/afk4_customer_app/lib/main.dart`
- Create: `src/afk4_customer_app/lib/demo/demo_banner.dart`
- Modify: `locales/{ru,en,tg}.json` (ключи `customer.demo.banner`, `customer.demo.codeHint`)
- Modify: `src/afk4_customer_app/README.md` (как собрать и открыть учебный режим)
- Test: `src/afk4_customer_app/test/demo/demo_mode_test.dart`

**Interfaces:**
- Produces: `const bool demoMode = bool.fromEnvironment('AFK4_DEMO');` в `main.dart`; при `true` оба клиента получают один `DemoBackend`, Firebase не подключается (`pushTokens: null`, `pushMessages: null`), приложение обёрнуто `DemoBanner`, где написано «Учебный режим: данные выдуманы, код входа 1111».

- [ ] **Step 1:** тесты: `DemoBanner` показывает текст из l10n на ru и tg; `main.dart` без флага создаёт `PlayerApiClient` без `httpClient` (проверка через выделенную функцию `CustomerApp buildApp({required bool demo})`, тест на `demo: false` — у клиента нет `DemoBackend`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать `buildApp`, баннер, строки; `bun run gen` в `packages/i18n`.
- [ ] **Step 4:** `flutter test` (весь пакет) и `flutter build web --release --dart-define=AFK4_DEMO=true` — PASS, сборка открывается `python3 -m http.server -d build/web 8080`, вход кодом 1111 работает. Скриншоты главных экранов в `/tmp/…/scratchpad/shots/app-*.png`.
- [ ] **Step 5:** commit `Приложение игрока: учебный режим по флагу AFK4_DEMO`.

## Часть B. Токены из одного источника

### Task B1: светлая тема игрока в источнике и генератор Dart

**Files:**
- Modify: `packages/tokens/tokens.css` (новый блок `[data-theme="player-light"]` со значениями светлой темы из `lib/theme/app_theme.dart:43-55`, имена как у `[data-theme="player"]`)
- Create: `packages/tokens/scripts/generate-dart.ts`
- Modify: `packages/tokens/package.json` (`"gen:dart": "bun scripts/generate-dart.ts"`)
- Create (генерируется): `src/afk4_customer_app/lib/theme/tokens.g.dart`
- Test: `packages/tokens/generate-dart.test.ts`

**Interfaces:**
- Produces: `export function cssBlockToDart(css: string, selector: string, className: string): string` и в Dart `abstract final class PlayerTokensDark` / `PlayerTokensLight` с `static const Color` на каждый цветовой токен блока: имя в camelCase без `--` (`--surface-canvas` → `surfaceCanvas`). Не-цвета (тени, `--accent-rgb`, `color-scheme`) пропускаются.

- [ ] **Step 1: тесты**

```ts
expect(cssBlockToDart(':root[data-theme="player"]{--surface-canvas:#080c0b;}', '[data-theme="player"]', 'PlayerTokensDark'))
  .toContain('static const Color surfaceCanvas = Color(0xFF080C0B);');
expect(/* --text-strong: rgba(242, 251, 248, 0.86) */).toContain('Color(0xDBF2FBF8)');
expect(/* --shadow-card: 0 1px 0 … */).not.toContain('shadowCard');
expect(() => cssBlockToDart(css, '[data-theme="nope"]', 'X')).toThrow();
```

- [ ] **Step 2:** `cd packages/tokens && bun test` — FAIL.
- [ ] **Step 3:** реализовать; альфа `Math.round(a * 255)`; шапка файла `// Сгенерировано packages/tokens/scripts/generate-dart.ts. Не править руками.`
- [ ] **Step 4:** `bun test` — PASS; `bun run gen:dart` создаёт `tokens.g.dart`.
- [ ] **Step 5:** commit `Токены: светлая тема игрока и генерация цветов для Flutter`.

### Task B2: приложение берёт цвета из токенов, свежесть под тестом

**Files:**
- Modify: `src/afk4_customer_app/lib/theme/app_theme.dart:21-55`, `lib/theme/app_palette.dart` (литералы цветов, у которых есть токен, заменить на `PlayerTokensDark.*` / `PlayerTokensLight.*`)
- Test: `packages/tokens/generate-dart.test.ts` (свежесть), `src/afk4_customer_app/test/theme/app_theme_tokens_test.dart`
- Modify: `.github/workflows/pr-verification.yml` рядом со строкой `(cd packages/i18n && bun run gen)` — добавить `(cd packages/tokens && bun run gen:dart)` и проверку чистого `git diff` так же, как для ARB.

- [ ] **Step 1:** тесты: (a) bun — вывод генератора равен файлу `tokens.g.dart` на диске; (b) Dart — `AppTheme.dark().colorScheme.surface == PlayerTokensDark.surfaceElevated`, `scaffoldBackgroundColor == PlayerTokensDark.surfaceCanvas`, то же для светлой.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** заменить литералы. Расхождение `_darkControl` `0xFF6E807B` против CSS `#6f827c` решается в пользу CSS (источник). Цвета без токена (`violet`, тосты) остаются литералами с комментарием, почему.
- [ ] **Step 4:** `flutter test` (весь пакет), `cd packages/tokens && bun test`, `dotnet test --project tests/AFK4.Agent.Service.Tests` (он читает workflow дословно) — PASS.
- [ ] **Step 5:** commit `Приложение игрока: цвета темы из общих токенов`.

## После плана

Учебный режим даёт скриншоты приложения для макетов среза 1. Следующие части среза 0 (отдельные планы): общий аккаунт игрока (сначала разведка: вход уже платформенный, `/api/me` перечисляет счета в клубах), выдачи «всё для экрана», каркас новой оболочки после утверждения макетов.
