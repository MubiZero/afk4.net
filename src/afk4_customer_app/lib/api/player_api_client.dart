import 'dart:convert';

import 'package:http/http.dart' as http;

import '../auth/player_session.dart';
import 'contracts.dart';

/// Ошибка запроса к API. Несёт код состояния: 410 на коде — «код устарел», 403 на
/// действии — «возможность выключена», и на экране это разные тексты.
class PlayerApiException implements Exception {
  const PlayerApiException(this.statusCode, this.message, {this.details = const {}});

  final int? statusCode;
  final String message;

  /// Что сервер прислал рядом с кодом: сколько попыток осталось, через сколько секунд можно
  /// повторить, какая сейчас версия заказа. Экран без этого говорит общими словами о том, что
  /// сервер уже объяснил точно.
  final Map<String, dynamic> details;

  /// Целое число из тела отказа. null — поля нет или оно не число.
  int? detailAsInt(String field) => switch (details[field]) {
    final int value => value,
    final double value => value.toInt(),
    _ => null,
  };

  /// Сколько попыток ввести код из SMS осталось. null — сервер не сказал или попыток нет:
  /// «осталось 0» человеку ничего не объясняет, ему нужен новый код.
  int? get attemptsLeft => switch (detailAsInt('remainingAttempts')) {
    final int left when left > 0 => left,
    _ => null,
  };

  /// Клуб выбран, а счёта в нём у человека ещё нет. Это не сбой: счёт открывается первым
  /// действием — бронью или пополнением, — и до него в клубе просто нечего показывать.
  bool get isNoAccountInClub =>
      statusCode == 409 && message == PlayerAccessErrorCodeNames.clubNotSelected;

  /// Запрос не дошёл до сервера: связи нет, она оборвалась или ответа не дождались. Отличать
  /// это от отказа обязательно — «попробуйте ещё раз» уместно только здесь.
  bool get isOffline => statusCode == null && message == 'network';

  /// Неизвестно, дошло ли действие до дела: связь оборвалась, ответ пришёл битым или сервер
  /// сказал «не сейчас» (408, 425, 429, 5xx) — он мог принять запрос и не успеть ответить.
  /// Денежное действие после такого исхода обязано повторяться с тем же ключом идемпотентности;
  /// новый ключ разрешён только после успеха или решённого отказа (остальные 4xx). Кроме
  /// `concurrent_change`: два действия встретились, и первое, с тем же ключом, могло пройти.
  bool get isOutcomeUnknown {
    final status = statusCode;
    if (status == null || message == CommonErrorCodeNames.concurrentChange) return true;
    return status == 408 || status == 425 || status == 429 || status >= 500;
  }

  @override
  String toString() => 'PlayerApiException($statusCode, $message)';
}

/// Клиент API игрока.
///
/// Живёт долго и переживает смену сессии: вход и продление токена меняют её ВНУТРИ клиента,
/// а не создают новый. Пересоздание перемонтировало бы дерево экранов и перезапустило опросы —
/// на главной это видно как мигание живой сессии. Правило перенесено из веб-версии.
class PlayerApiClient {
  PlayerApiClient({
    required this.baseUrl,
    http.Client? httpClient,
    PlayerSession? session,
    void Function(PlayerSession?)? onSessionChanged,
    this.timeout = const Duration(seconds: 20),
  }) : _http = httpClient ?? http.Client(),
       _session = session,
       _onSessionChanged = onSessionChanged;

  final String baseUrl;
  final http.Client _http;

  /// Сколько ждать ответ, прежде чем считать запрос несостоявшимся.
  ///
  /// Без предела соединение, которое приняли и бросили — обычное дело в клубной сети и в
  /// мобильном интернете, — держит экран в «Покупаем…» вечно: future не завершается, и ни
  /// один `catch` не срабатывает. Двадцать секунд — заметно больше самого медленного
  /// обычного ответа и заметно меньше человеческого терпения.
  final Duration timeout;

  /// Кому сообщать о смене сессии. Задаётся и после создания клиента: оболочка, которая умеет
  /// писать сессию на диск и уводить на экран входа, рождается позже самого клиента.
  void Function(PlayerSession?)? _onSessionChanged;

  set onSessionChanged(void Function(PlayerSession?)? handler) => _onSessionChanged = handler;

  PlayerSession? _session;
  PlayerSession? get session => _session;

  /// Клуб, в котором игрок сейчас находится. Аккаунт один на всю сеть, поэтому клуб
  /// называется на каждом запросе — иначе сервер не знает, чей кошелёк показывать.
  /// null — клуб ещё не выбран; тогда работают только маршруты про самого человека.
  String? organizationId;

  /// Смена сессии без пересоздания клиента — см. комментарий к классу.
  void updateSession(PlayerSession? next) {
    _session = next;
    _onSessionChanged?.call(next);
  }

  /// Просит код на номер — и для нового человека, и для давнего. Дверь одна намеренно:
  /// отдельный вход и отдельная регистрация сами по себе рассказали бы звонящему, знаком
  /// ли нам его номер. Клуб здесь не называется — человек заводит себя сам.
  ///
  /// 400 — номер не похож на номер, 429 — слишком часто.
  Future<PlayerCodeSignInStartedResponse> startSignIn(String phoneNumber) async => _parse(
    await _post('/api/public/register/start', {'phoneNumber': phoneNumber}),
    PlayerCodeSignInStartedResponse.fromJson,
  );

  /// Код из SMS в обмен на сессию. Он же подтверждает номер: прочитать код с этого телефона
  /// — то же доказательство, которого требует подтверждение.
  ///
  /// 400 — код неверен, 410 — устарел или его не запрашивали, 403 — аккаунт закрыт.
  Future<PlayerSession> confirmSignIn({required String phoneNumber, required String code}) async {
    final body = await _post('/api/public/register/confirm', {
      'phoneNumber': phoneNumber,
      'code': code,
    });
    final signedIn = PlayerSession.fromJson(body);
    updateSession(signedIn);
    return signedIn;
  }

