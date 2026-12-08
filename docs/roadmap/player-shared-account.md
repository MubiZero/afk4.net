# Срез 0, часть 2: общий аккаунт игрока на все клубы AFK4 (план)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** человек входит один раз и видит все свои клубы; деньги (баланс, пакеты, бонусы, история) остаются у каждого клуба; клуб видит только своих гостей.

**Spec:** `docs/design/2026-12-04-player-product-design.md` (срез 0, раздел 7: «общий аккаунт, деньги раздельно»).

## Что уже есть (разведка 08.12, проверено чтением кода)

Основа общего аккаунта сделана в августе (волна 1, #182). Перенос данных тогда отменили: живых пользователей не было.

| Что | Где |
|---|---|
| Личность платформы: телефон (уникален), имя, язык, день рождения, сетевой ПИН, сетевой запрет | `Data/PlatformPersonEntity.cs`, индекс `IX_platform_persons_PhoneNumber` |
| Счёт в клубе (деньги, стаж, долг) ссылается на личность; пара личность + организация уникальна, счёт без личности (гость стойки) допустим | `Data/PlayerAccountEntity.cs`, `PlatformDbContext.cs:752` |
| Токены выдаются личности, клуб выбирается заголовком `X-AFK4-Organization`, старым клиентам закреплённый клуб | `Identity/PlayerAuthenticationMiddleware.cs`, `EfPlayerClubAccountResolver.cs` |
| Вход по SMS и по сетевому ПИН, в том числе на ПК клуба | `EfPlatformRegistrationService.cs`, `EfPlatformPinService.cs`, `Devices/DevicePlayerSignInService.cs` |
| Первое действие в клубе открывает счёт или подшивает карточку стойки с тем же номером; закрытая карточка закрывает клуб | `Players/EfPlayerClubMembershipService.cs` |
| `GET /api/me` перечисляет счета во всех клубах с балансами | `Endpoints/MeEndpoints.cs:28` |
| Пуш-токен на каждый счёт человека | миграция `PushTokenPerClubAccount` |
| Стойка видит личность за карточкой и репутацию с порогами приватности | `OperatorPlayerIdentityProjectionTests.cs`, Ф9 волны 1 |
| Приложение: клуб меняется без выхода, выбор показывает «мои клубы» | `afk4_customer_app/lib/app.dart` (`_changeClub`, `ClubPickerScreen.myClubs`) |

## Что недостроено (из-за этого аккаунт пока не «один»)

1. **Стойка пишет телефон как ввели.** `EfBillingCommandService.cs:72,124` хранит `"+992 93 000 00 00"` с пробелами, а связка ищет канонический `+992930000000`. Человек из приложения не находит свою карточку и получает вторую: деньги делятся надвое. Импорт гостей (`GuestImport.cs`) уже нормализует, создание и правка карточки нет.
2. **Карточки стойки в других клубах не видны после входа.** Подшиваются только при первом действии в этом клубе, поэтому в `/api/me` гость не видит баланс, который ему уже положили у стойки.
3. **Два источника одного поля.** Оператор может сменить телефон подшитой карточки (`UpdatePlayerAccountAsync`), и карточка разойдётся с личностью. Язык живёт и у личности (`PATCH /api/me`), и у счёта (`PATCH /api/me/profile`).
4. **Хвосты клубного входа.** Таблицы `player_credentials`, `player_access_tokens`, `player_refresh_tokens`, ветка старого токена в middleware и `/api/public/player/refresh`, маршруты `/api/me/phone/*`, в приложении `VerifyPhoneGate` и `phone_verification_sheet.dart`. Старый refresh сам себя продлевает (`OpaquePlayerTokenService.cs:99`), то есть живёт вечно, если клиент жив.
5. **Приложение просит клуб до входа** (`app.dart:399`): при общем аккаунте сначала вход, потом «мои клубы».

## Global Constraints

- Деньги не переезжают и не сливаются между клубами: ни одна задача не пишет в `ledger_entries` и не меняет `OrganizationId` счёта.
- Клуб видит только счета своей организации. Личность другим клубам не раскрывается сверх того, что уже отдаёт репутация Ф9.
- Схема меняется по expand/contract: новый код сначала читает и пишет так, чтобы работала и старая схема; таблицы удаляются отдельным релизом, после того как ни одна выкаченная версия на них не смотрит. Миграции применяются на старте API (`Program.cs:648`).
- Отказы входа неразличимы, как в волне 1 (`401` без тела на неверный ПИН, незнакомый номер и закрытую личность).
- Контракты меняются в C# DTO, TS и Dart генерируются. Строки только из `locales/{ru,en,tg}.json`, таджикский настоящий, без длинного тире.
- Новых зависимостей нет.

## Review Focus

- Телефон стойки после правки сравнивается с личностью побайтно: `"93 000 00 00"`, `"+992-93-000-00-00"` и `"992930000000"` дают одну строку (тест A1).
- Подшивка при входе не открывает новых счетов и не трогает закрытые карточки: гость, закрытый клубом X, после входа клуба X не видит, и вход в клуб X на ПК отказывает (тест B1).
- Две живые карточки с одним номером в одном клубе: подшивается та же, что выбрал бы `EnsureAsync` (одно правило в одном месте, тест B1).
- Клуб A по поиску, карточке, заявке и отчётам не получает ни строки счёта клуба B того же человека (тест D1).
- Удаление старых таблиц идёт релизом позже кода, который их перестал читать; в первом релизе старый refresh отвечает `401`, а не `500` (C1, C2).

---

## Часть A. Один телефон в одной форме

### Task A1: стойка хранит канонический номер

**Files:**
- Modify: `src/AFK4.Platform.Api/Billing/EfBillingCommandService.cs` (создание `:72`, правка `:124`)
- Test: `tests/AFK4.Platform.Api.Tests/Players/CounterCardPhoneTests.cs`

- [ ] **Step 1: тесты.** Создание с `"93 000 00 00"` хранит `+992930000000`; правка так же; ненормализуемый номер (`"12345"`) отвечает `400` с кодом `invalid_phone` (новая константа в `AFK4.Shared.Contracts`, рядом с кодами карточки), пустой номер допустим (гость без телефона). Карточка с номером в другой записи после входа человека с тем же номером подшивается (`EnsureAsync`).
- [ ] **Step 2:** `scripts/run-dotnet-tests.sh tests/AFK4.Platform.Api.Tests -class '*CounterCardPhoneTests'`: FAIL.
- [ ] **Step 3:** в обоих местах `PhoneNumberNormalizer.ToE164(PhoneNumberNormalizer.Normalize(...))`; Панель показывает отказ по коду (`NewClientModal.tsx`, `EditProfileModal.tsx`, строка `op.players.actions.invalidPhone`).
- [ ] **Step 4:** тот же запуск и `cd src/AFK4.OrganizationAdmin.Web && bun test src/players`: PASS.
- [ ] **Step 5:** commit `Карточка гостя хранит номер в одной форме с личностью`.

### Task A2: старые номера приводятся к той же форме

**Files:**
- Create: миграция `NormalizePlayerAccountPhones` (`dotnet ef migrations add`, только `migrationBuilder.Sql`)
- Test: `tests/AFK4.Platform.Api.Tests/Data/NormalizePlayerAccountPhonesMigrationTests.cs` (Postgres, как `PostgresClubMembershipConcurrencyTests.cs`)

- [ ] **Step 1: тест** на настоящем Postgres: строки `"+992 93 000 00 00"`, `"930000000"`, `"+7 (912) 000-00-00"`, `"мусор"`, `NULL` после миграции дают `+992930000000`, `+992930000000`, `+79120000000`, `"мусор"` (не трогаем, считаем), `NULL`. Повторный запуск ничего не меняет.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** один `UPDATE player_accounts SET "PhoneNumber" = …` по правилу `PhoneNumberNormalizer` (цифры через `regexp_replace`, девять цифр получают `992`, 11–15 цифр получают `+`, остальное как было) с `WHERE` только по изменяемым строкам. Таблица мала (клубов единицы); если на проде больше 100 тыс. строк, тот же запрос пачками по `PlayerAccountId`. Down пустой: старая запись номера не нужна никому.
- [ ] **Step 4:** PASS; `scripts/verify.sh --fast`.
- [ ] **Step 5:** commit `Старые номера карточек приведены к форме личности`.

Порядок выката: A1 и A2 в одном релизе безопасны (A1 пишет новую форму, A2 чинит старую, старый код читает любую).

## Часть B. Вошёл, и видишь все свои клубы

### Task B1: подшивка карточек стойки при входе

**Files:**
- Modify: `src/AFK4.Platform.Api/Players/EfPlayerClubMembershipService.cs` (вынести выбор карточки в `ClaimCounterCardsAsync(PlatformPersonEntity person, CancellationToken)`; `EnsureAsync` зовёт тот же выбор)
- Modify: `src/AFK4.Platform.Api/Identity/EfPlatformRegistrationService.cs` (после подтверждения кода), `EfPlatformPinService.cs` (после успешного ПИН, публичный вход и вход на ПК)
- Test: `tests/AFK4.Platform.Api.Tests/Players/PlayerClubMembershipServiceTests.cs`, `tests/AFK4.Platform.Api.Tests/Identity/PlatformRegistrationEndpointTests.cs`

Зависит от решения владельца 1. Если «только при первом действии», задача сводится к тестам, что `/api/me` честно не показывает неподшитые клубы.

- [ ] **Step 1: тесты.** (a) карточки стойки с номером человека в клубах X и Y после входа видны в `GET /api/me` с балансами; (b) в клубе Z карточка закрыта: Z в списке нет, вход на ПК клуба Z отвечает `SignInRefused`, в клубе X вход работает; (c) в клубе X две живые карточки: подшита та, за которой играли последней, вторая осталась ничейной; (d) человек без подтверждённого телефона (`PhoneVerifiedAtUtc == null`) ничего не подшивает; (e) повторный вход ничего не меняет; (f) ответ входа одинаков по времени и телу с карточками и без (подшивка после выдачи токена в той же транзакции не нужна, отказ подшивки не роняет вход).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать; гонку со стойкой держит уникальный индекс `(PlatformPersonId, OrganizationId)`, как в `EnsureAsync`. При подшивке `PhoneNumber` карточки уже равен номеру личности (A1, A2).
- [ ] **Step 4:** PASS; `PostgresClubMembershipConcurrencyTests` тоже.
- [ ] **Step 5:** commit `Вход подшивает карточки стойки во всех клубах`.

### Task B2: телефон подшитой карточки принадлежит личности

**Files:**
- Modify: `src/AFK4.Platform.Api/Billing/EfBillingCommandService.cs` (`UpdatePlayerAccountAsync`)
- Modify: `src/AFK4.OrganizationAdmin.Web/src/players/EditProfileModal.tsx` (поле телефона только для чтения у карточки с `platformPersonId`, подпись «Номер из аккаунта AFK4»)
- Modify: `locales/{ru,en,tg}.json` (`op.players.profile.phoneFromAccount`)
- Test: `tests/AFK4.Platform.Api.Tests/Players/CounterCardPhoneTests.cs`, `EditProfileModal.test.tsx`

- [ ] **Step 1: тесты.** Правка подшитой карточки с другим номером: `409 phone_owned_by_person`, имя при этом меняется (имя карточки клубное, решение владельца 2). Тот же номер в другой записи принимается. Карточка без личности правится как раньше.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать, `bun run gen` в `packages/i18n`. **Step 4:** PASS (`dotnet` и `bun test src/players`).
- [ ] **Step 5:** commit `Телефон карточки из аккаунта AFK4 меняет только сам человек`.

### Task B3: язык у одной стороны

**Files:**
- Modify: `src/AFK4.Platform.Api/Endpoints/PlayerSelfServiceEndpoints.cs:60` (`PATCH /api/me/profile`: `PreferredLocale` пишется в личность; поле счёта больше не пишется)
- Test: `tests/AFK4.Platform.Api.Tests/Identity/PlayerAuthenticationContextTests.cs` или соседний профильный

- [ ] **Step 1: тест.** Язык, сменённый через `/api/me/profile` в клубе X, виден в `GET /api/me` и в профиле клуба Y. Согласие на рекламу остаётся клубным (это согласие конкретному клубу).
- [ ] **Step 2–4:** FAIL, реализовать, PASS. Колонка `player_accounts.PreferredLocale` остаётся для карточек без личности.
- [ ] **Step 5:** commit `Язык игрока один на все клубы`.

## Часть C. Убрать клубный вход (contract, два релиза)

### Task C1: релиз N, код перестаёт читать старое

**Files:**
- Modify: `Identity/PlayerAuthenticationMiddleware.cs` (без ветки `tokenService.ValidateAsync`), `Endpoints/AuthEndpoints.cs:205` (refresh только личности), `Endpoints/PlayerSelfServiceEndpoints.cs` (удалить `/api/me/phone/*`), `Program.cs:180`
- Delete: `Identity/OpaquePlayerTokenService.cs`, `Identity/EfPlayerPhoneVerificationService.cs`, `IPlayerPhoneVerificationService.cs`
- Modify: `Platform/Offboarding/OrganizationPurgeService.cs` (без `PlayerCredentials`)
- App: delete `lib/phone/verify_phone_gate.dart`, `phone_verification_sheet.dart` (`resend_countdown.dart` остаётся: его зовёт экран входа); `wallet_card.dart`, `wallet_screen.dart`, `player_api_client.dart:273`, `demo_backend.dart`; строки `customer.phone.*`, которые больше никто не зовёт
- Test: соответствующие тесты удаляются; новый в `PlayerAuthenticationContextTests.cs`

- [ ] **Step 1: тест.** Старый refresh (строка из `player_refresh_tokens`) на `/api/public/player/refresh` отвечает `401`, старый access на `/api/me` отвечает `401`.
- [ ] **Step 2:** FAIL. **Step 3:** удалить. DbSet и сущности старых таблиц остаются в модели до C2, чтобы миграция этого релиза была пустой.
- [ ] **Step 4:** `scripts/verify.sh --all` (dotnet, web, flutter): PASS.
- [ ] **Step 5:** commit `Клубный вход игрока убран: только аккаунт AFK4`.

### Task C2: релиз N+1, таблицы удаляются

**Files:**
- Delete: `Data/PlayerCredentialEntity.cs`, `PlayerAccessTokenEntity.cs`, `PlayerRefreshTokenEntity.cs`, их блоки в `PlatformDbContext.cs:775-800`
- Create: миграция `DropClubPlayerCredentials` (`DROP TABLE` трёх таблиц)

- [ ] **Step 1:** тест схемы (как `Data/*SchemaTests.cs`): таблиц нет.
- [ ] **Step 2–4:** FAIL, миграция, PASS.
- [ ] **Step 5:** commit `Таблицы клубного входа игрока удалены`.

Выкатывать только после того, как релиз с C1 стоит на staging (и на проде, если он к тому времени отделён). Иначе старый экземпляр во время выката упрётся в удалённую таблицу.

## Часть D. Приватность и клиенты

### Task D1: клуб не видит чужой клуб

**Files:**
- Test: `tests/AFK4.Platform.Api.Tests/Players/SharedAccountPrivacyTests.cs`

- [ ] **Step 1: тест** (без правок кода, если зелёный сразу): человек со счетами в A и B, у каждого свой баланс, пакет, бонус, история, в B карточка закрыта. Сотрудник A: поиск по номеру, карточка, история, заявки, отчёт по гостям не содержат `PlayerAccountId`, сумм и факта закрытия из B; репутация отдаёт только то, что разрешают пороги Ф9. Игрок в клубе A (`X-AFK4-Organization: A`) не получает денег B ни на одном `/api/me/*`, кроме сводки `GET /api/me`.
- [ ] **Step 2:** если красный, чинить в корне (фильтр по `OrganizationId` в проекции), а не в тесте.
- [ ] **Step 3:** commit `Тест: общий аккаунт не открывает клубу чужие данные`.

### Task D2: приложение, сначала вход, потом клуб

Макет показать владельцу до кода (раздел 8 дизайна). Полный поиск клуба с картой остаётся срезу 4.

**Files:**
- Modify: `src/afk4_customer_app/lib/app.dart` (порядок: сессии нет, значит `SignInScreen` без клуба; после входа один клуб в `me.clubs` выбирается сам, несколько или ноль открывают `ClubPickerScreen` с «моими клубами» сверху)
- Modify: `lib/auth/sign_in_screen.dart` (`organization` необязателен, без клуба нейтральная шапка AFK4)
- Test: `test/app_shell_test.dart`, `test/demo/demo_walkthrough_test.dart` (учебный сервер из части 1)

- [ ] **Step 1: тесты.** Первый запуск: экран входа без выбора клуба; после входа с одним клубом сразу его главная; с двумя выбор, где оба наверху с балансами; смена клуба не просит вход.
- [ ] **Step 2–4:** FAIL, реализовать, `flutter test` весь пакет PASS, скриншоты учебного режима владельцу.
- [ ] **Step 5:** commit `Приложение игрока: сначала вход, потом клуб`.

Оболочка ПК не меняется: вход уже по сетевому ПИН и токену личности, ПК знает свой клуб, первый вход в новом клубе открывает счёт (`EnsureAsync`). Проверка: тест B1 (b) и `DevicePlayerSignInEndpointTests`.

## Решения владельца (08.12.2026)

1. **Подшивка карточек стойки:** при каждом входе, во всех клубах. Номер доказан SMS; чужой номер, вбитый оператором, исправляет клуб (Панель показывает «из аккаунта AFK4»).
2. **Имя в Панели:** клубное имя карточки, рядом мелко имя из аккаунта.
3. **Две карточки на один номер в одном клубе:** подшивается последняя игравшая; слияние денег отдельной кнопкой, только по просьбе клуба, с аудитом.
4. **Смена номера (потерял SIM): до пилота.** Нужна часть E ниже.

## Часть E. Смена номера аккаунта (до пилота)

### Task E1: игрок меняет номер сам
- Подтверждение кодом на новый номер и ПИН (или код на старый, если он доступен); общий OTP-store сервера.
- Новый номер не занят другой личностью; карточки клубов переезжают вместе с личностью, телефон карточек обновляется в той же транзакции.
- Защита от угона: лимиты попыток, уведомление на старый номер, аудит, отказ при активной сессии на ПК.
- Заданный PIN меняется только нынешним PIN (тот же счётчик промахов, что у ПК) или кодом из SMS на номер
  аккаунта; PIN моложе суток (`PhoneChange:FreshPinHold`) номер не меняет.
- Тесты first: занятый номер, неверный код, гонка двух смен, клуб видит новый номер.

### Task E2: смена номера поддержкой
- Для потерянной SIM без ПИН: действие в Control с причиной и аудитом, тот же сервис, что E1.
  Своё право платформы `platform.people.phone.change`, у встроенной роли поддержки оно есть.
- Решение по проверке личности (документ у стойки клуба) за владельцем платформы.

## После плана

Следующая часть среза 0: выдачи «всё для экрана» для простоя и сессии. Профиль игрока на сервере (язык, громкость, любимые игры) для среза 2 ложится на личность, не на счёт.
