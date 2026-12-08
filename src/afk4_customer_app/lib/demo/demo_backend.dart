import 'dart:convert';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:http/http.dart' as http;

import '../api/contracts.dart';
import 'demo_data.dart';

/// Учебный сервер в памяти: приложение листается без живого API, деньги, брони, сессия и
/// заказы меняются от действий человека, наружу не уходит ничего. Включается сборкой с
/// `--dart-define=AFK4_DEMO=true` (см. `main.dart`).
///
/// Ответы собираются из DTO контрактов (`toJson`), а не руками набранными картами: разойдись
/// учебный ответ с контрактом, это поймает компилятор, а не экран в показе.
///
/// Чего учебный сервер не умеет, он отвечает `501 demo_unsupported` и пишет путь в консоль и в
/// [unhandled]. Доменный 404 («такой брони нет») остаётся обычным ответом и дырой не считается.
class DemoBackend extends http.BaseClient {
  DemoBackend({this.latency = const Duration(milliseconds: 150), DateTime Function()? clock})
    : _clock = clock ?? DateTime.now {
    final now = _now;
    final tomorrow = DateTime.utc(now.year, now.month, now.day + 1, 14);
    _hold(
      PlayerReservationDto(
        reservationId: 'res-demo',
        seatId: '$rudakiBranchId-seat-7',
        seatName: 'ПК 07',
        startsAtUtc: tomorrow,
        endsAtUtc: tomorrow.add(const Duration(hours: 3)),
        state: ReservationStateNames.confirmed,
        tariffVersionId: 'tv-t1',
        tariffName: 'Общий зал',
        estimatedCostMinorUnits: 3 * 60 * 14,
        currencyCode: DemoData.currency,
      ),
    );
    _packages.add(
      PlayerPackageDto(
        playerPackageId: 'pkg-demo',
        packageDefinitionId: DemoData.packages.first.packageDefinitionId,
        playerAccountId: DemoData.playerAccountId,
        name: DemoData.packages.first.name,
        purchasedPrice: DemoData.money(2500),
        includedSeconds: 3 * 3600,
        bonusSeconds: 0,
        remainingIncludedSeconds: 2 * 3600 + 20 * 60,
        remainingBonusSeconds: 0,
        purchasedAtUtc: now.subtract(const Duration(days: 2)),
        expiresAtUtc: now.add(const Duration(days: 12)),
      ),
    );
    _ledger.addAll([
      _entry(LedgerEntryTypeNames.topUp, 10000, now.subtract(const Duration(days: 2))),
      _entry(LedgerEntryTypeNames.packagePurchase, -2500, now.subtract(const Duration(days: 2))),
    ]);
  }

  static const String smsCode = '1111';
  static const String accessToken = 'demo-access';
  static const String organizationId = DemoData.organizationId;
  static const String rudakiBranchId = DemoData.rudakiBranchId;
  static const String nightPackageId = DemoData.nightPackageId;

  /// Стойка «принимает» заявку на пополнение через столько: видно, как деньги приходят сами.
  static const Duration counterAcceptsAfter = Duration(seconds: 5);
  static const int maxActiveReservations = 3;

  /// Задержка ответа. В показе без неё не видно скелетонов и спиннеров; тесты ставят ноль.
  final Duration latency;
  final DateTime Function() _clock;

  /// Пути, которых учебный сервер не знает: `'МЕТОД /путь'`. Тест обхода экранов требует пустоты.
  final List<String> unhandled = [];

  /// Свободные деньги. Замороженное под брони лежит отдельно в [_held].
  int walletBalance = 4500;
  final Map<String, int> _held = {};
  final List<PlayerReservationDto> _reservations = [];
  final List<PlayerPackageDto> _packages = [];
  final List<PlayerTopUpIntentDto> _topUps = [];
  final List<ShopOrderDto> _orders = [];
  final List<PlayerLedgerEntryDto> _ledger = [];
  final Map<String, PlayerSignInClaimDto> _claims = {};
  _DemoSession? _session;
  String _displayName = DemoData.playerName;
  String _phone = DemoData.phone;
  String? _preferredLocale;
  int _seq = 1;