  /// Кто я и где у меня счета. Единственный маршрут, которому клуб не нужен: он клубы и
  /// перечисляет.
  Future<MeDto> getMe() async => _parse(await getJson('/api/me'), MeDto.fromJson);

  /// Имя и язык человека — те два поля, которые спрашиваются при регистрации. Они
  /// принадлежат человеку, а не клубу, поэтому живут отдельно от клубного профиля.
  Future<MePersonDto> updateMe({required String displayName, String? preferredLocale}) async =>
      _parse(
        await sendJson(
          'PATCH',
          '/api/me',
          _wire(
            UpdateMyProfileRequest(
              displayName: displayName,
              preferredLocale: preferredLocale,
            ).toJson(),
          ),
        ),
        MePersonDto.fromJson,
      );

  /// День рождения в профиле — по желанию; `null` стирает его. Дата строкой `yyyy-MM-dd`.
  ///
  /// 400 `invalid_birth_date` — дата в будущем или возраст вне 5–110 лет.
  Future<MePersonDto> setBirthDate(String? birthDate) async => _parse(
    // Без `_wire`: явный `null` здесь и есть «стереть дату».
    await sendJson('PUT', '/api/me/birth-date', SetBirthDateRequest(birthDate: birthDate).toJson()),
    MePersonDto.fromJson,
  );

  /// Задаёт сетевой PIN — тот, которым игрок садится за ПК. Первый задаётся без доказательств,
  /// заданный меняется нынешним PIN ([currentPin]) или кодом из SMS на номер аккаунта ([code],
  /// его шлёт [sendPinResetCode]).
  ///
  /// 400 `invalid_pin` — не шесть цифр; `current_pin_required`; `current_pin_refused` — неверный
  /// или заперт; `invalid_code` с `remainingAttempts`; 410 и 429 — код устарел или исчерпан.
  Future<void> setPin(String pin, {String? currentPin, String? code}) async {
    _ensureSuccess(
      await _sendAuthed(
        'PUT',
        '/api/me/pin',
        body: _wire(SetMyPinRequest(pin: pin, currentPin: currentPin, code: code).toJson()),
      ),
    );
  }

  /// Код для смены забытого PIN уходит на номер аккаунта.
  ///
  /// 429 `cooldown_active` с `resendAfterSeconds`; 502 `sms_unavailable`.
  Future<PlayerPhoneVerificationStartedResponse> sendPinResetCode() async => _parse(
    await sendJson('POST', '/api/me/pin/reset-code'),
    PlayerPhoneVerificationStartedResponse.fromJson,
  );

  /// Смена номера аккаунта, шаг первый: код уходит на новый номер.
  ///
  /// 409 `pin_not_set` — подтвердить смену нечем; 409 `pin_too_fresh` с `retryAfterSeconds` —
  /// PIN задан недавно; 409 `active_session` — игрок за ПК;
  /// 400 `same_phone`; 429 `cooldown_active` с `resendAfterSeconds`.
  Future<PlayerPhoneVerificationStartedResponse> startPhoneChange(String phone) async => _parse(
    await sendJson(
      'POST',
      '/api/me/phone-change/start',
      StartPhoneChangeRequest(phone: phone).toJson(),
    ),
    PlayerPhoneVerificationStartedResponse.fromJson,
  );

  /// Шаг второй: код с нового номера и сетевой PIN. Возвращает личность с новым номером.
  ///
  /// 400 `invalid_code` с `remainingAttempts` или `pin_refused`; 409 `phone_already_in_use`.
  Future<MePersonDto> confirmPhoneChange({
    required String phone,
    required String code,
    required String pin,
  }) async => _parse(
    await sendJson(
      'POST',
      '/api/me/phone-change/confirm',
      ConfirmPhoneChangeRequest(phone: phone, code: code, pin: pin).toJson(),
    ),
    MePersonDto.fromJson,
  );

  /// Правила брони филиала — посчитанные под этого игрока: принимает ли клуб заявки, сколько
  /// ждать ответа, нужна ли предоплата именно ему.
  Future<PlayerBookingRulesDto> getBookingRules(String branchId) async => _parse(
    await getJson('/api/me/branches/${Uri.encodeComponent(branchId)}/booking-rules'),
    PlayerBookingRulesDto.fromJson,
  );

  Future<Map<String, dynamic>> getJson(String path) async {
    return _decode(await _sendAuthed('GET', path));
  }

  /// Главный экран: кошелёк, долг и текущая сессия.
  Future<PlayerDashboardDto> getDashboard() async =>
      _parse(await getJson('/api/me/dashboard'), PlayerDashboardDto.fromJson);

  /// Разбор ответа. Недостающее или чужого типа поле — такая же неудача запроса, как сетевой
  /// сбой: экран покажет ошибку загрузки вместо падения.
  static T _parse<T>(Map<String, dynamic> body, T Function(Map<String, dynamic>) fromJson) {
    try {
      return fromJson(body);
    } catch (_) {
      throw const PlayerApiException(null, 'malformed-body');
    }
  }

  /// Возможности, включённые клубу. Список неполный или недоступный — не повод прятать
  /// кнопку: право на запись всё равно проверяет сервер, а спрятанная кнопка выглядит как
  /// «сломалось». Отсюда fail-open: ошибка поднимается наверх, экран трактует её как
  /// «считаем включённым». Кривой ответ (нет массива) считается ошибкой, а не пустым списком —
  /// иначе рассинхрон версий тихо выключил бы половину приложения.
  Future<List<String>> getFeatures() async {
    final body = await getJson('/api/me/features');
    final features = body['features'];
    if (features is! List) {
      throw const PlayerApiException(null, 'malformed-features');
    }
    return features.cast<String>();
  }

