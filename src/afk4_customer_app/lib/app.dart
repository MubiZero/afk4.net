import 'dart:async';
import 'dart:io' show Platform;

import 'package:app_links/app_links.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import 'api/contracts.dart';
import 'api/player_api_client.dart';
import 'auth/player_session.dart';
import 'auth/player_session_store.dart';
import 'auth/sign_in_screen.dart';
import 'demo/demo_banner.dart';
import 'shell/app_shell.dart';
import 'l10n/locale_preference_store.dart';
import 'l10n/localization_setup.dart';
import 'organization/club_picker_screen.dart';
import 'organization/organization.dart';
import 'organization/organization_directory.dart';
import 'organization/selected_organization_store.dart';
import 'play/pc_sign_in_screen.dart';
import 'push/push_messages.dart';
import 'push/push_service.dart';
import 'push/push_tokens.dart';
import 'theme/ambient_background.dart';
import 'theme/app_theme.dart';
import 'theme/theme_preference_store.dart';

/// Название продукта в тексте — «AFK4.NET», как во всей системе (решение владельца 29.09): не
/// переводится и не склоняется. Заглавными `AFK4.NET` пишется только словесный знак логотипа
/// (`BrandMark`) — это рисунок, а не текст. Название конкретного клуба приходит с сервера и живёт
/// отдельно от него.
const String brandName = 'AFK4.NET';

/// Потолок системного масштаба шрифта.
///
/// Крупный шрифт в системе — настройка доступности, и приложение её слышит до двукратного
/// увеличения (решение владельца 29.09; раньше потолок был 1,3, и человеку с «крупным» шрифтом
/// телефона приложение отвечало мелким). Экраны свёрстаны под это: строки переносятся, кнопки
/// растут в высоту, и тест крупного шрифта проходит все экраны и листы. Выше двух текст не
/// растёт: там уже ломается не вёрстка, а сама возможность увидеть экран целиком.
const double maxTextScale = 2.0;

/// Корень клиентского приложения.
///
/// Оформление по умолчанию тёмное: у клуба ночная аудитория, и светлая системная тема телефона
/// не повод слепить того, кто держит его в тёмном зале. Светлое и «как в системе» игрок
/// выбирает сам, в профиле. Язык — выбранный в профиле, иначе язык устройства с откатом на
/// русский.
class CustomerApp extends StatefulWidget {
  const CustomerApp({
    super.key,
    this.locale,
    required this.directory,
    required this.api,
    this.selectedOrganizationStore = const SelectedOrganizationStore(),
    this.sessionStore = const PlayerSessionStore(),
    this.localeStore = const LocalePreferenceStore(),
    this.themeStore = const ThemePreferenceStore(),
    this.pushTokens,
    this.pushMessages,
    this.demo = false,
  });

  /// Жёстко задаётся только тестами: перебивает и выбор игрока, и язык устройства.
  final Locale? locale;
  final OrganizationDirectory directory;
  final PlayerApiClient api;
  final SelectedOrganizationStore selectedOrganizationStore;
  final PlayerSessionStore sessionStore;
  final LocalePreferenceStore localeStore;
  final ThemePreferenceStore themeStore;

  /// Откуда берётся адрес телефона для пушей. Тесты подставляют свой — настоящий Firebase
  /// в проверке того, что при выходе токен снимается, участвовать не должен.
  final PushTokens? pushTokens;

  /// Входящие уведомления. null — приходить нечему: веб или тест без подмены.
  final PushMessages? pushMessages;

  /// Учебная сборка: над приложением полоса «Учебный режим» с кодом входа.
  final bool demo;

  @override
  State<CustomerApp> createState() => _CustomerAppState();
}

class _CustomerAppState extends State<CustomerApp> {
  /// Язык, выбранный игроком в профиле. null — выбора не было, берётся язык устройства.
  Locale? _chosen;

  /// Оформление, выбранное игроком. Пока он не выбирал — тёмное.
  ThemeMode _themeMode = ThemePreferenceStore.fallback;

  /// Цвет выбранного клуба. Приложение носит его, пока игрок в этом клубе: заведение он
  /// узнаёт по цвету раньше, чем прочитает название. null — клуб не выбран или цвет не задан,
  /// тогда остаётся фирменный emerald.
  Color? _clubColor;

  @override
  void initState() {
    super.initState();
    _restoreLocale();
    _restoreThemeMode();
  }

