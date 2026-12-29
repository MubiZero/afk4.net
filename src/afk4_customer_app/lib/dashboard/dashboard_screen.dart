import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/idempotency.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../loyalty/loyalty_screen.dart';
import '../money/money.dart';
import '../news/news_section.dart';
import '../notifications/notifications_screen.dart';
import '../organization/organization.dart';
import '../events/events_screen.dart';
import '../friends/friends_screen.dart';
import '../packages/packages_screen.dart';
import '../play/pc_sign_in_screen.dart';
import '../progress/progress_screen.dart';
import '../push/push_notification.dart';
import '../referral/referral_screen.dart';
import '../reviews/review_invite.dart';
import '../reviews/review_sheet.dart';
import '../shell/app_scaffold.dart';
import '../shell/new_club_note.dart';
import '../shell/pressable.dart';
import '../shell/skeleton.dart';
import '../shop/shop_screen.dart';
import '../theme/app_theme.dart';
import '../shell/load_failure.dart';
import 'extend_session_sheet.dart';
import 'live_session_card.dart';
import 'quick_actions.dart';
import '../shell/app_sheet.dart';
import '../theme/space.dart';
import '../shell/actions.dart';
import '../wallet/top_up_sheet.dart';

/// Главный экран: что происходит с сессией прямо сейчас и сколько денег в кошельке.
///
/// Порядок блоков отвечает на вопросы в том порядке, в каком их задают, открыв приложение в
/// зале: сколько у меня денег, что с моей сессией, что я могу сделать, что нового в клубе.
class DashboardScreen extends StatefulWidget {
  const DashboardScreen({
    super.key,
    required this.api,
    required this.displayName,
    required this.organization,
    required this.phoneVerified,
    required this.features,
    this.accountOpen = true,
    this.onOpenReservations,
    this.onOpenWallet,
    this.openShopRequest = 0,
    this.openNotificationsRequest = 0,
    this.onOpenPushDestination,
    this.onPlaceNamed,
    this.onClubSuspended,
    this.clock = DateTime.now,
  });

  /// Зал игрока стал известен из профиля — оболочке пора подписать им шапки остальных
  /// разделов, а не только главной.
  final ValueChanged<String>? onPlaceNamed;

  /// Клуб приостановлен (или снова работает): об этом говорит оболочка, поверх всех разделов.
  final ValueChanged<bool>? onClubSuspended;

  final PlayerApiClient api;
  final String displayName;

  /// Клуб игрока: его знак стоит в шапке рядом с названием заведения.
  final Organization organization;

  final bool phoneVerified;

  /// Возможности клуба; null — список не получен. Загружает их оболочка: он нужен ещё и
  /// разделам, а два независимых запроса одного и того же — лишний трафик и рассинхрон.
  final List<String>? features;

  /// Счётчик просьб открыть магазин снаружи — из нажатия на уведомление о готовом заказе.
  /// Число, а не флаг: два заказа подряд дают две просьбы, и вторая не должна потеряться.
  final int openShopRequest;

  /// Счётчик просьб открыть список уведомлений — из нажатия на пуш, которому в приложении
  /// нет другого места (ответ клуба на отзыв).
  final int openNotificationsRequest;

  /// Тот же переход, что у живого пуша — список уведомлений передаёт его строке, по которой
  /// нажали: событие должно вести туда же, куда вело бы уведомление на телефоне.
  final void Function(PushDestination destination)? onOpenPushDestination;

  /// Есть ли у игрока счёт в этом клубе. Пока нет — спрашивать нечего: ни денег, ни сессии,
  /// ни истории здесь ещё не завелось.
  final bool accountOpen;

  /// Куда вести из пустого состояния «нет сессии». null — клуб не принимает онлайн-брони,
  /// и звать туда некуда.
  final VoidCallback? onOpenReservations;

  /// Переход в раздел денег: строка баланса — не украшение, по ней приходят за пополнением.
  final VoidCallback? onOpenWallet;

  /// Номер подтвердили из карточки кошелька — оболочке пора считать игрока подтверждённым.

  final DateTime Function() clock;

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  /// Как часто перезапрашиваются деньги и сессия. Чаще незачем: секунды таймера дорисовывает
  /// сама карточка, а баланс так часто не меняется.
  static const Duration _refreshEvery = Duration(seconds: 30);

  Timer? _poll;
  PlayerDashboardDto? _data;
  DateTime? _fetchedAt;
  Object? _failure;