  Future<CursorPage<PlayerVisitDto>> getVisits({String? cursor}) async => _parse(
    await getJson(_withCursor('/api/me/visits', cursor)),
    (body) => CursorPage.fromJson(body, PlayerVisitDto.fromJson),
  );

  Future<PlayerVisitReceiptDto> getVisitReceipt(String sessionId) async => _parse(
    await getJson('/api/me/visits/${Uri.encodeComponent(sessionId)}/receipt'),
    PlayerVisitReceiptDto.fromJson,
  );

  /// Визит, о котором ещё не спрашивали. null — спрашивать не о чем: сервер отвечает на это
  /// пустым 204, и превращать его в ошибку значило бы показывать сбой там, где всё в порядке.
  Future<PendingClubReviewDto?> getPendingReview() async {
    final response = await _sendAuthed('GET', '/api/me/reviews/pending');
    if (response.statusCode == 204) return null;
    return _parse(_decode(response), PendingClubReviewDto.fromJson);
  }

  Future<ClubReviewsPageDto> submitReview({
    required String sessionId,
    required int rating,
    String? comment,
  }) async => _parse(
    await sendJson(
      'POST',
      '/api/me/reviews',
      _wire(
        CreateClubReviewRequest(
          sessionId: sessionId,
          rating: rating,
          comment: comment == null || comment.trim().isEmpty ? null : comment.trim(),
        ).toJson(),
      ),
    ),
    ClubReviewsPageDto.fromJson,
  );

  /// Стаж игрока: уровень и достижения.
  Future<PlayerAchievementsDto> getAchievements() async =>
      _parse(await getJson('/api/me/achievements'), PlayerAchievementsDto.fromJson);

  Future<CursorPage<PlayerPurchaseDto>> getPurchases({String? cursor}) async => _parse(
    await getJson(_withCursor('/api/me/purchases', cursor)),
    (body) => CursorPage.fromJson(body, PlayerPurchaseDto.fromJson),
  );

  Future<CursorPage<PlayerLedgerEntryDto>> getWalletLedger({String? cursor}) async => _parse(
    await getJson(_withCursor('/api/me/wallet/ledger', cursor)),
    (body) => CursorPage.fromJson(body, PlayerLedgerEntryDto.fromJson),
  );

  static String _withCursor(String path, String? cursor) =>
      cursor == null ? path : '$path?cursor=${Uri.encodeQueryComponent(cursor)}';

  Future<PlayerProfileDto> getProfile() async =>
      _parse(await getJson('/api/me/profile'), PlayerProfileDto.fromJson);

  /// Меняет только переданные поля: не указанное остаётся как было. Слать весь профиль
  /// целиком значит затирать чужие изменения тем, что экран успел прочитать.
  Future<PlayerProfileDto> updateProfile({String? preferredLocale, bool? marketingOptIn}) async {
    final request = UpdatePlayerProfileRequest(
      preferredLocale: preferredLocale,
      marketingOptIn: marketingOptIn,
    );
    return _parse(
      await sendJson('PATCH', '/api/me/profile', _wire(request.toJson())),
      PlayerProfileDto.fromJson,
    );
  }

  Future<List<PlayerReservationDto>> getReservations() async {
    final list = await getJsonList('/api/me/reservations');
    return list.map((item) => _parse(item, PlayerReservationDto.fromJson)).toList();
  }

  /// 409 несёт причину: `insufficient_funds` — не хватает денег на бронь,
  /// `no_seats_available` — свободных ПК в зале на это время не осталось,
  /// `branch_required` — сеть из нескольких залов, а зал не назван.
  ///
  /// [branchId] — зал, в который придёт игрок. Нужен только первому действию в клубе: им
  /// открывается счёт, и у сети с несколькими залами сервер не гадает, в каком именно. У
  /// игрока со счётом зал уже записан, и присланный его не переписывает.
  Future<PlayerReservationDto> createReservation({
    required DateTime startsAtUtc,
    required DateTime endsAtUtc,
    required String idempotencyKey,
    String? tariffVersionId,
    String? branchId,
  }) async {
    final request = CreatePlayerReservationRequest(
      startsAtUtc: startsAtUtc.toUtc(),
      endsAtUtc: endsAtUtc.toUtc(),
      // Бронь замораживает деньги: повтор после обрыва обязан нести тот же ключ, иначе на
      // кошельке окажется заморожено вдвое.
      idempotencyKey: idempotencyKey,
      // Тариф уходит, только когда игрок его выбрал: у клуба может не быть прайса в системе,
      // и тогда бронь считают на стойке, как раньше.
      tariffVersionId: tariffVersionId,
      branchId: branchId,
    );
    final body = await sendJson('POST', '/api/me/reservations', _wire(request.toJson()));
    return _parse(body, PlayerReservationDto.fromJson);
  }

  /// Тарифы филиала. Филиал игрок узнаёт из своего профиля — сервер до этого держал его при себе.
  Future<List<TariffOptionDto>> getTariffs(String branchId) async {
    final list = await getJsonList('/api/me/branches/${Uri.encodeComponent(branchId)}/tariffs');
    return list.map((item) => _parse(item, TariffOptionDto.fromJson)).toList();
  }

  /// Что можно купить, сев за ПК с этим кодом: тарифы, варианты времени и готовые суммы. Всё
  /// считает сервер тем же расчётом, что и списание, — приложение ничего не угадывает. Неверный
  /// код считается попыткой, как и при старте: 400 `seating_code_invalid`, 429 при переборе.
  Future<PlayerStartOffersDto> getStartOffers(String seatingCode) async => _parse(
    await getJson(
      '/api/me/this-pc/start-offers?seatingCode=${Uri.encodeQueryComponent(seatingCode)}',
    ),
    PlayerStartOffersDto.fromJson,
  );

