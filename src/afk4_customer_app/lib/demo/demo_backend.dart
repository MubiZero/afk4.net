import 'dart:convert';

import 'package:http/http.dart' as http;

import '../api/contracts.dart';
import 'demo_data.dart';

/// Учебный сервер в памяти: приложение листается без живого API, деньги, брони и заказы
/// меняются от действий человека, наружу не уходит ничего. Включается сборкой с
/// `--dart-define=AFK4_DEMO=true` (см. `main.dart`).
///
/// Ответы собираются из DTO контрактов (`toJson`), а не руками набранными картами: разойдись
/// учебный ответ с контрактом, это поймает компилятор, а не экран в показе.
class DemoBackend extends http.BaseClient {
  static const String smsCode = '1111';
  static const String accessToken = 'demo-access';
  static const String organizationId = DemoData.organizationId;
  static const String rudakiBranchId = DemoData.rudakiBranchId;
  static const String nightPackageId = DemoData.nightPackageId;

  /// Пути, на которые не нашлось ответа: `'МЕТОД /путь'`. Тест обхода экранов требует пустоты.
  final List<String> unhandled = [];

  /// Задержка ответа. В показе без неё не видно скелетонов и спиннеров; тесты ставят ноль.
  final Duration latency;

  int walletBalance = 4500;
  final List<PlayerReservationDto> _reservations = [];
  final List<PlayerPackageDto> _packages = [];
  final List<PlayerTopUpIntentDto> _topUps = [];
  final List<ShopOrderDto> _orders = [];
  final List<PlayerLedgerEntryDto> _ledger = [];
  int _seq = 1;

  DateTime get _now => DateTime.now().toUtc();