  /// Сколько непрочитанного лежит в уведомлениях. Ноль — значка нет вовсе.
  int _unreadNotifications = 0;

  /// Ключ попытки завершить сессию: повтор после обрыва обязан прийти с тем же, иначе сервер
  /// примет его за конец следующей сессии и вернёт деньги не за то время.
  final AttemptKey _endAttempt = AttemptKey();

  Future<void> _loadUnreadNotifications() async {
    try {
      final feed = await widget.api.getNotifications();
      if (mounted) setState(() => _unreadNotifications = feed.unreadCount);
    } on PlayerApiException {
      // Счётчик — украшение шапки: без него главный экран полностью рабочий.
    }
  }

  Future<void> _openNotifications() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => NotificationsScreen(
          api: widget.api,
          onRead: () {
            if (mounted) setState(() => _unreadNotifications = 0);
          },
          onOpenDestination: widget.onOpenPushDestination,
        ),
      ),
    );
  }

  /// Филиал игрока — из профиля. Нужен, чтобы предложить сесть за свободный ПК: и места, и
  /// тарифы у клуба свои. null — профиль ещё не прочитан или филиала у аккаунта нет.
  String? _branchId;

  /// Название клуба игрока — им подписана шапка: сеть бывает из нескольких заведений, и
  /// узнать, в какое ты вошёл, можно было только через профиль.
  String? _branchName;

  /// Название конкретного зала, если оно известно, иначе название сети: игрок должен видеть,
  /// куда он пришёл, а не только чьё приложение открыл. Им подписаны и шапки экранов клуба.
  String get _place => _branchName ?? widget.organization.name;

  /// Визит, о котором ещё не спрашивали. null — спрашивать не о чем.
  PendingClubReviewDto? _pendingReview;

  /// Клуб платит за приглашения. Плитка появляется только тогда: звать делиться кодом,
  /// за который никто не заплатит, — обман.
  bool _referralEnabled = false;

  /// У клуба есть пакеты часов в прайсе. Плитка появляется только тогда: вести на пустой
  /// список — то же самое, что звать в невозможное.
  bool _hasPackages = false;

  /// Клуб что-то запланировал: турнир, ночь игры, чемпионат зала. Плитка по тому же правилу,
  /// что и пакеты, — по факту, а не по флагу.
  bool _hasEvents = false;

  /// Последний запрос не дошёл до сервера. Данные на экране остаются, но они с прошлого
  /// удачного ответа — молчать об этом значит показывать баланс, которому нельзя верить.
  bool _stale = false;

  @override
  void initState() {
    super.initState();
    if (!widget.accountOpen) return;
    _refresh();
    _loadBranch();
    _loadPendingReview();
    _loadUnreadNotifications();
    _poll = Timer.periodic(_refreshEvery, (_) => _refresh());
  }

  /// Счёт открылся, пока экран был на виду, — теперь клубу есть что рассказать.
  @override
  void didUpdateWidget(DashboardScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.accountOpen && !oldWidget.accountOpen) {
      _refresh();
      _loadBranch();
      _loadPendingReview();
      _poll ??= Timer.periodic(_refreshEvery, (_) => _refresh());
    }

    // Нажали на уведомление о готовом заказе: магазин открывается сам, чтобы игрок не искал
    // то, о чём ему только что сообщили.
    if (widget.openShopRequest != oldWidget.openShopRequest) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_openShop());
      });
    }

    if (widget.openNotificationsRequest != oldWidget.openNotificationsRequest) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_openNotifications());
      });
    }
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _loadBranch() async {
    try {
      final profile = await widget.api.getProfile();
      if (!mounted) return;
      setState(() {
        _branchId = profile.homeBranchId;
        _branchName = profile.homeBranchName;
      });
      if (profile.homeBranchName case final name?) widget.onPlaceNamed?.call(name);
      await _loadPackagesAvailability();
      await _loadReferralAvailability();
      await _loadEventsAvailability();
    } on PlayerApiException {
      // Не узнали филиал — просто не предлагаем сесть самому. Всё остальное на экране работает.
    }
  }

  Future<void> _loadReferralAvailability() async {
    try {
      final referral = await widget.api.getReferral();
      if (!mounted) return;
      setState(() => _referralEnabled = referral.enabled);
    } on PlayerApiException {
      // Не спросилось — плитку не показываем. Приглашение не то, ради чего стоит ронять главную.
    }
  }

  Future<void> _loadPackagesAvailability() async {
    final branchId = _branchId;
    if (branchId == null) return;
    try {
      final offers = await widget.api.getPackages(branchId);
      if (!mounted) return;
      setState(() => _hasPackages = offers.isNotEmpty);
    } on PlayerApiException {
      // Прайс не спросился — плитку не показываем. Пакеты не то, ради чего стоит ронять главную.
    }
  }

  Future<void> _loadEventsAvailability() async {
    final branchId = _branchId;
    if (branchId == null) return;
    try {
      final events = await widget.api.getEvents(branchId);
      if (!mounted) return;
      setState(() => _hasEvents = events.isNotEmpty);
    } on PlayerApiException {
      // Не спросилось — плитку не показываем. Вести на пустой список так же плохо, как звать
      // в невозможное.
    }
  }

  Future<void> _loadPendingReview() async {
    try {
      final pending = await widget.api.getPendingReview();
      if (!mounted) return;
      setState(() => _pendingReview = pending);
    } on PlayerApiException {
      // Не спросили — не спрашиваем. Приглашение оценить визит не то, ради чего стоит
      // показывать игроку сообщение об ошибке.
    }
  }

  /// Оценка визита. Отказ («не сейчас») убирает карточку до следующего запуска: сервер
  /// продолжит предлагать этот визит, пока о нём не написали, и это правильно — передумать
  /// игрок может, а вот навязчивость он запомнит.
  Future<void> _rateVisit(PendingClubReviewDto visit) async {
    final l = L.of(context);
    final sent = await showAppSheet<bool>(
      context,
      (_) => ReviewSheet(api: widget.api, visit: visit),
    );
    if (!mounted) return;

    setState(() => _pendingReview = null);
    if (sent == true) {
      showToast(context, l.customerReviewDone);
    }
  }

  Future<void> _refresh() async {
    // Счётчик непрочитанных читался один раз за запуск: уведомление, пришедшее за вечер,
    // оставляло колокольчик пустым, а полоса поверх разделов живёт шесть секунд и следа не
    // оставляет. Значок — единственное, что помнит о событии, и он обязан обновляться.
    unawaited(_loadUnreadNotifications());
    try {
      final data = await widget.api.getDashboard();
      if (!mounted) return;
      widget.onClubSuspended?.call(data.clubSuspended == true);
      setState(() {
        _data = data;
        _fetchedAt = widget.clock();
        _failure = null;
        _stale = false;
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      // Уже показанные цифры не стираются: пропавшая на секунду сеть не повод заменять
      // баланс сообщением об ошибке. Ошибка видна, только пока показывать нечего — а когда
      // есть что показать, полоска сверху честно говорит, что цифры могли устареть.
      setState(() {
        _failure = _data == null ? error : null;
        _stale = error.statusCode == null;
      });
    }
  }

  /// null в списке возможностей — «считаем включённым», как и везде в приложении: спрятать
  /// заказ из-за сетевого сбоя значит соврать игроку, что клуб его не принимает.
  /// Приостановленный клуб нового не начинает: остаётся смотреть и закончить идущее.
  bool get _suspended => _data?.clubSuspended == true;

  bool get _shopEnabled =>
      !_suspended &&
      (widget.features == null || widget.features!.contains(PlatformFeatureNames.playerShop));

  bool get _loyaltyEnabled =>
      widget.features == null || widget.features!.contains(PlatformFeatureNames.loyalty);

  /// Одна дверь «Сесть за ПК»: код с монитора, дальше тариф на телефоне или вход на самом ПК.
  Future<void> _sitDown() async {
    final l = L.of(context);
    final seatName = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => PcSignInScreen(
          api: widget.api,
          branchId: _branchId,
          canTopUp: _canTopUpHere,
        ),
      ),
    );
    if (!mounted) return;
    // Куда садиться — единственное, что игроку сейчас нужно знать: он стоит посреди зала.
    if (seatName != null) {
      showToast(context, l.customerPlayStarted(seatName));
    }
    await _refresh();
  }

  void _openProgress() {
    Navigator.of(
      context,
    ).push<void>(MaterialPageRoute(builder: (_) => ProgressScreen(api: widget.api)));
  }

  /// Пакеты. Возвращают true, если покупка состоялась: деньги ушли с кошелька, и баланс на
  /// главной обязан это показать, а не остаться прежним до следующего опроса.
  Future<void> _openPackages() async {
    final branchId = _branchId;
    if (branchId == null) return;
    final bought = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => PackagesScreen(
          api: widget.api,
          branchId: branchId,
          clock: widget.clock,
          place: _place,
          placeLogoUrl: widget.organization.logoUrl,
        ),
      ),
    );
    if (bought == true) await _refresh();
  }

  /// События клуба. Взнос уходит с кошелька, возврат приходит туда же — значит вернувшись,
  /// игрок обязан увидеть настоящий баланс.
  Future<void> _openEvents() async {
    final branchId = _branchId;
    if (branchId == null) return;
    final walletChanged = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => EventsScreen(
          api: widget.api,
          branchId: branchId,
          clock: widget.clock,
          place: _place,
          placeLogoUrl: widget.organization.logoUrl,
        ),
      ),
    );
    if (walletChanged == true) await _refresh();
    if (mounted) await _loadEventsAvailability();
  }

  /// Друзья. Личность, а не клуб: список одинаков в любом клубе сети, поэтому плитка есть
  /// всегда — как и «Стаж».
  void _openFriends() {
    Navigator.of(
      context,
    ).push<void>(MaterialPageRoute(builder: (_) => FriendsScreen(api: widget.api)));
  }

  void _openReferral() {
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => ReferralScreen(
          api: widget.api,
          place: _place,
          placeLogoUrl: widget.organization.logoUrl,
        ),
      ),
    );
  }

  void _openLoyalty() {
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => LoyaltyScreen(
          api: widget.api,
          place: _place,
          placeLogoUrl: widget.organization.logoUrl,
        ),
      ),
    );
  }

  Future<void> _openShop() async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => ShopScreen(
          api: widget.api,
          place: _place,
          placeLogoUrl: widget.organization.logoUrl,
          sessionActive: _data?.activeSession != null,
        ),
      ),
    );
    // Заказ списывает деньги с кошелька — вернувшись, игрок должен увидеть настоящий баланс.
    if (mounted) await _refresh();
  }

  /// Продление сессии. Успех подтверждается тремя способами сразу: короткая вибрация в
  /// момент действия, сообщение с выбранным временем и перечитанный экран — игрок не должен
  /// гадать, списались деньги или нет.
  Future<void> _extend(ActiveSessionDto session) async {
    final l = L.of(context);
    final minutes = await showAppSheet<int>(
      context,
      (_) => ExtendSessionSheet(
        api: widget.api,
        sessionId: session.sessionId,
        onTopUp: _canTopUpHere ? () => unawaited(_topUp(session.currencyCode)) : null,
      ),
    );
    if (minutes == null || !mounted) return;

    unawaited(HapticFeedback.lightImpact());
    showToast(context, l.customerSessionExtendDone(formatDurationMinutes(l, minutes)));
    await _refresh();
  }

  /// Пополнить прямо отсюда можно, когда клуб принимает онлайн и номер подтверждён — те же
  /// условия, что у кнопки в разделе баланса.
  bool get _canTopUpHere =>
      !_suspended &&
      widget.phoneVerified &&
      (widget.features == null || widget.features!.contains(PlatformFeatureNames.onlineTopUp));

  /// Пополнение из листа продления: тот же лист, что в разделе баланса.
  Future<void> _topUp(String currencyCode) async {
    final l = L.of(context);
    final outcome = await showAppSheet<TopUpOutcome>(
      context,
      (_) => TopUpSheet(api: widget.api, currencyCode: currencyCode, intents: const []),
    );
    if (outcome == null || !mounted) return;
    showToast(context, topUpOutcomeText(l, outcome));
    await _refresh();
  }

  /// Игрок сам заканчивает сессию.
  ///
  /// Подтверждение обязательно: место освобождается сразу, и случайное нажатие выгоняет
  /// человека из-за ПК. Зато после — сразу сумма возврата, а не «смотрите в истории»: «я встал
  /// раньше» и «мне вернули столько-то» это одно событие.
  Future<void> _endSession(ActiveSessionDto session) async {
    final l = L.of(context);
    final locale = context.languageCode;
    // Сколько вернётся — до «Закончить», а не после: сервер считает это тем же расчётом, что и сам
    // ранний выход. Не ответил — диалог говорит общее правило, а не выдуманную сумму.
    PlayerEndQuoteDto? quote;
    try {
      quote = await widget.api.getEndQuote(session.sessionId);
    } catch (_) {
      quote = null;
    }
    if (!mounted) return;
    final quoteLine = switch (quote) {
      null => null,
      PlayerEndQuoteDto(:final refund) when refund.minorUnits > 0 =>
        l.customerSessionEndQuoteRefund(refund.format(locale)),
      PlayerEndQuoteDto(:final packageMinutesReturned) when packageMinutesReturned > 0 =>
        l.customerSessionEndQuotePackage(formatDurationMinutes(l, packageMinutesReturned)),
      PlayerEndQuoteDto(billedMinutes: > 0) => l.customerSessionEndQuoteNothing,
      _ => null,
    };
    // Вперёд с этой сессии ничего не списано (постоплата, наличные у стойки): обещать возврат на
    // баланс и «всё сыграно» было бы неправдой.
    final atCounter =
        quote != null &&
        quote.billedMinutes == 0 &&
        quote.refund.minorUnits == 0 &&
        quote.packageMinutesReturned == 0;
    final confirmed = await confirmAction(
      context,
      title: l.customerSessionEndTitle,
      // Не заплачено — место не освободится: сессия будет ждать кассу, и возврата тут не обещают.
      body: quote?.awaitingCheckout == true
          ? l.customerSessionEndBodyUnpaid
          : atCounter
          ? l.customerSessionEndBodyCounter
          : quoteLine == null
          ? l.customerSessionEndBody
          : '${l.customerSessionEndBody}\n\n$quoteLine',
      cancelLabel: l.commonStay,
      confirmLabel: l.customerSessionEndConfirm,
    );
    if (!confirmed || !mounted) return;

    try {
      final ended = await widget.api.endSession(
        sessionId: session.sessionId,
        idempotencyKey: _endAttempt.forSubject(session.sessionId),
      );
      _endAttempt.done();
      if (!mounted) return;
      unawaited(HapticFeedback.lightImpact());
      showToast(
        context,
        ended.awaitingCheckout == true
            ? l.customerSessionEndUnpaid
            : ended.refunded.minorUnits > 0
            ? l.customerSessionEndRefunded(ended.refunded.format(locale))
            : l.customerSessionEndNoRefund,
      );
    } on PlayerApiException catch (error) {
      // Решённый отказ (4xx) закрывает попытку; неизвестный исход (сеть, 5xx, 429) держит ключ.
      if (!error.isOutcomeUnknown) _endAttempt.done();
      if (!mounted) return;
      showToast(context, l.customerSessionEndFailed);
    } catch (_) {
      if (!mounted) return;
      showToast(context, l.customerSessionEndFailed);
    }
    await _refresh();
  }

  List<QuickAction> _actions(L l, PlayerDashboardDto data) => [
    if (widget.onOpenReservations != null && !_suspended)
      QuickAction(
        icon: Icons.event_outlined,
        label: l.customerActionsBook,
        onOpen: widget.onOpenReservations!,
      ),
    // Меню смотрят и до игры — тогда оно плиткой. Во время сессии «Заказать еду» уже стоит в
    // её карточке, и вторая такая же дверь ниже только отнимала место у остальных.
    if (_shopEnabled && data.activeSession == null)
      QuickAction(
        icon: Icons.local_cafe_outlined,
        label: l.customerActionsOrder,
        onOpen: _openShop,
      ),
    // Пакет часов — предоплата вперёд, самая доходная плитка для клуба. Показывается,
    // только когда прайс клуба их действительно содержит.
    if (_hasPackages && _branchId != null && !_suspended)
      QuickAction(
        icon: Icons.confirmation_number_outlined,
        label: l.customerPackagesTitle,
        onOpen: _openPackages,
      ),
    if (_loyaltyEnabled)
      QuickAction(
        icon: Icons.savings_outlined,
        label: l.customerLoyaltyTitle,
        onOpen: _openLoyalty,
      ),
    if (_referralEnabled)
      QuickAction(
        icon: Icons.group_add_outlined,
        label: l.customerReferralTitle,
        onOpen: _openReferral,
      ),
    // События показываются, только когда клуб что-то запланировал: пустое расписание —
    // такой же тупик, как список пакетов у клуба без пакетов.
    if (_hasEvents && _branchId != null && !_suspended)
      QuickAction(
        icon: Icons.emoji_events_outlined,
        label: l.customerEventsTitle,
        onOpen: _openEvents,
      ),
    // Стаж есть у любого игрока и не зависит от возможностей клуба: он считается из
    // визитов, которые уже случились.
    QuickAction(
      icon: Icons.military_tech_outlined,
      label: l.customerProgressTitle,
      onOpen: _openProgress,
    ),
    // Друзья тоже не зависят от клуба: они принадлежат человеку.
    QuickAction(icon: Icons.people_outline, label: l.customerFriendsTitle, onOpen: _openFriends),
  ];

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final data = _data;

    return AppScaffold(
      // Приветствие над именем: экран открывает свой человек, а не пользователь системы.
      // При прокрутке приветствие уходит первым — из двух строк оно менее важная.
      // Приветствия здесь больше нет: из трёх строк подряд оно единственное ничего не
      // сообщало, а вместе они читались как сжатый в комок заголовок.
      // Название конкретного зала, если оно известно, иначе название сети: игрок должен
      // видеть, куда он пришёл, а не только чьё приложение открыл.
      place: _place,
      placeLogoUrl: widget.organization.logoUrl,
      title: widget.displayName,
      // Колокольчик в шапке главной, а не отдельный раздел внизу: уведомления читают по поводу,
      // а не заходят в них специально. Значок числа стоит только когда непрочитанное есть —
      // пустой кружок «0» сообщал бы об отсутствии.
      actions: [
        IconButton(
          tooltip: L.of(context).commonNotifications,
          onPressed: _openNotifications,
          icon: Badge.count(
            count: _unreadNotifications,
            isLabelVisible: _unreadNotifications > 0,
            child: const Icon(Icons.notifications_outlined),
          ),
        ),
      ],
      onRefresh: _refresh,
      slivers: [
        SliverPadding(
          padding: sectionPadding,
          sliver: SliverList.list(
            children: [
              if (_stale && data != null) ...[
                const _StaleBanner(),
                const SizedBox(height: Space.s3),
              ],
              // В клубе, где счёта ещё нет, спрашивать нечего: ни денег, ни сессии, ни
              // новостей — сервер отвечает на них только своим игрокам.
              if (!widget.accountOpen)
                NewClubNote(onOpenWallet: widget.onOpenWallet)
              else if (data == null && _failure != null)
                LoadFailure.fromError(
                  _failure,
                  message: l.customerDashboardLoadError,
                  onRetry: _refresh,
                )
              else if (data == null)
                Semantics(label: l.a11yLoadingDashboard, child: const _DashboardSkeleton())
              else ...[
                _BalanceStrip(
                  balance: data.walletBalance,
                  held: data.heldBalance,
                  debt: data.debtBalance,
                  onOpen: widget.onOpenWallet,
                ),
                const SizedBox(height: Space.s3),
                // Спросить об ушедшем вечере уместно, только пока он свежий, — и до новостей
                // клуба: это разговор с игроком, а не объявление для него.
                if (_pendingReview != null && data.activeSession == null) ...[
                  ReviewInvite(
                    visit: _pendingReview!,
                    onRate: () => _rateVisit(_pendingReview!),
                    onDismiss: () => setState(() => _pendingReview = null),
                  ),
                  const SizedBox(height: Space.s3),
                ],
                // Идущая сессия — то, ради чего экран открывают посреди игры. Когда её нет,
                // на её месте стоит приглашение сесть: пустое место сообщало бы только об
                // отсутствии.
                if (data.activeSession != null)
                  LiveSessionCard(
                    session: data.activeSession!,
                    fetchedAt: _fetchedAt ?? widget.clock(),
                    onExtend: _suspended ? null : () => _extend(data.activeSession!),
                    onEnd: () => _endSession(data.activeSession!),
                    // Только там, где бар вообще есть: кнопка, ведущая в пустое меню, хуже
                    // её отсутствия — и это ровно то же условие, что у плитки ниже.
                    onOrder: _shopEnabled ? _openShop : null,
                    clock: widget.clock,
                  )
                else if (!_suspended)
                  _StartPlayingCard(onPlay: _sitDown),
                const SizedBox(height: Space.s4),
                QuickActions(actions: _actions(l, data), moreLabel: l.customerActionsMore),
                // Новости внизу: акция клуба важна, но не важнее идущей сессии и денег.
                const SizedBox(height: Space.s6),
                NewsSection(api: widget.api),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

/// Скелет главной: те же блоки, что появятся после ответа, той же высоты.
class _DashboardSkeleton extends StatelessWidget {
  const _DashboardSkeleton();

  @override
  Widget build(BuildContext context) => const Column(
    children: [
      SkeletonBox(height: 72),
      SizedBox(height: Space.s3),
      SkeletonBox(height: 168, radius: AppTheme.radiusCard),
      SizedBox(height: Space.s4),
      Row(
        children: [
          Expanded(child: SkeletonBox(height: 88)),
          SizedBox(width: Space.s3),
          Expanded(child: SkeletonBox(height: 88)),
        ],
      ),
    ],
  );
}

/// Строка баланса. Деньги стоят первыми и ведут в свой раздел: «сколько у меня» — первый
/// вопрос вошедшего, и ответ на него не должен требовать прокрутки.
class _BalanceStrip extends StatelessWidget {
  const _BalanceStrip({
    required this.balance,
    required this.held,
    required this.debt,
    required this.onOpen,
  });

  final MoneyDto balance;

  /// Придержанное под брони. Из остатка уже вычтено — строка объясняет, почему остаток
  /// меньше, чем игрок помнит.
  final MoneyDto held;
  final MoneyDto debt;
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    return Pressable(
      onPressed: onOpen,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: Space.s4, vertical: Space.s4),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(AppTheme.radiusControl),
          border: Border.all(color: theme.colorScheme.outline),
          color: theme.colorScheme.surfaceContainerHighest,
        ),
        child: Row(
          children: [
            Icon(
              Icons.account_balance_wallet_outlined,
              size: IconSize.lg,
              color: theme.colorScheme.primary,
            ),
            const SizedBox(width: Space.s3),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    l.customerDashboardBalance,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                  Text(balance.format(locale), style: theme.textTheme.titleLarge),
                  if (held.minorUnits > 0)
                    Text(
                      '${l.customerWalletHeld}: '
                      '${held.format(locale)}',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  // Долг показывается, только когда он есть: строка «Долг: 0» на главной
                  // пугает зря.
                  if (debt.minorUnits > 0)
                    Text(
                      '${l.commonDebt}: '
                      '${debt.format(locale)}',
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error),
                    ),
                ],
              ),
            ),
            if (onOpen != null)
              Icon(Icons.chevron_right, color: theme.colorScheme.onSurfaceVariant),
          ],
        ),
      ),
    );
  }
}