  /// Пакеты часов в прайсе филиала. Пустой список — клуб не продаёт пакеты, и это не ошибка.
  Future<List<PackageOptionDto>> getPackages(String branchId) async {
    final list = await getJsonList('/api/me/branches/${Uri.encodeComponent(branchId)}/packages');
    return list.map((item) => _parse(item, PackageOptionDto.fromJson)).toList();
  }

  /// Друзья, заявки и мой переключатель видимости — одним ответом на весь экран.
  Future<FriendsDto> getFriends() async =>
      _parse(await getJson('/api/me/friends'), FriendsDto.fromJson);

  /// Позвать в друзья по номеру.
  ///
  /// Ответ одинаков для любого чужого номера — по нему нельзя узнать, есть ли этот номер в
  /// сети. 409 бывает только на свой собственный номер (`friend_self`).
  Future<FriendsDto> sendFriendRequest(String phoneNumber) async => _parse(
    await sendJson(
      'POST',
      '/api/me/friends/requests',
      SendFriendRequestRequest(phoneNumber: phoneNumber).toJson(),
    ),
    FriendsDto.fromJson,
  );

  Future<FriendsDto> acceptFriendRequest(String friendRequestId) async => _parse(
    await sendJson(
      'POST',
      '/api/me/friends/requests/${Uri.encodeComponent(friendRequestId)}/accept',
    ),
    FriendsDto.fromJson,
  );

  Future<FriendsDto> declineFriendRequest(String friendRequestId) async => _parse(
    await sendJson(
      'POST',
      '/api/me/friends/requests/${Uri.encodeComponent(friendRequestId)}/decline',
    ),
    FriendsDto.fromJson,
  );

  Future<FriendsDto> removeFriend(String platformPersonId) async => _parse(
    await sendJson('DELETE', '/api/me/friends/${Uri.encodeComponent(platformPersonId)}'),
    FriendsDto.fromJson,
  );

  /// Показывать ли друзьям, что я сейчас в зале. Один переключатель на всех.
  Future<FriendsDto> setPresenceVisible(bool showsPresence) async => _parse(
    await sendJson(
      'PATCH',
      '/api/me/friends/presence',
      UpdatePresenceVisibilityRequest(showsPresence: showsPresence).toJson(),
    ),
    FriendsDto.fromJson,
  );

  /// События зала: турниры и вечера, на которые ещё можно записаться, плюс отменённые из
  /// тех, на которые игрок шёл, — весть об отмене обязана до него дойти.
  Future<List<PlayerTournamentDto>> getEvents(String branchId) async {
    final list = await getJsonList('/api/me/branches/${Uri.encodeComponent(branchId)}/tournaments');
    return list.map((item) => _parse(item, PlayerTournamentDto.fromJson)).toList();
  }

  /// Записаться на событие. Взнос, если он есть, списывается с кошелька этого клуба.
  ///
  /// 409 несёт причину: `tournament_full` — мест нет, `insufficient_funds` — не хватает денег,
  /// `tournament_already_started` — событие уже идёт, `tournament_already_registered` — запись
  /// уже есть, `tournament_cancelled` — клуб событие отменил.
  Future<PlayerTournamentDto> registerForEvent(String tournamentId) async {
    final body = await sendJson(
      'POST',
      '/api/me/tournaments/${Uri.encodeComponent(tournamentId)}/registration',
    );
    return _parse(body, PlayerTournamentDto.fromJson);
  }

  /// Сняться с события. До начала — взнос возвращается целиком.
  Future<PlayerTournamentDto> cancelEventRegistration(String tournamentId) async {
    final body = await sendJson(
      'DELETE',
      '/api/me/tournaments/${Uri.encodeComponent(tournamentId)}/registration',
    );
    return _parse(body, PlayerTournamentDto.fromJson);
  }

  /// «Приведи друга»: свой код, условия клуба и что уже вышло.
  Future<PlayerReferralDto> getReferral() async =>
      _parse(await getJson('/api/me/referral'), PlayerReferralDto.fromJson);

  /// Назвать код друга. Один раз в жизни аккаунта.
  ///
  /// 409 несёт причину: `referral_own_code` — это свой код, `referral_already_claimed` — код
  /// уже называли, `referral_window_closed` — аккаунт слишком старый, `referral_unknown_code` —
  /// такого кода в клубе нет, `referral_disabled` — клуб не платит за приглашения.
  Future<String?> claimReferralCode(String code) async {
    final body = await sendJson(
      'POST',
      '/api/me/referral/claim',
      ClaimReferralCodeRequest(code: code).toJson(),
    );
    return body['referrerDisplayName'] as String?;
  }

  /// Свои пакеты с остатком времени — вместе с потраченными и просроченными.
  Future<List<PlayerPackageDto>> getMyPackages() async {
    final list = await getJsonList('/api/me/packages');
    return list.map((item) => _parse(item, PlayerPackageDto.fromJson)).toList();
  }

  /// Покупает пакет за деньги кошелька. Открытая смена не нужна: пакет — предоплаченное
  /// время, и покупают его как раз до прихода в клуб.
  ///
  /// 409 несёт причину в теле: `insufficient_funds` — не хватает денег на кошельке.
  Future<PlayerPackageDto> purchasePackage({
    required String branchId,
    required String packageDefinitionId,
    required String idempotencyKey,
  }) async {
    final body = await sendJson(
      'POST',
      '/api/me/branches/${Uri.encodeComponent(branchId)}'
          '/packages/${Uri.encodeComponent(packageDefinitionId)}/purchase',
      PurchasePackageFromAppRequest(idempotencyKey: idempotencyKey).toJson(),
    );
    return _parse(body, PlayerPackageDto.fromJson);
  }

  /// Места филиала: за какое можно сесть сейчас и какое занято.
  Future<List<PlayerSeatDto>> getSeats(String branchId) async {
    final list = await getJsonList('/api/me/branches/${Uri.encodeComponent(branchId)}/seats');
    return list.map((item) => _parse(item, PlayerSeatDto.fromJson)).toList();
  }