  DemoBackend({this.latency = const Duration(milliseconds: 150)}) {
    final now = _now;
    final tomorrow = DateTime.utc(now.year, now.month, now.day + 1, 14);
    _reservations.add(PlayerReservationDto(
      reservationId: 'res-demo',
      seatId: '$rudakiBranchId-seat-7',
      seatName: 'ПК 07',
      startsAtUtc: tomorrow,
      endsAtUtc: tomorrow.add(const Duration(hours: 3)),
      state: 'confirmed',
      tariffName: 'Общий зал',
      estimatedCostMinorUnits: 2520,
      currencyCode: DemoData.currency,
    ));
    _packages.add(PlayerPackageDto(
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
    ));
    _ledger.addAll([
      _entry('top_up', 5000, now.subtract(const Duration(days: 2)), balanceAfter: 7000),
      _entry('package_purchase', -2500, now.subtract(const Duration(days: 2)), balanceAfter: 4500),
    ]);
  }

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final body = request is http.Request && request.body.isNotEmpty
        ? jsonDecode(request.body) as Map<String, dynamic>
        : const <String, dynamic>{};
    final (payload, status) = _route(request.method, request.url.path, body);
    if (status == 404) unhandled.add('${request.method} ${request.url.path}');
    if (latency > Duration.zero) await Future<void>.delayed(latency);
    return http.StreamedResponse(
      Stream.value(utf8.encode(payload == null ? '' : jsonEncode(payload))),
      status,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );
  }

  (Object?, int) _route(String method, String path, Map<String, dynamic> body) {
    final branch = RegExp(r'^/api/me/branches/([^/]+)/(.+)$').firstMatch(path);
    if (branch != null) return _branchRoute(method, branch.group(1)!, branch.group(2)!, body);

    final session = RegExp(r'^/api/me/sessions/([^/]+)/(.+)$').firstMatch(path);
    if (session != null) return _sessionRoute(method, session.group(1)!, session.group(2)!);

    final reservation = RegExp(r'^/api/me/reservations/([^/]+)$').firstMatch(path);
    if (reservation != null && method == 'DELETE') return _cancelReservation(reservation.group(1)!);

    final receipt = RegExp(r'^/api/me/visits/([^/]+)/receipt$').firstMatch(path);
    if (receipt != null) return (_receipt(receipt.group(1)!), 200);

    return switch ((method, path)) {
      ('GET', '/api/public/organizations') => ([DemoData.organization], 200),
      ('POST', '/api/public/register/start') =>
        (const PlayerCodeSignInStartedResponse(expiresInSeconds: 300, resendAfterSeconds: 60).toJson(), 200),
      ('POST', '/api/public/register/confirm') =>
        body['code'] == smsCode ? (_session, 200) : ({'error': 'invalid_code'}, 400),
      ('POST', '/api/public/player/refresh') => (_session, 200),
      ('POST', '/api/public/player/sign-out') => (null, 204),
      ('GET', '/api/me') => (_me.toJson(), 200),
      ('GET', '/api/me/dashboard') => (_dashboard.toJson(), 200),
      ('GET', '/api/me/features') => ({'features': ['online_booking', 'online_topup', 'shop']}, 200),
      ('GET', '/api/me/profile') => (_profile.toJson(), 200),
      ('GET', '/api/me/reservations') => ([for (final r in _reservations) r.toJson()], 200),
      ('POST', '/api/me/reservations') => _createReservation(body),
      ('POST', '/api/me/reservations/quote') => (_quote(body).toJson(), 200),
      ('GET', '/api/me/visits') => (_page(DemoData.visits(_now).map((v) => v.toJson())), 200),
      ('GET', '/api/me/purchases') => (_page(const []), 200),
      ('GET', '/api/me/wallet/ledger') => (_page(_ledger.reversed.map((e) => e.toJson())), 200),
      ('GET', '/api/me/wallet/top-up-intents') => ([for (final t in _topUps) t.toJson()], 200),
      ('GET', '/api/me/wallet/top-up-methods') => (const PlayerTopUpMethodsDto(counter: true, online: true).toJson(), 200),
      ('POST', '/api/me/wallet/top-up-intent') => _topUp(body),
      ('GET', '/api/me/packages') => ([for (final p in _packages) p.toJson()], 200),
      ('GET', '/api/me/loyalty') => (_loyalty.toJson(), 200),
      ('GET', '/api/me/news') => ([for (final n in DemoData.news(_now)) n.toJson()], 200),
      ('GET', '/api/me/shop/catalog') => ([for (final i in DemoData.shop) i.toJson()], 200),
      ('GET', '/api/me/shop/orders') => ([for (final o in _orders) o.toJson()], 200),
      ('POST', '/api/me/shop/orders') => _placeOrder(body),
      ('GET', '/api/me/notifications') =>
        (const PlayerNotificationsDto(notifications: [], unreadCount: 0).toJson(), 200),
      ('POST', '/api/me/notifications/read') => (null, 204),
      ('GET', '/api/me/reviews/pending') => (null, 204),
      ('GET', '/api/me/achievements') => (_achievements.toJson(), 200),
      ('GET', '/api/me/referral') => (_referral.toJson(), 200),
      ('GET', '/api/me/friends') =>
        (const FriendsDto(friends: [], incoming: [], outgoing: [], showsPresence: true).toJson(), 200),
      ('POST', '/api/me/devices') => (null, 204),
      _ => (null, 404),
    };
  }

  (Object?, int) _branchRoute(String method, String branchId, String rest, Map<String, dynamic> body) {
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
            acceptanceMode: 'auto',
            respondWithinMinutes: 15,
            prepaymentRequired: false,
            activeReservations: _reservations.length,
            maxActiveReservations: 3,
            holdSeatAfterStartMinutes: 20,
          ).toJson(),
          200
        ),
      _ => (null, 404),
    };
  }

  (Object?, int) _sessionRoute(String method, String sessionId, String rest) => (null, 404);

  Map<String, dynamic> get _session => {
        'playerAccountId': DemoData.playerAccountId,
        'organizationId': organizationId,
        'platformPersonId': DemoData.platformPersonId,
        'preferredLocale': null,
        'profileCompleted': true,
        'displayName': DemoData.playerName,
        'phoneVerified': true,
        'accessToken': accessToken,
        'accessTokenExpiresAtUtc': '2099-01-01T00:00:00Z',
        'refreshToken': 'demo-refresh',
        'refreshTokenExpiresAtUtc': '2099-01-01T00:00:00Z',
      };

  MeDto get _me => MeDto(
        person: const MePersonDto(
          platformPersonId: DemoData.platformPersonId,
          phoneNumber: DemoData.phone,
          displayName: DemoData.playerName,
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
            heldMinorUnits: 0,
            debtMinorUnits: 0,
            visitCount: 3,
          ),
        ],
      );

  PlayerDashboardDto get _dashboard => PlayerDashboardDto(
        walletBalance: DemoData.money(walletBalance),
        heldBalance: DemoData.money(0),
        debtBalance: DemoData.money(0),
      );

  PlayerProfileDto get _profile => const PlayerProfileDto(
        playerAccountId: DemoData.playerAccountId,
        displayName: DemoData.playerName,
        phoneNumber: DemoData.phone,
        phoneVerified: true,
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
              createdAtUtc: _now.subtract(const Duration(days: 2))),
        ],
      );

  PlayerAchievementsDto get _achievements =>
      const PlayerAchievementsDto(level: 2, visitCount: 3, playedMinutes: 600, minutesToNextLevel: 300, achievements: []);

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

  Map<String, dynamic> _page(Iterable<Object?> items) => {'items': items.toList(), 'nextCursor': null};

  PlayerLedgerEntryDto _entry(String type, int amount, DateTime at, {required int balanceAfter}) => PlayerLedgerEntryDto(
        ledgerEntryId: 'led-${_seq++}',
        entryType: type,
        amount: DemoData.money(amount),
        quantitySeconds: 0,
        createdAtUtc: at,
        walletBalanceAfter: DemoData.money(balanceAfter),
      );

  /// Онлайн-пополнение в учебном режиме проходит сразу: банка нет, ждать нечего. Пополнение
  /// «у стойки» остаётся ожидающим, как в жизни, пока его не примет администратор.
  (Object?, int) _topUp(Map<String, dynamic> body) {
    final amount = (body['amountMinorUnits'] as num?)?.toInt() ?? 0;
    if (amount <= 0) return ({'error': 'invalid_amount'}, 400);
    final online = body['method'] == 'online';
    final intent = PlayerTopUpIntentDto(
      paymentIntentId: 'pay-${_seq++}',
      amountMinorUnits: amount,
      currencyCode: DemoData.currency,
      state: online ? 'fulfilled' : 'pending',
      purpose: 'wallet_top_up',
      method: online ? 'online' : 'counter',
      createdAtUtc: _now,
      fulfilledAtUtc: online ? _now : null,
      isExpired: false,
    );
    _topUps.insert(0, intent);
    if (online) {
      walletBalance += amount;
      _ledger.add(_entry('top_up', amount, _now, balanceAfter: walletBalance));
    }
    return (intent.toJson(), 200);
  }

  (Object?, int) _purchasePackage(String definitionId) {
    final offer = DemoData.packages.where((p) => p.packageDefinitionId == definitionId).firstOrNull;
    if (offer == null) return (null, 404);
    if (offer.priceMinorUnits > walletBalance) return ({'error': 'insufficient_funds'}, 409);
    walletBalance -= offer.priceMinorUnits;
    _ledger.add(_entry('package_purchase', -offer.priceMinorUnits, _now, balanceAfter: walletBalance));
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

  ReservationQuoteDto _quote(Map<String, dynamic> body) {
    final starts = DateTime.parse(body['startsAtUtc'] as String);
    final ends = DateTime.parse(body['endsAtUtc'] as String);
    final minutes = ends.difference(starts).inMinutes;
    return ReservationQuoteDto(
      tariffVersionId: 'tv-t1',
      tariffName: 'Общий зал',
      requestedMinutes: minutes,
      billableMinutes: minutes,
      amountMinorUnits: minutes * 14,
      currencyCode: DemoData.currency,
      seatCount: (body['seatCount'] as num?)?.toInt(),
    );
  }

  (Object?, int) _createReservation(Map<String, dynamic> body) {
    final starts = DateTime.parse(body['startsAtUtc'] as String);
    final ends = DateTime.parse(body['endsAtUtc'] as String);
    final created = PlayerReservationDto(
      reservationId: 'res-${_seq++}',
      startsAtUtc: starts,
      endsAtUtc: ends,
      state: 'confirmed',
      seatId: '$rudakiBranchId-seat-11',
      seatName: 'ПК 11',
      tariffName: 'Общий зал',
      estimatedCostMinorUnits: ends.difference(starts).inMinutes * 14,
      currencyCode: DemoData.currency,
    );
    _reservations.add(created);
    return (created.toJson(), 200);
  }

  (Object?, int) _cancelReservation(String id) {
    final index = _reservations.indexWhere((r) => r.reservationId == id);
    if (index < 0) return (null, 404);
    final r = _reservations.removeAt(index);
    final cancelled = PlayerReservationDto(
      reservationId: r.reservationId,
      seatId: r.seatId,
      seatName: r.seatName,
      startsAtUtc: r.startsAtUtc,
      endsAtUtc: r.endsAtUtc,
      state: 'cancelled',
      tariffName: r.tariffName,
      currencyCode: r.currencyCode,
    );
    return (cancelled.toJson(), 200);
  }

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
    final total = lines.fold<int>(0, (sum, l) => sum + l.lineTotal.minorUnits);
    if (lines.isEmpty) return ({'error': 'empty_order'}, 400);
    if (total > walletBalance) return ({'error': 'insufficient_funds'}, 409);
    walletBalance -= total;
    final order = ShopOrderDto(
      id: 'order-${_seq++}',
      branchId: rudakiBranchId,
      seatId: '$rudakiBranchId-seat-7',
      playerAccountId: DemoData.playerAccountId,
      playerDisplayName: DemoData.playerName,
      status: 'placed',
      total: DemoData.money(total),
      lines: lines,
      placedAtUtc: _now,
      version: 1,
      seatName: 'ПК 07',
    );
    _orders.insert(0, order);
    return (order.toJson(), 200);
  }

  PlayerVisitReceiptDto _receipt(String sessionId) {
    final visit = DemoData.visits(_now).firstWhere((v) => v.sessionId == sessionId,
        orElse: () => DemoData.visits(_now).first);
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
              lineTotalMinorUnits: visit.posTotalMinorUnits ~/ 800 * 800),
      ],
      posTotalMinorUnits: visit.posTotalMinorUnits,
      grandTotalMinorUnits: visit.grandTotalMinorUnits,
      currencyCode: visit.currencyCode,
    );
  }
}