  DateTime get _now => _clock().toUtc();

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final body = request is http.Request && request.body.isNotEmpty
        ? jsonDecode(request.body) as Map<String, dynamic>
        : const <String, dynamic>{};
    _settleCounterTopUps();
    _expireSession();
    var (payload, status) = _route(request.method, request.url.path, body);
    if (status == 501) {
      final route = '${request.method} ${request.url.path}';
      unhandled.add(route);
      debugPrint('Учебный режим не умеет: $route');
      payload = {'error': 'demo_unsupported'};
    }
    if (latency > Duration.zero) await Future<void>.delayed(latency);
    return http.StreamedResponse(
      Stream.value(utf8.encode(payload == null ? '' : jsonEncode(payload))),
      status,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );
  }

  (Object?, int) _route(String method, String path, Map<String, dynamic> body) {
    final branch = RegExp(r'^/api/me/branches/([^/]+)/(.+)$').firstMatch(path);
    if (branch != null) return _branchRoute(method, branch.group(1)!, branch.group(2)!);

    final session = RegExp(r'^/api/me/sessions/([^/]+)/([a-z-]+)$').firstMatch(path);
    if (session != null) return _sessionRoute(method, session.group(1)!, session.group(2)!, body);

    final group = RegExp(r'^/api/me/reservations/group/([^/]+)$').firstMatch(path);
    if (group != null && method == 'DELETE') return _cancelGroup(group.group(1)!);

    final reservation = RegExp(r'^/api/me/reservations/([^/]+)$').firstMatch(path);
    if (reservation != null && reservation.group(1) != 'quote' && reservation.group(1) != 'group') {
      final id = reservation.group(1)!;
      if (method == 'DELETE') return _cancelReservation(id);
      if (method == 'PATCH') return _moveReservation(id, body);
    }

    final topUp = RegExp(r'^/api/me/wallet/top-up-intents/([^/]+)$').firstMatch(path);
    if (topUp != null && method == 'DELETE') return _cancelTopUp(topUp.group(1)!);

    final order = RegExp(r'^/api/me/shop/orders/([^/]+)/cancel$').firstMatch(path);
    if (order != null && method == 'POST') return _cancelOrder(order.group(1)!);

    final claim = RegExp(r'^/api/me/devices/sign-in-claims/([^/]+)$').firstMatch(path);
    if (claim != null && method == 'GET') {
      final found = _claims[claim.group(1)!];
      return found == null ? (null, 404) : (found.toJson(), 200);
    }

    final receipt = RegExp(r'^/api/me/visits/([^/]+)/receipt$').firstMatch(path);
    if (receipt != null) return (_receipt(receipt.group(1)!).toJson(), 200);

    if (RegExp(r'^/api/public/organizations/[^/]+/reviews$').hasMatch(path)) {
      return (_reviews.toJson(), 200);
    }

    return switch ((method, path)) {
      ('GET', '/api/public/organizations') => ([DemoData.organization], 200),
      ('POST', '/api/public/register/start') => (
        const PlayerCodeSignInStartedResponse(
          expiresInSeconds: 300,
          resendAfterSeconds: 60,
        ).toJson(),
        200,
      ),
      ('POST', '/api/public/register/confirm') =>
        body['code'] == smsCode
            ? (_signedIn, 200)
            : ({'error': PhoneVerificationErrorCodeNames.invalidCode}, 400),
      ('POST', '/api/public/player/refresh') => (_signedIn, 200),
      ('POST', '/api/public/player/sign-out') => (null, 204),
      ('GET', '/api/me') => (_me.toJson(), 200),
      ('GET', '/api/me/dashboard') => (_dashboard.toJson(), 200),
      ('GET', '/api/me/features') => (
        {
          'features': [
            PlatformFeatureNames.onlineBooking,
            PlatformFeatureNames.onlineTopUp,
            PlatformFeatureNames.playerShop,
            PlatformFeatureNames.loyalty,
          ],
        },
        200,
      ),
      ('GET', '/api/me/profile') => (_profile.toJson(), 200),
      ('PATCH', '/api/me/profile') => _updateProfile(body),
      ('PUT', '/api/me/pin') => (null, 204),
      ('POST', '/api/me/pin/reset-code') => (
        const PlayerPhoneVerificationStartedResponse(
          expiresInSeconds: 300,
          resendAfterSeconds: 60,
        ).toJson(),
        200,
      ),
      ('POST', '/api/me/phone-change/start') => (
        const PlayerPhoneVerificationStartedResponse(
          expiresInSeconds: 300,
          resendAfterSeconds: 60,
        ).toJson(),
        200,
      ),
      ('POST', '/api/me/phone-change/confirm') => _changePhone(body),
      ('GET', '/api/me/reservations') => ([for (final r in _reservations) r.toJson()], 200),
      ('POST', '/api/me/reservations') => _createReservation(body),
      ('POST', '/api/me/reservations/quote') => (_quote(body).toJson(), 200),
      ('POST', '/api/me/reservations/group') => _createGroup(body),
      ('GET', '/api/me/visits') => (_page(DemoData.visits(_now).map((v) => v.toJson())), 200),
      ('GET', '/api/me/purchases') => (_page(const []), 200),
      ('GET', '/api/me/wallet/ledger') => (_page(_ledger.reversed.map((e) => e.toJson())), 200),
      ('GET', '/api/me/wallet/top-up-intents') => ([for (final t in _topUps) t.toJson()], 200),
      // Пилот идёт на наличных (план пилота §0): онлайн-оплаты в показе нет, только стойка.
      ('GET', '/api/me/wallet/top-up-methods') => (
        const PlayerTopUpMethodsDto(counter: true, online: false).toJson(),
        200,
      ),
      ('POST', '/api/me/wallet/top-up-intent') => _topUp(body),
      ('GET', '/api/me/packages') => ([for (final p in _packages) p.toJson()], 200),
      ('GET', '/api/me/loyalty') => (_loyalty.toJson(), 200),
      ('GET', '/api/me/news') => ([for (final n in DemoData.news(_now)) n.toJson()], 200),
      ('GET', '/api/me/shop/catalog') => ([for (final i in DemoData.shop) i.toJson()], 200),
      ('GET', '/api/me/shop/orders') => ([for (final o in _orders) o.toJson()], 200),
      ('POST', '/api/me/shop/orders') => _placeOrder(body),
      ('GET', '/api/me/notifications') => (
        const PlayerNotificationsDto(notifications: [], unreadCount: 0).toJson(),
        200,
      ),
      ('POST', '/api/me/notifications/read') => (null, 204),
      ('GET', '/api/me/reviews/pending') => (null, 204),
      ('GET', '/api/me/achievements') => (_achievements.toJson(), 200),
      ('GET', '/api/me/referral') => (_referral.toJson(), 200),
      ('GET', '/api/me/friends') => (
        const FriendsDto(friends: [], incoming: [], outgoing: [], showsPresence: true).toJson(),
        200,
      ),
      ('POST', '/api/me/devices') => (null, 204),
      ('POST', '/api/me/devices/sign-in-claims') => _claimPc(),
      ('POST', '/api/me/sessions/start') => _startSession(body),
      _ => (null, 501),
    };
  }

  (Object?, int) _branchRoute(String method, String branchId, String rest) {
    if (method == 'POST' && rest.startsWith('packages/') && rest.endsWith('/purchase')) {
      return _purchasePackage(rest.split('/')[1]);
    }
    return switch ((method, rest)) {
      ('GET', 'tariffs') => ([for (final t in DemoData.tariffs(_now)) t.toJson()], 200),
      ('GET', 'packages') => ([for (final p in DemoData.packages) p.toJson()], 200),
      ('GET', 'seats') => ([for (final s in DemoData.seats(branchId)) s.toJson()], 200),
      ('GET', 'tournaments') => (const [], 200),
      ('GET', 'booking-rules') => (
        PlayerBookingRulesDto(
          branchId: branchId,
          acceptanceMode: BranchBookingAcceptanceModes.auto,
          respondWithinMinutes: 15,
          prepaymentRequired: false,
          activeReservations: _activeReservations,
          maxActiveReservations: maxActiveReservations,
          holdSeatAfterStartMinutes: 20,
        ).toJson(),
        200,
      ),
      _ => (null, 501),
    };
  }

  // ---- Сессия за ПК ----

  /// Вход на ПК по QR или коду с экрана: ПК «забирает» заявку сразу и садит гостя на два
  /// часа общего зала. Это главный путь гостя (спека, срез 1), и в показе он должен проходить.
  (Object?, int) _claimPc() {
    if (_session == null) {
      final (_, status) = _begin(_tariff('trv-t1'), 120, seatName: 'ПК 07');
      if (status != 200) return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    }
    final claim = PlayerSignInClaimDto(
      claimId: 'claim-${_seq++}',
      status: PlayerSignInClaimStatusNames.redeemed,
      expiresAtUtc: _now.add(const Duration(minutes: 2)),
      seatLabel: _session!.seatName,
    );
    _claims[claim.claimId] = claim;
    return (claim.toJson(), 200);
  }

  (Object?, int) _startSession(Map<String, dynamic> body) {
    if (_session != null) return ({'error': 'session_already_active'}, 409);
    final tariff = _tariff(body['tariffRuleVersionId'] as String?);
    final minutes = (body['durationMinutes'] as num?)?.toInt() ?? 60;
    return _begin(tariff, minutes, seatName: 'ПК 07');
  }

  /// Как TariffBilling.AmountForMinutes на сервере: цена за час, половина единицы округляется вверх.
  static int _cost(TariffOptionDto tariff, int minutes) =>
      (minutes * tariff.pricePerHourMinorUnits + 30) ~/ 60;

  (Object?, int) _begin(TariffOptionDto tariff, int minutes, {required String seatName}) {
    final cost = _cost(tariff, minutes);
    if (cost > walletBalance) return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    walletBalance -= cost;
    _ledger.add(_entry(LedgerEntryTypeNames.gameplayCharge, -cost, _now, seconds: minutes * 60));
    final session = _DemoSession(
      id: 'session-${_seq++}',
      seatId: '$rudakiBranchId-seat-7',
      seatName: seatName,
      startedAt: _now,
      endsAt: _now.add(Duration(minutes: minutes)),
      tariff: tariff,
    );
    _session = session;
    return (
      {
        'session': {'sessionId': session.id, 'seatId': session.seatId},
      },
      200,
    );
  }

  (Object?, int) _sessionRoute(
    String method,
    String sessionId,
    String action,
    Map<String, dynamic> body,
  ) {
    final session = _session;
    if (session == null || session.id != sessionId) return ({'error': 'session_not_found'}, 404);
    return switch ((method, action)) {
      ('GET', 'extend-offers') => (
        PlayerExtendOffersDto(
          sessionId: session.id,
          balance: DemoData.money(walletBalance),
          options: [
            for (final minutes in const [30, 60, 120])
              PlayerDurationOfferDto(
                minutes: minutes,
                billableMinutes: minutes,
                endsAtUtc: session.endsAt.add(Duration(minutes: minutes)),
                amount: DemoData.money(_cost(session.tariff, minutes)),
                balanceAfter: DemoData.money(walletBalance - _cost(session.tariff, minutes)),
                affordable: _cost(session.tariff, minutes) <= walletBalance,
              ),
          ],
        ).toJson(),
        200,
      ),
      ('POST', 'extend') => _extend(session, (body['additionalMinutes'] as num?)?.toInt() ?? 0),
      ('GET', 'end-quote') => (_endQuote(session).toJson(), 200),
      ('POST', 'end') => _end(session),
      _ => (null, 501),
    };
  }

  (Object?, int) _extend(_DemoSession session, int minutes) {
    final cost = _cost(session.tariff, minutes);
    if (minutes <= 0) return ({'error': 'invalid_minutes'}, 400);
    if (cost > walletBalance) return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    walletBalance -= cost;
    _ledger.add(_entry(LedgerEntryTypeNames.gameplayCharge, -cost, _now, seconds: minutes * 60));
    session.endsAt = session.endsAt.add(Duration(minutes: minutes));
    return (null, 204);
  }

  PlayerEndQuoteDto _endQuote(_DemoSession session) {
    final unused = session.endsAt.difference(_now).inMinutes;
    return PlayerEndQuoteDto(
      billedMinutes: _now.difference(session.startedAt).inMinutes,
      refund: DemoData.money(_cost(session.tariff, unused)),
      packageMinutesReturned: 0,
    );
  }

  (Object?, int) _end(_DemoSession session) {
    final quote = _endQuote(session);
    walletBalance += quote.refund.minorUnits;
    if (quote.refund.minorUnits > 0) {
      _ledger.add(_entry(LedgerEntryTypeNames.refund, quote.refund.minorUnits, _now));
    }
    _session = null;
    return (
      PlayerSelfEndSessionResponse(
        billedMinutes: quote.billedMinutes,
        refunded: quote.refund,
      ).toJson(),
      200,
    );
  }

  void _expireSession() {
    final session = _session;
    if (session != null && !session.endsAt.isAfter(_now)) _session = null;
  }

  TariffOptionDto _tariff(String? id) => DemoData.tariffs(_now).firstWhere(
    (t) => t.tariffRuleVersionId == id || t.tariffVersionId == id,
    orElse: () => DemoData.tariffs(_now).first,
  );

  // ---- Брони: деньги замораживаются при создании и отпускаются отменой ----

  int get _activeReservations =>
      _reservations.where((r) => r.state == ReservationStateNames.confirmed).length;

  void _hold(PlayerReservationDto reservation) {
    _reservations.add(reservation);
    _held[reservation.reservationId] = reservation.estimatedCostMinorUnits ?? 0;
  }

  int _release(String reservationId) {
    final amount = _held.remove(reservationId) ?? 0;
    walletBalance += amount;
    return amount;
  }

  ReservationQuoteDto _quote(Map<String, dynamic> body) {
    final tariff = _tariff(body['tariffVersionId'] as String?);
    final minutes = DateTime.parse(
      body['endsAtUtc'] as String,
    ).difference(DateTime.parse(body['startsAtUtc'] as String)).inMinutes;
    final seats = (body['seatCount'] as num?)?.toInt();
    return ReservationQuoteDto(
      tariffVersionId: tariff.tariffVersionId,
      tariffName: tariff.name,
      requestedMinutes: minutes,
      billableMinutes: minutes,
      amountMinorUnits: _cost(tariff, minutes) * (seats ?? 1),
      currencyCode: DemoData.currency,
      seatCount: seats,
    );
  }

  (Object?, int) _createReservation(
    Map<String, dynamic> body, {
    String? groupId,
    int seatNumber = 11,
  }) {
    // Лимит считается на брони одного человека; компания (группа) идёт одним решением.
    if (groupId == null && _activeReservations >= maxActiveReservations) {
      return ({'error': 'reservation_limit_reached'}, 409);
    }
    final quote = _quote({...body}..remove('seatCount'));
    if (quote.amountMinorUnits > walletBalance) {
      return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    }
    walletBalance -= quote.amountMinorUnits;
    final created = PlayerReservationDto(
      reservationId: 'res-${_seq++}',
      startsAtUtc: DateTime.parse(body['startsAtUtc'] as String),
      endsAtUtc: DateTime.parse(body['endsAtUtc'] as String),
      state: ReservationStateNames.confirmed,
      seatId: '$rudakiBranchId-seat-$seatNumber',
      seatName: 'ПК $seatNumber',
      tariffVersionId: quote.tariffVersionId,
      tariffName: quote.tariffName,
      estimatedCostMinorUnits: quote.amountMinorUnits,
      currencyCode: DemoData.currency,
      reservationGroupId: groupId,
    );
    _hold(created);
    _ledger.add(_entry(LedgerEntryTypeNames.reservationHold, -quote.amountMinorUnits, _now));
    return (created.toJson(), 200);
  }

  /// Бронь на компанию: места рядом, одна группа, деньги замораживаются за все места сразу.
  (Object?, int) _createGroup(Map<String, dynamic> body) {
    final seats = (body['seatCount'] as num?)?.toInt() ?? 1;
    final total = _quote(body).amountMinorUnits;
    if (total > walletBalance) return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    final groupId = 'group-${_seq++}';
    final created = [
      for (var i = 0; i < seats; i++)
        PlayerReservationDto.fromJson(
          _createReservation(body, groupId: groupId, seatNumber: 12 + i).$1!
              as Map<String, dynamic>,
        ),
    ];
    return (
      PlayerReservationGroupDto(
        reservationGroupId: groupId,
        reservations: created,
        totalEstimatedCostMinorUnits: total,
        currencyCode: DemoData.currency,
      ).toJson(),
      200,
    );
  }

  PlayerReservationDto _withState(PlayerReservationDto r, String state, {DateTime? startsAt}) {
    final moved = startsAt == null ? Duration.zero : startsAt.difference(r.startsAtUtc);
    return PlayerReservationDto(
      reservationId: r.reservationId,
      seatId: r.seatId,
      seatName: r.seatName,
      startsAtUtc: r.startsAtUtc.add(moved),
      endsAtUtc: r.endsAtUtc.add(moved),
      state: state,
      tariffVersionId: r.tariffVersionId,
      tariffName: r.tariffName,
      estimatedCostMinorUnits: r.estimatedCostMinorUnits,
      currencyCode: r.currencyCode,
      reservationGroupId: r.reservationGroupId,
    );
  }

  (Object?, int) _cancelReservation(String id) {
    final index = _reservations.indexWhere((r) => r.reservationId == id);
    if (index < 0) return ({'error': ReservationErrorCodeNames.notFound}, 404);
    final cancelled = _withState(_reservations.removeAt(index), ReservationStateNames.cancelled);
    final released = _release(id);
    if (released > 0) _ledger.add(_entry(LedgerEntryTypeNames.refund, released, _now));
    return (cancelled.toJson(), 200);
  }

  (Object?, int) _cancelGroup(String groupId) {
    final ids = [
      for (final r in _reservations)
        if (r.reservationGroupId == groupId) r.reservationId,
    ];
    if (ids.isEmpty) return ({'error': ReservationErrorCodeNames.notFound}, 404);
    return ([for (final id in ids) _cancelReservation(id).$1], 200);
  }

  (Object?, int) _moveReservation(String id, Map<String, dynamic> body) {
    final index = _reservations.indexWhere((r) => r.reservationId == id);
    if (index < 0) return ({'error': ReservationErrorCodeNames.notFound}, 404);
    final moved = _withState(
      _reservations[index],
      ReservationStateNames.confirmed,
      startsAt: DateTime.parse(body['startsAtUtc'] as String),
    );
    _reservations[index] = moved;
    return (moved.toJson(), 200);
  }

  // ---- Деньги ----

  /// Онлайн-оплаты в показе нет. Заявку «у стойки» администратор принимает через
  /// [counterAcceptsAfter]: деньги приходят на баланс сами, как после оплаты в кассе.
  (Object?, int) _topUp(Map<String, dynamic> body) {
    final amount = (body['amountMinorUnits'] as num?)?.toInt() ?? 0;
    if (amount <= 0) return ({'error': 'invalid_amount'}, 400);
    if (body['method'] != TopUpMethodNames.counter) {
      return ({'error': PaymentIntentErrorCodeNames.onlinePaymentUnavailable}, 409);
    }
    final intent = PlayerTopUpIntentDto(
      paymentIntentId: 'pay-${_seq++}',
      amountMinorUnits: amount,
      currencyCode: DemoData.currency,
      state: PaymentIntentStateNames.pending,
      purpose: 'wallet_top_up',
      method: TopUpMethodNames.counter,
      createdAtUtc: _now,
      isExpired: false,
    );
    _topUps.insert(0, intent);
    return (intent.toJson(), 200);
  }

  void _settleCounterTopUps() {
    for (var i = 0; i < _topUps.length; i++) {
      final t = _topUps[i];
      if (t.state != PaymentIntentStateNames.pending ||
          _now.difference(t.createdAtUtc) < counterAcceptsAfter) {
        continue;
      }
      _topUps[i] = _intentWithState(t, PaymentIntentStateNames.fulfilled);
      walletBalance += t.amountMinorUnits;
      _ledger.add(_entry(LedgerEntryTypeNames.topUp, t.amountMinorUnits, _now));
    }
  }

  PlayerTopUpIntentDto _intentWithState(PlayerTopUpIntentDto t, String state) =>
      PlayerTopUpIntentDto(
        paymentIntentId: t.paymentIntentId,
        amountMinorUnits: t.amountMinorUnits,
        currencyCode: t.currencyCode,
        state: state,
        purpose: t.purpose,
        method: t.method,
        createdAtUtc: t.createdAtUtc,
        fulfilledAtUtc: state == PaymentIntentStateNames.fulfilled ? _now : null,
        isExpired: false,
      );

  (Object?, int) _cancelTopUp(String id) {
    final index = _topUps.indexWhere((t) => t.paymentIntentId == id);
    if (index < 0) return ({'error': 'top_up_not_found'}, 404);
    if (_topUps[index].state != PaymentIntentStateNames.pending) {
      return ({'error': 'top_up_not_pending'}, 409);
    }
    _topUps[index] = _intentWithState(_topUps[index], PaymentIntentStateNames.cancelled);
    return (_topUps[index].toJson(), 200);
  }

  (Object?, int) _purchasePackage(String definitionId) {
    final offer = DemoData.packages.where((p) => p.packageDefinitionId == definitionId).firstOrNull;
    if (offer == null) return ({'error': 'package_not_found'}, 404);
    if (offer.priceMinorUnits > walletBalance) {
      return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    }
    walletBalance -= offer.priceMinorUnits;
    _ledger.add(_entry(LedgerEntryTypeNames.packagePurchase, -offer.priceMinorUnits, _now));
    final bought = PlayerPackageDto(
      playerPackageId: 'pkg-${_seq++}',
      packageDefinitionId: definitionId,
      playerAccountId: DemoData.playerAccountId,
      name: offer.name,
      purchasedPrice: DemoData.money(offer.priceMinorUnits),
      includedSeconds: offer.includedSeconds,
      bonusSeconds: offer.bonusSeconds,
      remainingIncludedSeconds: offer.includedSeconds,
      remainingBonusSeconds: offer.bonusSeconds,
      purchasedAtUtc: _now,
      expiresAtUtc: _now.add(Duration(days: offer.expiresAfterDays)),
    );
    _packages.add(bought);
    return (bought.toJson(), 200);
  }

  // ---- Бар ----

  (Object?, int) _placeOrder(Map<String, dynamic> body) {
    final lines = [
      for (final line in (body['lines'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>())
        for (final item in DemoData.shop.where((i) => i.productId == line['productId']))
          ShopOrderLineDto(
            productId: item.productId,
            name: item.name,
            unitPrice: item.price,
            quantity: (line['quantity'] as num).toInt(),
            lineTotal: DemoData.money(item.price.minorUnits * (line['quantity'] as num).toInt()),
          ),
    ];
    if (lines.isEmpty) return ({'error': 'empty_order'}, 400);
    final total = lines.fold<int>(0, (sum, l) => sum + l.lineTotal.minorUnits);
    if (total > walletBalance) return ({'error': BillingErrorCodeNames.insufficientFunds}, 409);
    walletBalance -= total;
    _ledger.add(_entry(LedgerEntryTypeNames.walletPayment, -total, _now));
    final order = ShopOrderDto(
      id: 'order-${_seq++}',
      branchId: rudakiBranchId,
      seatId: '$rudakiBranchId-seat-7',
      playerAccountId: DemoData.playerAccountId,
      playerDisplayName: _displayName,
      status: ShopOrderStatusNames.placed,
      total: DemoData.money(total),
      lines: lines,
      placedAtUtc: _now,
      version: 1,
      seatName: 'ПК 07',
    );
    _orders.insert(0, order);
    return (order.toJson(), 200);
  }

  (Object?, int) _cancelOrder(String id) {
    final index = _orders.indexWhere((o) => o.id == id);
    if (index < 0) return ({'error': 'order_not_found'}, 404);
    final o = _orders[index];
    if (o.status != ShopOrderStatusNames.placed) return ({'error': 'order_not_cancellable'}, 409);
    walletBalance += o.total.minorUnits;
    _ledger.add(_entry(LedgerEntryTypeNames.refund, o.total.minorUnits, _now));
    _orders[index] = ShopOrderDto(
      id: o.id,
      branchId: o.branchId,
      seatId: o.seatId,
      playerAccountId: o.playerAccountId,
      playerDisplayName: o.playerDisplayName,
      status: ShopOrderStatusNames.cancelled,
      total: o.total,
      lines: o.lines,
      placedAtUtc: o.placedAtUtc,
      cancelledAtUtc: _now,
      version: o.version + 1,
      seatName: o.seatName,
    );
    return (_orders[index].toJson(), 200);
  }

  // ---- Профиль и витрина ----

  /// Смена номера в показе: код тот же, что у входа, PIN не сверяется.
  (Object?, int) _changePhone(Map<String, dynamic> body) {
    if (body['code'] != smsCode) {
      return ({'error': PhoneVerificationErrorCodeNames.invalidCode, 'remainingAttempts': 2}, 400);
    }
    final digits = (body['phone'] as String? ?? '').replaceAll(RegExp(r'\D'), '');
    _phone = digits.length == 9 ? '+992$digits' : '+$digits';
    return (_me.person.toJson(), 200);
  }

  (Object?, int) _updateProfile(Map<String, dynamic> body) {
    if (body.containsKey('preferredLocale')) _preferredLocale = body['preferredLocale'] as String?;
    if (body['displayName'] is String) _displayName = body['displayName'] as String;
    return (_profile.toJson(), 200);
  }

  Map<String, dynamic> get _signedIn => {
    'playerAccountId': DemoData.playerAccountId,
    'organizationId': organizationId,
    'platformPersonId': DemoData.platformPersonId,
    'preferredLocale': _preferredLocale,
    'profileCompleted': true,
    'displayName': _displayName,
    'phoneVerified': true,
    'accessToken': accessToken,
    'accessTokenExpiresAtUtc': '2099-01-01T00:00:00Z',
    'refreshToken': 'demo-refresh',
    'refreshTokenExpiresAtUtc': '2099-01-01T00:00:00Z',
  };

  int get _heldTotal => _held.values.fold(0, (sum, v) => sum + v);

  MeDto get _me => MeDto(
    person: MePersonDto(
      platformPersonId: DemoData.platformPersonId,
      phoneNumber: _phone,
      displayName: _displayName,
      preferredLocale: _preferredLocale,
      phoneVerified: true,
      pinSet: true,
      networkBanned: false,
    ),
    clubs: [
      MyClubDto(
        organizationId: organizationId,
        organizationName: DemoData.clubName,
        playerAccountId: DemoData.playerAccountId,
        homeBranchId: rudakiBranchId,
        currencyCode: DemoData.currency,
        walletBalanceMinorUnits: walletBalance,
        heldMinorUnits: _heldTotal,
        debtMinorUnits: 0,
        visitCount: 3,
      ),
    ],
  );

  PlayerDashboardDto get _dashboard {
    final session = _session;
    return PlayerDashboardDto(
      walletBalance: DemoData.money(walletBalance),
      heldBalance: DemoData.money(_heldTotal),
      debtBalance: DemoData.money(0),
      activeSession: session == null
          ? null
          : ActiveSessionDto(
              sessionId: session.id,
              seatId: session.seatId,
              seatName: session.seatName,
              startedAtUtc: session.startedAt,
              durationMode: SessionDurationModes.fixed,
              remainingSeconds: session.endsAt.difference(_now).inSeconds,
              currencyCode: DemoData.currency,
              tariffName: session.tariff.name,
              pricePerHourMinorUnits: session.tariff.pricePerHourMinorUnits,
              zoneName: 'Общий зал',
            ),
    );
  }

  PlayerProfileDto get _profile => PlayerProfileDto(
    playerAccountId: DemoData.playerAccountId,
    displayName: _displayName,
    phoneNumber: DemoData.phone,
    phoneVerified: true,
    preferredLocale: _preferredLocale,
    marketingOptIn: false,
    homeBranchId: rudakiBranchId,
    homeBranchName: 'Орбита на Рудаки',
  );

  PlayerLoyaltyDto get _loyalty => PlayerLoyaltyDto(
    topUpEnabled: true,
    topUpPercentBasisPoints: 500,
    shopEnabled: false,
    shopPercentBasisPoints: 0,
    sessionEnabled: false,
    sessionPercentBasisPoints: 0,
    totalEarned: DemoData.money(250),
    recent: [
      CashbackEntryDto(
        amountMinorUnits: 250,
        currencyCode: DemoData.currency,
        reason: 'top_up',
        createdAtUtc: _now.subtract(const Duration(days: 2)),
      ),
    ],
  );

  ClubReviewsPageDto get _reviews => ClubReviewsPageDto(
    rating: 4.7,
    reviewCount: 126,
    items: [
      for (final (i, (name, stars, text)) in const [
        ('Сухроб', 5, 'Быстрые ПК, админ помог с аккаунтом Steam.'),
        ('Мадина', 5, 'Чисто, тихо, хороший VIP.'),
        ('Алишер', 4, 'Вечером бывает шумно, но играть удобно.'),
      ].indexed)
        ClubReviewDto(
          reviewId: 'review-$i',
          authorName: name,
          rating: stars,
          comment: text,
          createdAtUtc: _now.subtract(Duration(days: 3 + i * 4)),
        ),
    ],
  );

  PlayerAchievementsDto get _achievements => const PlayerAchievementsDto(
    level: 2,
    visitCount: 3,
    playedMinutes: 600,
    minutesToNextLevel: 300,
    achievements: [],
  );

  PlayerReferralDto get _referral => const PlayerReferralDto(
    enabled: false,
    referrerBonusMinorUnits: 0,
    inviteeBonusMinorUnits: 0,
    minimumTopUpMinorUnits: 0,
    currencyCode: DemoData.currency,
    invitedCount: 0,
    rewardedCount: 0,
    earnedMinorUnits: 0,
    hasClaimedCode: false,
    canClaimCode: false,
  );

  Map<String, dynamic> _page(Iterable<Object?> items) => {
    'items': items.toList(),
    'nextCursor': null,
  };

  /// Остаток после строки — тот, что есть на момент записи: строки пишутся сразу после
  /// движения денег.
  PlayerLedgerEntryDto _entry(String type, int amount, DateTime at, {int seconds = 0}) =>
      PlayerLedgerEntryDto(
        ledgerEntryId: 'led-${_seq++}',
        entryType: type,
        amount: DemoData.money(amount),
        quantitySeconds: seconds,
        createdAtUtc: at,
        walletBalanceAfter: DemoData.money(walletBalance),
      );

  PlayerVisitReceiptDto _receipt(String sessionId) {
    final visit = DemoData.visits(
      _now,
    ).firstWhere((v) => v.sessionId == sessionId, orElse: () => DemoData.visits(_now).first);
    return PlayerVisitReceiptDto(
      receiptNumber: 'ORB-${visit.sessionId.hashCode.abs() % 100000}',
      createdAtUtc: visit.endedAtUtc ?? _now,
      sessionId: visit.sessionId,
      seatName: visit.seatName,
      startedAtUtc: visit.startedAtUtc,
      endedAtUtc: visit.endedAtUtc,
      timeChargeMinorUnits: visit.timeChargeMinorUnits,
      posLines: [
        if (visit.posTotalMinorUnits > 0)
          PlayerPurchaseLineDto(
            productName: 'Coca-Cola 0,5',
            quantity: visit.posTotalMinorUnits ~/ 800,
            unitPriceMinorUnits: 800,
            lineTotalMinorUnits: visit.posTotalMinorUnits ~/ 800 * 800,
          ),
      ],
      posTotalMinorUnits: visit.posTotalMinorUnits,
      grandTotalMinorUnits: visit.grandTotalMinorUnits,
      currencyCode: visit.currencyCode,
    );
  }
}

class _DemoSession {
  _DemoSession({
    required this.id,
    required this.seatId,
    required this.seatName,
    required this.startedAt,
    required this.endsAt,
    required this.tariff,
  });

  final String id;
  final String seatId;
  final String seatName;
  final DateTime startedAt;
  DateTime endsAt;
  final TariffOptionDto tariff;
}