/// Полоска «данные могли устареть». Не пугает ошибкой — просто снимает доверие с цифр,
/// пока связь не вернулась.
class _StaleBanner extends StatelessWidget {
  const _StaleBanner();

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s2),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(AppTheme.radiusSmall),
      ),
      child: Row(
        children: [
          Icon(
            Icons.cloud_off_outlined,
            size: IconSize.md,
            color: theme.colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: Space.s2),
          Expanded(
            child: Text(
              l.customerOfflineStale,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          ),
        ],
      ),
    );
  }
}

/// Сессии нет — и одна дверь, чтобы она началась.
///
/// Намерение здесь одно — сесть за ПК сейчас. Бронь живёт плиткой ниже: два разных призыва
/// подряд заставляют выбирать вместо того, чтобы делать, а игрок в зале пришёл играть сейчас.
/// Раньше и здесь было две двери — «Сесть за ПК» и «Войти на ПК по QR», — и обе начинались одним
/// и тем же кодом с монитора.
class _StartPlayingCard extends StatelessWidget {
  const _StartPlayingCard({required this.onPlay});

  final VoidCallback onPlay;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.s5),
        child: Column(
          children: [
            Container(
              width: 56,
              height: 56,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: theme.colorScheme.primary.withValues(alpha: AppTheme.softTintAlpha),
              ),
              child: Icon(
                Icons.sports_esports_outlined,
                color: theme.colorScheme.primary,
                size: IconSize.xl,
              ),
            ),
            const SizedBox(height: Space.s3),
            Text(
              l.customerDashboardNoSession,
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium,
            ),
            const SizedBox(height: Space.s1),
            Text(
              l.customerPlayStartHint,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: Space.s4),
            PrimaryButton(
              action: AppAction(l.customerPlayStart, onPlay, icon: Icons.qr_code_scanner_rounded),
            ),
          ],
        ),
      ),
    );
  }
}