  /// Начинает сессию за компьютером, код которого игрок прочитал с монитора. Платное действие,
  /// отсюда ключ идемпотентности.
  ///
  /// Код, а не выбор из списка: он доказывает, что человек стоит перед этой машиной. 400 —
  /// код не подошёл (истёк, чужой клуб или опечатка), 409 — не хватает денег или место успели
  /// занять.
  /// Возвращает место, за которым человек оказался: код называет машину, а имя места на экране
  /// подтверждает, что он не ошибся монитором.
  Future<String?> startSession({
    required String seatingCode,
    required String tariffRuleVersionId,
    required int durationMinutes,
    required String idempotencyKey,
    String? playerPackageId,
  }) async {
    final request = PlayerSelfStartRequest(
      seatingCode: seatingCode,
      tariffRuleVersionId: tariffRuleVersionId,
      durationMinutes: durationMinutes,
      idempotencyKey: idempotencyKey,
      playerPackageId: playerPackageId,
    );
    final body = await sendJson('POST', '/api/me/sessions/start', _wire(request.toJson()));
    final session = body['session'] as Map<String, dynamic>?;
    return session?['seatId'] as String?;
  }

  /// Во сколько обойдётся бронь. Считает сервер: правила округления и минимума живут в биллинге,
  /// и вторая арифметика в приложении разошлась бы с настоящим списанием.
  ///
  /// 404 — тариф сняли с публикации, пока игрок выбирал.
  /// Цена до подтверждения. `seatCount` умножает её на сервере: показанная и замороженная
  /// суммы обязаны приходить из одного места, иначе однажды разойдутся.
  Future<ReservationQuoteDto> quoteReservation({
    required String tariffVersionId,
    required DateTime startsAtUtc,
    required DateTime endsAtUtc,
    int seatCount = 1,
  }) async => _parse(
    await sendJson(
      'POST',
      '/api/me/reservations/quote',
      ReservationQuoteRequest(
        tariffVersionId: tariffVersionId,
        startsAtUtc: startsAtUtc.toUtc(),
        endsAtUtc: endsAtUtc.toUtc(),
        seatCount: seatCount,
      ).toJson(),
    ),
    ReservationQuoteDto.fromJson,
  );

  /// Бронь на компанию: несколько мест на одно время одним действием. Мест здесь количество —
  /// конкретную машину назначает клуб.
  ///
  /// 409 несёт причину: `insufficient_funds` — денег не хватает на всю компанию (частично не
  /// бронируется ничего), `invalid_seat_count` — столько мест одной бронью не берут,
  /// `no_seats_available` — столько свободных ПК на это время в зале нет.
  ///
  /// [branchId] — как и у одиночной брони, зал первого действия в клубе.
  Future<PlayerReservationGroupDto> createReservationGroup({
    required int seatCount,
    required DateTime startsAtUtc,
    required DateTime endsAtUtc,
    required String idempotencyKey,
    String? tariffVersionId,
    String? branchId,
  }) async {
    final request = CreatePlayerReservationGroupRequest(
      seatCount: seatCount,
      idempotencyKey: idempotencyKey,
      startsAtUtc: startsAtUtc.toUtc(),
      endsAtUtc: endsAtUtc.toUtc(),
      tariffVersionId: tariffVersionId,
      branchId: branchId,
    );
    final body = await sendJson('POST', '/api/me/reservations/group', _wire(request.toJson()));
    return _parse(body, PlayerReservationGroupDto.fromJson);
  }

  /// Отменяет всю компанию разом: передумали идти все.
  Future<List<PlayerReservationDto>> cancelReservationGroup(String reservationGroupId) async {
    final list = await getJsonListVia(
      'DELETE',
      '/api/me/reservations/group/${Uri.encodeComponent(reservationGroupId)}',
    );
    return list.map((item) => _parse(item, PlayerReservationDto.fromJson)).toList();
  }

  /// Перенести собственную бронь. Длительность остаётся прежней: «перенести» — это то же самое
  /// на другое время, а изменить длину — другое решение с другой ценой.
  Future<PlayerReservationDto> moveReservation(
    String reservationId, {
    required DateTime startsAtUtc,
    String? seatId,
    int? expectedVersion,
  }) async {
    final request = MovePlayerReservationRequest(
      startsAtUtc: startsAtUtc.toUtc(),
      seatId: seatId,
      expectedVersion: expectedVersion,
    );
    final body = await sendJson(
      'PATCH',
      '/api/me/reservations/${Uri.encodeComponent(reservationId)}',
      _wire(request.toJson()),
    );
    return _parse(body, PlayerReservationDto.fromJson);
  }

  Future<PlayerReservationDto> cancelReservation(String reservationId) async {
    final body = await sendJson(
      'DELETE',
      '/api/me/reservations/${Uri.encodeComponent(reservationId)}',
    );
    return _parse(body, PlayerReservationDto.fromJson);
  }

  /// Варианты продления с ценой от сервера: сколько спишется, до скольки и что останется.
  /// Цену клиент не считает — округления и окна тарифа знает только сервер.
  Future<PlayerExtendOffersDto> getExtendOffers(String sessionId) async => _parse(
    await getJson('/api/me/sessions/${Uri.encodeComponent(sessionId)}/extend-offers'),
    PlayerExtendOffersDto.fromJson,
  );

  /// Сколько вернётся, если встать сейчас: тот же расчёт, что при раннем выходе, без записи.
  Future<PlayerEndQuoteDto> getEndQuote(String sessionId) async => _parse(
    await getJson('/api/me/sessions/${Uri.encodeComponent(sessionId)}/end-quote'),
    PlayerEndQuoteDto.fromJson,
  );