  Future<void> _restoreThemeMode() async {
    final saved = await widget.themeStore.read();
    if (mounted && saved != null) setState(() => _themeMode = saved);
  }

  /// Оформление применяется сразу и пишется на устройство: это настройка этого телефона,
  /// а не человека, и серверу о ней знать незачем.
  Future<void> _chooseThemeMode(ThemeMode mode) async {
    setState(() => _themeMode = mode);
    await widget.themeStore.write(mode);
  }

  Future<void> _restoreLocale() async {
    final saved = await widget.localeStore.read();
    if (mounted && saved != null) setState(() => _chosen = saved);
  }

  void _useClubColor(Organization? organization) {
    final color = AppTheme.parseBrandColor(organization?.accentColor);
    // Пересборка темы — это перерисовка всего приложения, поэтому только при настоящей смене.
    if (color != _clubColor) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) setState(() => _clubColor = color);
      });
    }
  }

  Future<void> _chooseLocale(Locale locale) async {
    setState(() => _chosen = locale);
    await widget.localeStore.write(locale);
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      // Бренд не локализуется — см. docs/product/copy-voice-and-terminology.md.
      title: brandName,
      debugShowCheckedModeBanner: false,
      // Какое из двух показать, решает выбор игрока в профиле, а без выбора — тёмное: это
      // игровая витрина, её смотрят в зале и ночью, и весь визуальный строй — свет, свечение
      // акцента, контраст цифр — построен на тёмном.
      theme: AppTheme.light(clubColor: _clubColor),
      darkTheme: AppTheme.dark(clubColor: _clubColor),
      themeMode: _themeMode,
      // Свет зала живёт под навигатором: один фон на все экраны, без шва при переходах.
      // Потолок шрифта ставится здесь же, в корне: так он действует и на листы, и на диалоги,
      // которые открываются поверх навигатора.
      builder: (context, child) => MediaQuery.withClampedTextScaling(
        maxScaleFactor: maxTextScale,
        child: AmbientBackground(
          child: widget.demo
              ? Column(
                  children: [
                    const DemoBanner(),
                    Expanded(child: child ?? const SizedBox.shrink()),
                  ],
                )
              : child ?? const SizedBox.shrink(),
        ),
      ),
      locale: widget.locale ?? _chosen,
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: appSupportedLocales,
      localeResolutionCallback: (deviceLocale, supported) {
        final match = supported.where((l) => l.languageCode == deviceLocale?.languageCode);
        return match.isNotEmpty ? match.first : const Locale('ru');
      },
      home: _Root(
        directory: widget.directory,
        api: widget.api,
        pushTokens: widget.pushTokens,
        pushMessages: widget.pushMessages,
        organizationStore: widget.selectedOrganizationStore,
        sessionStore: widget.sessionStore,
        onLocaleChanged: _chooseLocale,
        themeMode: _themeMode,
        onThemeModeChanged: _chooseThemeMode,
        onOrganizationChanged: _useClubColor,
      ),
    );
  }
}

/// Решает, что показать при запуске. Порядок один: нет сессии — вход (без клуба: аккаунт один на
/// всю сеть), есть сессия, но нет клуба — выбор клуба, дальше главная клуба.
///
/// Без сессии открыта и витрина клубов (решение владельца 20.12): гость смотрит цены, места и
/// отзывы до входа. Выбор клуба на витрине ведёт ко входу, а после входа открывается этот клуб.
class _Root extends StatefulWidget {
  const _Root({
    required this.directory,
    required this.api,
    required this.pushTokens,
    required this.pushMessages,
    required this.organizationStore,
    required this.sessionStore,
    required this.onLocaleChanged,
    required this.themeMode,
    required this.onThemeModeChanged,
    required this.onOrganizationChanged,
  });

  final OrganizationDirectory directory;
  final PlayerApiClient api;
  final PushTokens? pushTokens;
  final PushMessages? pushMessages;
  final SelectedOrganizationStore organizationStore;
  final PlayerSessionStore sessionStore;
  final ValueChanged<Locale> onLocaleChanged;
  final ThemeMode themeMode;
  final ValueChanged<ThemeMode> onThemeModeChanged;

  /// Клуб выбран, восстановлен или сброшен — теме пора перекраситься.
  final ValueChanged<Organization?> onOrganizationChanged;

  @override
  State<_Root> createState() => _RootState();
}

class _RootState extends State<_Root> {
  bool _restoring = true;
  Organization? _organization;
  PlayerSession? _session;
  PushService? _push;

  /// Человек и его клубы. null — ещё не спросили или не спросилось; тогда приложение работает
  /// как раньше, просто не знает, есть ли у игрока счёт в открытом клубе.
  MeDto? _me;

  /// Игрок открыл витрину, чтобы перейти в другой клуб. Выбранный до этого никуда не делся.
  bool _pickingClub = false;

  /// Гость без входа смотрит витрину клубов.
  bool _browsing = false;

  /// Клуб, который гость выбрал на витрине: вход идёт ради него, и после входа открывается он,
  /// а не общий выбор клуба, где гость его только что видел.
  Organization? _guestChoice;

  /// После входа выясняем, в какой клуб вести: пока список клубов игрока не пришёл, витрину
  /// показывать рано — она мигнула бы перед тем, как единственный клуб откроется сам.
  bool _openingClub = false;

  /// QR с монитора, отсканированный системной камерой, открывает приложение ссылкой
  /// `https://afk4.net/s/{код}` (спека оболочки, §5.4). Пришла до входа — ждёт его.
  final AppLinks _appLinks = AppLinks();
  StreamSubscription<Uri>? _linkSubscription;
  PcSignInLink? _pendingPcSignIn;

  @override
  void initState() {
    super.initState();
    _restore();
    _listenForPcLinks();
  }

  @override
  void dispose() {
    _linkSubscription?.cancel();
    super.dispose();
  }

  /// Только на телефоне: в браузере и в тестах ссылками приложение не открывают.
  void _listenForPcLinks() {
    if (kIsWeb || !(Platform.isAndroid || Platform.isIOS)) return;
    unawaited(
      _appLinks
          .getInitialLink()
          .then((uri) {
            if (uri != null) _onLink(uri);
          })
          .catchError((Object _) {}),
    );
    _linkSubscription = _appLinks.uriLinkStream.listen(_onLink, onError: (Object _) {});
  }

  void _onLink(Uri uri) {
    final link = parsePcSignInLink(uri.toString());
    if (link == null) return;
    _pendingPcSignIn = link;
    // Гость с QR в руке пришёл сесть за ПК: витрина ему сейчас ни к чему, нужен вход.
    if (!_signedIn && _browsing && mounted) setState(() => _browsing = false);
    _openPendingPcSignIn();
  }

  /// Вошёл и назвался. Без имени вход не окончен: экран входа держит шаг «как вас зовут».
  bool get _signedIn => _session?.profileCompleted ?? false;