  /// Продлевает идущую сессию. Деньги списываются сразу, поэтому запрос несёт ключ
  /// идемпотентности — см. `AttemptKey`. Ответ сервера не разбирается: главный экран
  /// всё равно перечитывает себя, а состояние сессии он берёт оттуда, а не из эха команды.
  ///
  /// 409 — на кошельке не хватает денег, 404 — сессия уже не идёт (или чужая).
  Future<void> extendSession({
    required String sessionId,
    required int additionalMinutes,
    required String idempotencyKey,
  }) async {
    final request = PlayerSelfExtendRequest(
      additionalMinutes: additionalMinutes,
      idempotencyKey: idempotencyKey,
    );
    await sendJson(
      'POST',
      '/api/me/sessions/${Uri.encodeComponent(sessionId)}/extend',
      request.toJson(),
    );
  }

  /// Игрок встаёт из-за ПК сам.
  ///
  /// Предоплаченная сессия списывается целиком при старте, поэтому ранний выход возвращает
  /// переплату на кошелёк. Возвращается то, что показать человеку: сколько минут списано (по
  /// правилам тарифа, а не по секундам) и сколько вернулось.
  ///
  /// 404 — сессия уже не идёт или чужая.
  Future<PlayerSelfEndSessionResponse> endSession({
    required String sessionId,
    required String idempotencyKey,
  }) async {
    final body = await sendJson(
      'POST',
      '/api/me/sessions/${Uri.encodeComponent(sessionId)}/end',
      PlayerSelfEndSessionRequest(idempotencyKey: idempotencyKey).toJson(),
    );
    return PlayerSelfEndSessionResponse.fromJson(body);
  }

  /// Кешбэк игрока: накопленное и правила начисления. 403 — клуб не подключил лояльность.
  Future<PlayerLoyaltyDto> getLoyalty() async =>
      _parse(await getJson('/api/me/loyalty'), PlayerLoyaltyDto.fromJson);

  /// Новости и акции клуба. Сервер уже отфильтровал снятые с публикации и просроченные.
  Future<List<PlayerNewsItemDto>> getNews() async {
    final list = await getJsonList('/api/me/news');
    return list.map((item) => _parse(item, PlayerNewsItemDto.fromJson)).toList();
  }

  /// Меню бара для места, за которым игрок сидит. Вне сессии сервер отдаёт пустой список:
  /// заказывать некуда, и это не ошибка.
  Future<List<ShopCatalogItemDto>> getShopCatalog() async {
    final list = await getJsonList('/api/me/shop/catalog');
    return list.map((item) => _parse(item, ShopCatalogItemDto.fromJson)).toList();
  }

  /// Оформляет заказ к месту. Как и продление, платное действие с ключом идемпотентности.
  ///
  /// 409 несёт причину в теле: `insufficient_funds` — не хватает денег, `out_of_stock` —
  /// товар кончился, `placement_context_invalid` — сессии уже нет.
  Future<ShopOrderDto> placeShopOrder({
    required Map<String, int> quantitiesByProductId,
    required String idempotencyKey,
  }) async {
    final request = PlaceShopOrderRequest(
      lines: [
        for (final entry in quantitiesByProductId.entries)
          ShopOrderLineInput(productId: entry.key, quantity: entry.value),
      ],
      idempotencyKey: idempotencyKey,
    );
    final body = await sendJson('POST', '/api/me/shop/orders', request.toJson());
    return _parse(body, ShopOrderDto.fromJson);
  }

  Future<List<ShopOrderDto>> getShopOrders() async {
    final list = await getJsonList('/api/me/shop/orders');
    return list.map((item) => _parse(item, ShopOrderDto.fromJson)).toList();
  }

  Future<ShopOrderDto> cancelShopOrder(String orderId) async => _parse(
    await sendJson('POST', '/api/me/shop/orders/${Uri.encodeComponent(orderId)}/cancel'),
    ShopOrderDto.fromJson,
  );

  /// Уведомления игрока: те же события, что уходят пушем, включая недоехавшие.
  Future<PlayerNotificationsDto> getNotifications() async =>
      _parse(await getJson('/api/me/notifications'), PlayerNotificationsDto.fromJson);

  /// Открыл список — прочитал всё, что в нём было.
  Future<void> markNotificationsRead() async {
    final response = await _sendAuthed('POST', '/api/me/notifications/read');
    if (response.statusCode != 204) {
      throw _failure(response);
    }
  }

  /// Выход: сервер гасит предъявленную пару токенов. Телефон бывает общим, и «вышел» должно
  /// значить «этой парой больше не войти», а не «стёр у себя». Отказ не поднимается наверх —
  /// локальный выход состоится в любом случае, иначе человек остался бы заперт в чужом аккаунте
  /// из-за пропавшей сети.
  Future<void> signOut() async {
    final current = _session;
    if (current == null) return;

    try {
      await _send(
        'POST',
        '/api/public/player/sign-out',
        body: PlayerSignOutRequest(refreshToken: current.refreshToken).toJson(),
      );
    } on PlayerApiException {
      // Сеть легла — токены доживут свой срок, но с экрана человек уйдёт.
    }
  }

  /// Удалить собственную учётную запись. Отказ приходит кодом причины: остались деньги, остался
  /// долг или человек прямо сейчас за ПК.
  Future<void> deleteAccount() async {
    final response = await _sendAuthed('DELETE', '/api/me');
    if (response.statusCode != 204) {
      throw _failure(response);
    }
  }

  /// Погасить долг деньгами с собственного кошелька. Сумма явная, а не «весь долг»: человек
  /// вправе закрыть часть, и «весь» на момент нажатия и на момент записи — разные числа.
  Future<WalletSummaryDto> payDebtFromWallet({
    required int amountMinorUnits,
    required String currencyCode,
    required String idempotencyKey,
  }) async {
    final request = PlayerDebtPaymentRequest(
      amount: MoneyDto(currencyCode: currencyCode, minorUnits: amountMinorUnits),
      idempotencyKey: idempotencyKey,
    );
    final body = await sendJson('POST', '/api/me/wallet/debt-payment', request.toJson());
    return _parse(body, WalletSummaryDto.fromJson);
  }

  /// Отказаться от собственной незавершённой заявки. В ответ приходит она же — уже отменённой.
  Future<PlayerTopUpIntentDto> cancelTopUpIntent(String intentId) async => _parse(
    await sendJson('DELETE', '/api/me/wallet/top-up-intents/${Uri.encodeComponent(intentId)}'),
    PlayerTopUpIntentDto.fromJson,
  );

  Future<List<PlayerTopUpIntentDto>> getTopUpIntents() async {
    final list = await getJsonList('/api/me/wallet/top-up-intents');
    return list.map((item) => _parse(item, PlayerTopUpIntentDto.fromJson)).toList();
  }

  /// [branchId] — зал, в котором открыть счёт, если его ещё нет. Пополнение — второе действие
  /// (после брони), которым человек впервые становится игроком клуба.
  Future<PlayerTopUpIntentDto> createTopUpIntent({
    required int amountMinorUnits,
    required String currencyCode,
    required String idempotencyKey,
    String? branchId,
    String method = TopUpMethodNames.counter,
  }) async {
    final request = PlayerTopUpIntentRequest(
      amountMinorUnits: amountMinorUnits,
      // Повтор после обрыва обязан нести тот же ключ: иначе у кассира окажется вторая
      // ожидающая оплата, а в банке — второй заказ.
      idempotencyKey: idempotencyKey,
      currencyCode: currencyCode,
      branchId: branchId,
      method: method,
    );
    final body = await sendJson('POST', '/api/me/wallet/top-up-intent', _wire(request.toJson()));
    return _parse(body, PlayerTopUpIntentDto.fromJson);
  }

  /// Чем клуб принимает деньги. Спрашивается до того, как игрок выбрал способ: кнопка,
  /// которая откажет, хуже отсутствующей кнопки.
  Future<PlayerTopUpMethodsDto> topUpMethods() async {
    return _parse(
      await sendJson('GET', '/api/me/wallet/top-up-methods'),
      PlayerTopUpMethodsDto.fromJson,
    );
  }

  /// Что банк думает о заявке: одно из [BankPaymentStatusNames]. Ответ «оплачено» приходит
  /// только после того, как деньги зачислены в кошелёк.
  Future<String> eskhataPaymentStatus(String paymentIntentId) async {
    final body = await sendJson(
      'POST',
      '/api/me/wallet/top-up-intents/$paymentIntentId/eskhata-status',
    );
    return body['payment'] as String? ?? BankPaymentStatusNames.pending;
  }

  /// Сообщить серверу, куда слать пуши. Ответ пустой — проверяем только, что он не отказ:
  /// регистрация устройства не должна ронять экран, на котором игрок просто вошёл.
  /// Язык здесь не называется: пуш уходит на языке аккаунта, который человек выбирает в
  /// профиле. Язык телефона на это не влияет — иначе один и тот же человек читал бы письмо
  /// на одном языке, а уведомление о том же событии на другом.
  Future<void> registerDevice({required String pushToken, required String platform}) async {
    final request = RegisterPlayerDeviceRequest(pushToken: pushToken, platform: platform);
    _ensureSuccess(await _sendAuthed('POST', '/api/me/devices', body: _wire(request.toJson())));
  }

  /// Снять устройство — при выходе из аккаунта и при отключении уведомлений.
  Future<void> unregisterDevice(String pushToken) async {
    // Под сессией с продлением токена: на выходе токен доступа обычно уже протух, и снятие без
    // продления получало 401, которое глотали, — сервер продолжал слать пуши на этот телефон.
    // Отказ после продления (401 в том числе) поднимается: вызывающий не должен считать
    // устройство снятым.
    _ensureSuccess(
      await _sendAuthed('DELETE', '/api/me/devices/${Uri.encodeComponent(pushToken)}'),
    );
  }

  Future<List<Map<String, dynamic>>> getJsonList(String path) async {
    return _decodeList(await _sendAuthed('GET', path));
  }

  /// Список в ответ на запрос, который не GET, — например отмена компании возвращает все её
  /// брони разом. Продление токена и повтор те же, что у чтения.
  Future<List<Map<String, dynamic>>> getJsonListVia(String method, String path) async {
    return _decodeList(await _sendAuthed(method, path));
  }

  /// Запрос с телом под сессией. Как и чтение, продлевает токен один раз и повторяет —
  /// с тем же телом.
  Future<Map<String, dynamic>> sendJson(String method, String path, [Object? body]) async {
    return _decode(await _sendAuthed(method, path, body: body));
  }

  /// Вход на ПК по QR с монитора (спека оболочки, §5.4): заявка «впустить меня на эту машину».
  /// Клуб — тот, что назвал сам QR: ПК может быть в другом клубе сети, чем открыт в приложении.
  ///
  /// Отказы — коды `seating_code_invalid`, `seating_code_attempts_exceeded` (429, с
  /// `retryAfterUtc`), `session_not_yours`, `platform_account_required`, `device_not_assigned`.
  Future<PlayerSignInClaimDto> claimPcSignIn({
    required String seatingCode,
    required String idempotencyKey,
    String? organizationId,
  }) async {
    const path = '/api/me/devices/sign-in-claims';
    final request = CreatePlayerSignInClaimRequest(
      seatingCode: seatingCode,
      idempotencyKey: idempotencyKey,
    );
    final response = await _sendAuthed(
      'POST',
      path,
      body: _wire(request.toJson()),
      club: organizationId,
    );
    return _parse(_decode(response), PlayerSignInClaimDto.fromJson);
  }