  /// Открыть вход на ПК, если ссылка ждёт и игрок уже вошёл в приложение.
  void _openPendingPcSignIn() {
    final link = _pendingPcSignIn;
    if (link == null || _restoring || !_signedIn || !mounted) return;
    _pendingPcSignIn = null;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => PcSignInScreen(api: widget.api, initialLink: link),
        ),
      );
    });
  }

  Future<void> _restore() async {
    final tokens = widget.pushTokens;
    if (tokens != null) {
      _push = PushService(api: widget.api, tokens: tokens);
    }
    final organization = await widget.organizationStore.read();
    final session = await widget.sessionStore.read();
    // Вход не окончен (приложение закрыли на шаге имени) — клуб, ради которого входили, помним.
    if (!(session?.profileCompleted ?? false)) {
      _guestChoice = await widget.organizationStore.readGuest();
    }
    // Клуб называется на каждом запросе: аккаунт один на всю сеть, и без этого сервер не
    // знает, чей кошелёк показывать.
    widget.api.organizationId = organization?.organizationId;
    // Слушать смену сессии обязательно, а не «полезно»: refresh-токен одноразовый, и продление
    // выдаёт новый. Пока продлённую сессию никто не писал на диск, там оставался токен, который
    // сервер уже отозвал, — приложение работало до перезапуска, а наутро встречало игрока
    // ошибкой, лечившейся только повторным входом.
    widget.api.onSessionChanged = _onSessionRotated;
    if (session != null) {
      widget.api.updateSession(session);
    }
    if (session != null && session.profileCompleted) {
      // Токен FCM меняется сам по себе: без сверки при запуске пуши однажды просто
      // перестают доходить, и никто об этом не узнаёт.
      unawaited(_push?.syncAfterSignIn() ?? Future<void>.value());
    }
    if (!mounted) return;
    setState(() {
      _organization = organization;
      _session = session;
      _openingClub = session != null && session.profileCompleted && organization == null;
      _restoring = false;
    });
    _openPendingPcSignIn();
    if (session == null || !session.profileCompleted) return;
    // Клуб уже выбран — открываем его сразу, список клубов подтянется следом.
    await (organization == null ? _chooseClubAfterSignIn() : _loadMe());
  }

  /// Кто вошёл и где у него счета. Ошибку не показываем: без этого списка приложение работает
  /// как работало, а сообщение о сбое на первом экране пугает зря.
  Future<void> _loadMe() async {
    try {
      final me = await widget.api.getMe();
      if (mounted) setState(() => _me = me);
    } on PlayerApiException {
      if (mounted) setState(() => _me = null);
    }
  }

  /// Сессия сменилась внутри клиента — продлилась или умерла.
  ///
  /// Продлённую пишем на диск: следующий запуск обязан взять живой токен, а не тот, который
  /// сервер отозвал при продлении. Умершую стираем и показываем экран входа — это честный ответ
  /// вместо «проверьте соединение» на экране, за которым уже нет никакой сессии.
  void _onSessionRotated(PlayerSession? next) {
    unawaited(next == null ? widget.sessionStore.clear() : widget.sessionStore.write(next));
    if (!mounted) return;
    setState(() => _session = next);
  }

  /// Куда вести вошедшего. Клуб, в котором он был, остаётся, если счёт там у него есть; иначе
  /// единственный клуб с его счётом открывается сам, а ноль или несколько отдают выбор игроку.
  /// Не получилось узнать клубы игрока — остаёмся как были: без списка приложение работает,
  /// просто не знает, где у человека деньги.
  Future<void> _chooseClubAfterSignIn() async {
    await _loadMe();
    final clubs = _me?.clubs;
    final current = _organization;
    Organization? next = current;
    if (clubs != null) {
      final stays = current != null && clubs.any((c) => c.organizationId == current.organizationId);
      next = stays
          ? current
          : clubs.length == 1
          ? await _findClub(clubs.single.organizationId)
          : null;
    }
    if (!mounted) return;
    if (next == null) {
      await widget.organizationStore.clear();
      widget.api.organizationId = null;
      if (mounted) setState(() => _organization = null);
    } else if (!identical(next, current)) {
      await _selectOrganization(next);
    }
    if (mounted) setState(() => _openingClub = false);
  }

  /// Клуб по номеру из каталога. Нет в каталоге или каталог не ответил — null: тогда игрок
  /// выберет клуб на витрине, где та же беда покажется с кнопкой «повторить».
  Future<Organization?> _findClub(String organizationId) async {
    try {
      final catalogue = await widget.directory.search();
      return catalogue.where((club) => club.organizationId == organizationId).firstOrNull;
    } on OrganizationDirectoryException {
      return null;
    }
  }

  Future<void> _selectOrganization(Organization organization) async {
    await widget.organizationStore.write(organization);
    widget.api.organizationId = organization.organizationId;
    if (!mounted) return;
    setState(() {
      _organization = organization;
      _pickingClub = false;
    });
  }

  Future<void> _onSignedIn() async {
    final session = widget.api.session;
    final chosen = _guestChoice;
    if (!mounted) return;
    // Ожидание включается до записи и пушей: сессия уже есть, и пока они идут, на экране успел
    // бы мелькнуть выбор клуба, которого гостю, пришедшему ради клуба, не задают.
    setState(() {
      _session = session;
      _pickingClub = false;
      _openingClub = session != null;
      _browsing = false;
      _guestChoice = null;
    });
    await widget.organizationStore.clearGuest();
    if (session != null) {
      await widget.sessionStore.write(session);
      await _push?.syncAfterSignIn();
      if (!mounted) return;
    }
    _openPendingPcSignIn();
    if (session == null) return;
    if (chosen == null) {
      await _chooseClubAfterSignIn();
      return;
    }
    // Гость вошёл ради клуба, выбранного на витрине: туда и ведём, не спрашивая второй раз.
    await _loadMe();
    await _selectOrganization(chosen);
    if (mounted) setState(() => _openingClub = false);
  }

  /// Гость открыл витрину с экрана входа.
  void _openCatalog() => setState(() => _browsing = true);

  /// Гость ушёл с витрины ко входу сам, не выбрав клуба.
  void _leaveCatalog() {
    unawaited(widget.organizationStore.clearGuest());
    setState(() {
      _browsing = false;
      _guestChoice = null;
    });
  }

  /// Гость выбрал клуб на витрине: выбор начинается со входа.
  void _signInFor(Organization club) {
    unawaited(widget.organizationStore.writeGuest(club));
    setState(() {
      _browsing = false;
      _guestChoice = club;
    });
  }

  /// Выход стирает и сессию, и сохранённые данные: устройство бывает общим, и следующий
  /// вошедший не должен видеть чужой кошелёк. Правило перенесено из веб-версии.
  Future<void> _signOut() async {
    // Снимаем устройство до того, как выбросить сессию: после выхода звать сервер уже нечем,
    // а токен остался бы висеть на прежнем игроке — и уведомления пришли бы ему. По той же
    // причине здесь же гасим пару токенов на сервере: без этого refresh жил бы ещё месяц.
    await _push?.clearOnSignOut();
    await widget.api.signOut();
    widget.api.updateSession(null);
    await widget.sessionStore.clear();
    if (!mounted) return;
    setState(() {
      _session = null;
      _me = null;
      _pickingClub = false;
    });
  }

  /// Смена клуба больше не выбрасывает из аккаунта: аккаунт один на всю сеть, и войти заново
  /// ради перехода в соседнее заведение — цена ни за что. Прежний клуб при этом не забывается
  /// до самого выбора: передумавший игрок иначе оставался бы на витрине без дороги назад.
  void _changeClub() => setState(() => _pickingClub = true);

  @override
  Widget build(BuildContext context) {
    if (_restoring || _openingClub) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }

    final session = _session;
    // Цвет клуба сообщается наружу из одного места — из построения экрана: сюда сходятся и
    // восстановление при запуске, и выбор, и смена клуба, и не надо помнить про каждый путь.
    // Вход клубу не принадлежит: пока игрока не узнали, приложение фирменного цвета.
    widget.onOrganizationChanged(_signedIn ? _organization : null);

    // Сессия появляется раньше, чем кончается вход: новому человеку после кода ещё называть имя.
    // Снять экран входа по одной сессии значило бы выкинуть этот шаг (и после перезапуска тоже).
    if (session == null || !_signedIn) {
      // Системное «назад» возвращает гостя туда, откуда он пришёл: с витрины ко входу, а со
      // входа ради клуба обратно на витрину. Иначе оно закрывало бы приложение.
      if (_browsing) {
        return PopScope(
          canPop: false,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _leaveCatalog();
          },
          child: ClubPickerScreen(
            directory: widget.directory,
            onSelected: _signInFor,
            onSignIn: _leaveCatalog,
          ),
        );
      }
      final guestChoice = _guestChoice;
      return PopScope(
        canPop: guestChoice == null,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) _openCatalog();
        },
        child: SignInScreen(
          api: widget.api,
          onSignedIn: _onSignedIn,
          onLocaleChanged: widget.onLocaleChanged,
          onBrowseClubs: _openCatalog,
          forClub: guestChoice?.name,
        ),
      );
    }

    final organization = _organization;
    if (organization == null || _pickingClub) {
      return ClubPickerScreen(
        directory: widget.directory,
        onSelected: _selectOrganization,
        myClubs: _me?.clubs ?? const [],
        selectedOrganizationId: organization?.organizationId,
      );
    }

    return AppShell(
      // Оболочка держит состояние клуба (возможности, зал, выбранное для первого действия).
      // Клуб другой — состояние другое: ключ не даёт ему перетечь в соседний клуб ни по одному
      // пути смены, а не только через витрину, где оболочка и так снимается с экрана.
      key: ValueKey(organization.organizationId),
      api: widget.api,
      session: session,
      organization: organization,
      me: _me,
      push: _push,
      pushMessages: widget.pushMessages,
      onSignOut: _signOut,
      onChangeClub: _changeClub,
      onLocaleChanged: widget.onLocaleChanged,
      themeMode: widget.themeMode,
      onThemeModeChanged: widget.onThemeModeChanged,
      onAccountOpened: _loadMe,
    );
  }
}