  /// Что стало с заявкой: ПК её забрал — человек вошёл.
  Future<PlayerSignInClaimDto> pcSignInClaim(String claimId, {String? organizationId}) async {
    final path = '/api/me/devices/sign-in-claims/$claimId';
    final response = await _sendAuthed('GET', path, club: organizationId);
    return _parse(_decode(response), PlayerSignInClaimDto.fromJson);
  }

  Future<Map<String, dynamic>> _post(String path, Object body) async {
    final response = await _send('POST', path, body: body);
    return _decode(response);
  }

  /// Заголовок, которым запрос называет клуб. Он же и вся многоклубность: один аккаунт, а
  /// кошелёк, брони и история — того заведения, которое игрок открыл.
  static const String _organizationHeader = 'X-AFK4-Organization';

  /// Запрос под сессией: на 401 токен продлевается один раз и тот же запрос уходит повторно.
  Future<http.Response> _sendAuthed(
    String method,
    String path, {
    Object? body,
    String? club,
  }) async {
    final response = await _send(method, path, body: body, club: club);
    if (response.statusCode != 401 || !await _refreshOnce()) return response;
    return _send(method, path, body: body, club: club);
  }

  /// Ответ, у которого нужен только успех: тело не читается, отказ поднимается как ошибка.
  static void _ensureSuccess(http.Response response) {
    if (response.statusCode >= 400) throw _failure(response);
  }

  /// Тело запроса из сгенерированного класса. Поля без значения не уходят: сервер читает
  /// отсутствующее поле как «не менять», а явный `null` — как «стереть».
  static Map<String, dynamic> _wire(Map<String, dynamic> json) => {
    for (final entry in json.entries)
      if (entry.value != null) entry.key: entry.value,
  };

  Future<http.Response> _send(String method, String path, {Object? body, String? club}) async {
    final uri = Uri.parse('$baseUrl$path');
    final headers = <String, String>{};
    final token = _session?.accessToken;
    if (token != null) headers['Authorization'] = 'Bearer $token';
    club ??= organizationId;
    if (club != null && path.startsWith('/api/me')) {
      headers[_organizationHeader] = club;
    }
    if (body != null) headers['Content-Type'] = 'application/json';

    final request = http.Request(method, uri)..headers.addAll(headers);
    if (body != null) request.body = jsonEncode(body);

    try {
      // Предел накрывает и отправку, и чтение тела: `await` внутри выражения ждал бы ответ
      // сервера ещё до того, как предел вообще начнёт действовать.
      return await _http.send(request).then(http.Response.fromStream).timeout(timeout);
    } catch (_) {
      throw const PlayerApiException(null, 'network');
    }
  }

  /// Продление, общее на всех. Refresh-токен ОДНОРАЗОВЫЙ: сервер помечает его отозванным и
  /// выдаёт новый. Главный экран открывается несколькими запросами сразу, и через час после
  /// входа все они получают 401 одновременно — если каждый пойдёт продлеваться сам, первый
  /// выиграет, а остальные предъявят уже отозванный токен, получат отказ и снесут только что
  /// выданную сессию. Поэтому продление одно на всех: опоздавшие ждут того же результата.
  Future<bool> _refreshOnce() {
    return _refreshing ??= _refresh().whenComplete(() => _refreshing = null);
  }

  Future<bool>? _refreshing;

  /// Одна попытка продления на запрос. Больше одной — верный способ зациклиться на сервере,
  /// который упорно отвечает 401.
  Future<bool> _refresh() async {
    final current = _session;
    if (current == null) return false;

    final response = await _send(
      'POST',
      '/api/public/player/refresh',
      body: PlayerRefreshRequest(refreshToken: current.refreshToken).toJson(),
    );

    if (response.statusCode == 401 || response.statusCode == 403) {
      // Токена больше нет: он отозван, истёк или учётную запись закрыли. Оставить его значит
      // показывать игроку ошибки до конца времён вместо экрана входа.
      updateSession(null);
      return false;
    }

    if (response.statusCode != 200) {
      // Сервер споткнулся, прокси отдал заглушку, рейт-лимитер попросил подождать — токен от
      // этого годным быть не перестал. Выбрасывать человека из аккаунта из-за чужого сбоя
      // нельзя: он потеряет сессию, а вернуть её сможет только новым кодом из SMS.
      return false;
    }

    updateSession(
      PlayerSession.fromJson(jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>),
    );
    return true;
  }

  Map<String, dynamic> _decode(http.Response response) {
    final body = _body(response);
    if (body is! Map<String, dynamic>) throw const PlayerApiException(null, 'malformed-body');
    return body;
  }

  List<Map<String, dynamic>> _decodeList(http.Response response) {
    final body = _body(response);
    if (body is! List) throw const PlayerApiException(null, 'malformed-body');
    return body.cast<Map<String, dynamic>>();
  }

  /// Ответ не той формы — такая же неудача запроса, как сетевой сбой: рассинхрон версий или
  /// прокси-заглушка не должны прилетать в экран необработанной ошибкой типа.
  Object? _body(http.Response response) {
    if (response.statusCode != 200) {
      throw _failure(response);
    }
    try {
      return jsonDecode(utf8.decode(response.bodyBytes));
    } catch (_) {
      throw const PlayerApiException(null, 'malformed-body');
    }
  }

  /// Отказ сервера целиком: код, причина и то, что сервер сказал сверх неё. Подробности
  /// разбираются здесь один раз — иначе каждый экран, которому нужно «осталось две попытки»,
  /// разбирал бы тело сам.
  static PlayerApiException _failure(http.Response response) {
    try {
      final parsed = jsonDecode(utf8.decode(response.bodyBytes));
      if (parsed is Map<String, dynamic> && parsed['error'] is String) {
        return PlayerApiException(response.statusCode, parsed['error'] as String, details: parsed);
      }
    } catch (_) {
      // Тело не JSON — пусть будет код состояния.
    }
    return PlayerApiException(response.statusCode, 'HTTP ${response.statusCode}');
  }
}
