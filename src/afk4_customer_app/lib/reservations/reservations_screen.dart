import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../organization/branch_choice.dart';
import '../money/money.dart';
import '../l10n/app_localizations.dart';
import '../shell/app_scaffold.dart';
import '../shell/load_failure.dart';
import 'club_time.dart';
import 'date_time_field.dart';
import '../organization/opening_hours.dart';
import 'new_reservation_sheet.dart';
import '../shell/app_sheet.dart';
import '../shell/actions.dart';
import '../shell/empty_state.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';
import '../shell/status_badge.dart';
import '../shell/api_error_text.dart';

/// Высота плавающей кнопки с запасом: столько списку добавляется снизу.
const _floatingButtonClearance = 72.0;

/// Что не так со временем — до отправки. Сервер проверяет то же самое, но отвечает общей
/// ошибкой, а игроку нужно знать, какое из двух полей чинить. null — всё в порядке.
String? reservationTimeProblem(L l, DateTime? start, DateTime? end, {required DateTime now}) {
  if (start == null || end == null) return l.customerReservationsTimeError;
  if (!start.isAfter(now)) return l.customerReservationsStartInPast;
  if (!end.isAfter(start)) return l.customerReservationsEndBeforeStart;
  return null;
}

/// Брони игрока: что уже забронировано и как забронировать ещё.
class ReservationsScreen extends StatefulWidget {
  const ReservationsScreen({
    super.key,
    required this.api,
    required this.phoneVerified,
    this.accountOpen = true,
    this.branch = const BranchChoice(),
    this.onAccountOpened,
    this.active = true,
    this.bookingEnabled = true,
    this.clubSuspended = false,
    this.place,
    this.placeLogoUrl,
    this.clock = DateTime.now,
  });

  /// Принимает ли клуб брони из приложения. Нет — раздел остаётся (в нём уже сделанные брони),
  /// но без кнопки «Забронировать» и со строкой о том, где бронируют.
  final bool bookingEnabled;

  /// Приостановленный клуб: свои брони видны и отменяются, новых не делают.
  final bool clubSuspended;

  /// Клуб, в котором игрок сейчас, — над заголовком раздела.
  final String? place;
  final String? placeLogoUrl;

  final PlayerApiClient api;
  final bool phoneVerified;

  /// Есть ли у игрока счёт в этом клубе. Пока нет, броней тоже нет — спрашивать не о чем,
  /// но забронировать можно: этой самой бронью счёт и открывается.
  final bool accountOpen;

  /// Зал, в который придёт игрок. Нужен первой брони в сети из нескольких залов: ею
  /// открывается счёт, и сервер не гадает, в каком зале его завести.
  final BranchChoice branch;

  /// Бронь состоялась в клубе, где счёта не было, — оболочке пора перечитать клубы.
  final Future<void> Function()? onAccountOpened;

  /// Раздел открыт прямо сейчас. Разделы живут в одной стопке и не пересоздаются, а этот —
  /// про ожидание чужого ответа: вернувшись в него, игрок должен увидеть решение клуба, а не
  /// список, прочитанный полчаса назад.
  final bool active;

  final DateTime Function() clock;

  @override
  State<ReservationsScreen> createState() => _ReservationsScreenState();
}

enum _Load { loading, failed, ready }

class _ReservationsScreenState extends State<ReservationsScreen> {
  _Load _state = _Load.loading;
  Object? _failure;
  List<PlayerReservationDto> _reservations = const [];

  /// Пояс и часы работы по залам: времена броней пишутся и переносятся по часам того зала, где
  /// бронь. Зала нет в ответе (старый сервер) — берётся домашний, ключ ''. Нет записи — не
  /// спросились, тогда по часам телефона.
  final Map<String, PlayerBookingRulesDto> _rules = {};

  PlayerBookingRulesDto? _rulesFor(PlayerReservationDto r) => _rules[r.branchId ?? ''];

  /// Как часто перерисовывается обратный отсчёт у заявки, ждущей ответа. Минута — шаг, в
  /// котором он и показан; чаще незачем, реже — цифра застынет на глазах.
  static const Duration _countdownTick = Duration(seconds: 20);

  Timer? _countdown;

  /// Бронь, с которой прямо сейчас идёт работа: пока ответа нет, её кнопки не нажимаются.
  /// Отмена и перенос ключа идемпотентности не несут, и второе нажатие уходит на сервер
  /// отдельной командой — для компании это второй возврат денег в очереди.
  String? _busyId;

  @override
  void initState() {
    super.initState();
    // В клубе, который игрока ещё не знает, броней заведомо нет — и спрашивать о них нечего.
    // Вечный спиннер на их месте выглядел бы как навсегда зависшая загрузка.
    if (widget.accountOpen) {
      _refresh();
    } else {
      _state = _Load.ready;
    }
  }

  @override
  void didUpdateWidget(ReservationsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.accountOpen && !oldWidget.accountOpen) _refresh();
    // Раздел про ожидание чужого ответа: вернувшись в него, игрок обязан увидеть решение
    // клуба, а не список, прочитанный полчаса назад. Раньше его перечитывал только жест.
    if (widget.active && !oldWidget.active) _refresh();
  }

  @override
  void dispose() {
    _countdown?.cancel();
    super.dispose();
  }

  /// Отсчёт тикает, только пока есть чему тикать: у экрана без заявок в ожидании таймера нет.
  void _syncCountdown() {
    final waiting = _reservations.any(
      (r) => r.state == ReservationStateNames.pending && r.respondByUtc != null,
    );
    if (waiting && _countdown == null) {
      _countdown = Timer.periodic(_countdownTick, (_) {
        if (mounted) setState(() {});
      });
    } else if (!waiting) {
      _countdown?.cancel();
      _countdown = null;
    }
  }

  Future<void> _loadRules(String key) async {
    try {
      final branchId = key.isNotEmpty ? key : (await widget.api.getProfile()).homeBranchId;
      if (branchId == null) return;
      final rules = await widget.api.getBookingRules(branchId);
      if (mounted) setState(() => _rules[key] = rules);
    } catch (_) {
      // Без правил список и перенос работают по часам телефона.
    }
  }

  Future<void> _refresh() async {
    setState(() => _state = _state == _Load.ready ? _Load.ready : _Load.loading);
    try {
      final reservations = await widget.api.getReservations();
      if (!mounted) return;
      setState(() {
        _reservations = reservations;
        _state = _Load.ready;
      });
      _syncCountdown();
      for (final key in {for (final r in reservations) r.branchId ?? ''}) {
        if (!_rules.containsKey(key)) unawaited(_loadRules(key));
      }
    } on PlayerApiException catch (error) {
      // Счёта в клубе ещё нет — значит и броней нет. Это пустой раздел, а не сбой.
      if (error.isNoAccountInClub) {
        if (mounted) {
          setState(() {
            _reservations = const [];
            _state = _Load.ready;
          });
        }
        return;
      }
      if (!mounted) return;
      // Пустой список вместо ошибки — враньё: «броней нет» и «мы их не увидели» это разные
      // вещи, и на первом игрок спокойно уйдёт мимо своей брони.
      setState(() {
        _failure = error;
        _state = _Load.failed;
      });
    }
  }

  /// Форма живёт в листе снизу: раздел открывают, чтобы посмотреть свои брони, а не
  /// бронировать заново — развёрнутая форма занимала первый экран у всех.
  Future<void> _openForm() async {
    final l = L.of(context);
    final created = await showAppSheet<bool>(
      context,
      (_) => NewReservationSheet(
        api: widget.api,
        clock: widget.clock,
        accountOpen: widget.accountOpen,
        branch: widget.branch,
      ),
    );
    if (created != true || !mounted) return;

    showToast(context, l.customerReservationsCreated);
    // Первая бронь в незнакомом клубе открывает счёт — оболочка узнаёт об этом только так.
    await widget.onAccountOpened?.call();
    if (!mounted) return;
    await _refresh();
  }

  Future<void> _cancel(ReservationEntry entry) async {
    final l = L.of(context);
    final locale = context.languageCode;
    final reservation = entry.first;
    final confirmed = await confirmAction(
      context,
      title: l.customerReservationsCancelConfirm,
      // Какую именно бронь отменяем: при двух бронях безымянный вопрос ничего не значит.
      body:
          '${entry.isCompany ? l.customerReservationsCompanySeats(entry.seatCount) : reservation.seatName ?? l.customerReservationsNoSeat}\n'
          '${_clubRange(l, reservation, locale, widget.clock(), _rulesFor(reservation)?.utcOffsetMinutes)}',
      cancelLabel: l.customerReservationsCancelKeep,
      confirmLabel: l.customerReservationsCancelAction,
      irreversible: true,
    );
    if (!confirmed || !mounted || _busyId != null) return;
    setState(() => _busyId = reservation.reservationId);

    try {
      // Компания отменяется одним запросом: четыре отдельных отмены — это четыре шанса
      // оборваться на полпути и оставить часть денег замороженной.
      if (entry.isCompany && entry.groupId != null) {
        await widget.api.cancelReservationGroup(entry.groupId!);
      } else {
        await widget.api.cancelReservation(reservation.reservationId);
      }
      if (!mounted) return;
      showToast(context, l.customerReservationsCancelled);
      await _refresh();
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      // Бронь, которую уже отменили или чьё время началось, отменить нельзя — повторять нечего.
      showToast(
        context,
        error.describe(
          l,
          statuses: {
            404: l.customerReservationsCancelErrGone,
            400: l.customerReservationsCancelErrGone,
          },
          fallback: l.customerReservationsCancelError,
        ),
      );
      await _refresh();
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  /// Перенос брони: другое время, то же место и та же длительность.
  ///
  /// Компанию отсюда не переносим: у неё несколько мест, и перенос половины разделил бы её на
  /// две — это другое решение, а не та же кнопка.
  Future<void> _move(ReservationEntry entry) async {
    final l = L.of(context);
    final reservation = entry.first;
    final rules = _rulesFor(reservation);
    final offset = rules?.utcOffsetMinutes;
    final chosen = await showAppSheet<DateTime>(
      context,
      (_) => _MoveSheet(
        initial: clubWall(reservation.startsAtUtc, offset),
        minutes: reservation.endsAtUtc.difference(reservation.startsAtUtc).inMinutes,
        now: clubWall(widget.clock(), offset),
        workingHours: rules?.workingHours ?? const [],
      ),
    );
    if (chosen == null || !mounted || _busyId != null) return;
    setState(() => _busyId = reservation.reservationId);

    try {
      // Версия не передаётся: приложение её не знает, а сервер без неё просто берёт бронь как
      // есть. Гонка здесь — это перенос и отмена в двух местах одновременно; отменённую бронь
      // перенос не тронет, потому что переносить можно только живую.
      await widget.api.moveReservation(
        reservation.reservationId,
        startsAtUtc: fromClubWall(chosen, offset),
      );
      if (!mounted) return;
      showToast(context, l.customerReservationsMoved);
      await _refresh();
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      // Занятый слот — не поломка, а «выберите другое время»: это разные надписи. Остальные
      // причины сервер тоже называет, и каждая требует своего: пополнить, взять другое время,
      // перестать переносить то, что уже нельзя.
      showToast(
        context,
        error.describe(
          l,
          codes: {
            BillingErrorCodeNames.insufficientFunds: l.customerReservationsNoFunds,
            TariffErrorCodeNames.outsideItsHours: l.customerTariffOutsideHours,
          },
          statuses: {
            409: l.customerReservationsMoveTaken,
            404: l.customerReservationsMoveErrGone,
            400: l.customerReservationsMoveErrGone,
          },
          fallback: l.customerReservationsMoveError,
        ),
      );
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return AppScaffold(
      title: l.customerReservationsTitle,
      place: widget.place,
      placeLogoUrl: widget.placeLogoUrl,
      // Бронировать можно только с подтверждённым телефоном; без него кнопка не появляется,
      // а объяснение стоит на месте списка.
      floatingActionButton: widget.phoneVerified && widget.bookingEnabled && !widget.clubSuspended
          ? FloatingActionButton.extended(
              onPressed: _openForm,
              icon: const Icon(Icons.add),
              label: Text(l.customerReservationsCreate),
            )
          : null,
      // Потянуть вниз обновляет список — тот же жест, что на главной и в кошельке.
      onRefresh: _refresh,
      slivers: [
        SliverPadding(
          padding: sectionPadding,
          sliver: SliverList.list(
            children: [
              // Про приостановку уже сказано плашкой сверху: «бронируйте на стойке» тут соврало бы.
              if (!widget.bookingEnabled && !widget.clubSuspended) ...[
                Text(
                  l.customerReservationsRuleOff,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: Space.s4),
              ],
              switch (_state) {
                _Load.loading => ListSkeleton(
                  rows: 2,
                  rowHeight: 120,
                  label: l.a11yLoadingReservations,
                ),
                _Load.failed => LoadFailure.fromError(
                  _failure,
                  message: l.customerReservationsLoadError,
                  onRetry: _refresh,
                ),
                // Пустой раздел объясняет, зачем он нужен, а не сообщает о пустоте: серая
                // строка «броней пока нет» не отвечает на вопрос, что здесь делать.
                _Load.ready when _reservations.isEmpty => EmptyState(
                  icon: Icons.event_available_outlined,
                  title: l.customerReservationsNone,
                  hint: l.customerReservationsNoneHint,
                ),
                // Карточки живут отдельным списком ниже: строить их разом значит собрать
                // за один кадр всё, что игрок забронировал за годы.
                _Load.ready => const SizedBox.shrink(),
              },
            ],
          ),
        ),
        if (_state == _Load.ready)
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: Space.s4),
            sliver: Builder(
              builder: (context) {
                final entries = groupReservations(_reservations);
                return SliverList.builder(
                  itemCount: entries.length,
                  itemBuilder: (context, index) {
                    final entry = entries[index];
                    return Padding(
                      padding: const EdgeInsets.only(bottom: Space.s3),
                      child: _ReservationCard(
                        entry: entry,
                        now: widget.clock(),
                        utcOffsetMinutes: _rulesFor(entry.first)?.utcOffsetMinutes,
                        busy: _busyId == entry.first.reservationId,
                        onCancel: () => _cancel(entry),
                        onMove: entry.isCompany || widget.clubSuspended ? null : () => _move(entry),
                      ),
                    );
                  },
                );
              },
            ),
          ),
        // Плавающая кнопка «Забронировать» перекрывает последнюю карточку списка —
        // место под ней освобождается заранее.
        const SliverToBoxAdapter(child: SizedBox(height: _floatingButtonClearance)),
      ],
    );
  }
}

/// Промежуток брони по часам клуба.
String _clubRange(L l, PlayerReservationDto r, String locale, DateTime now, int? offset) =>
    formatTimeRange(
      l,
      clubWall(r.startsAtUtc, offset),
      clubWall(r.endsAtUtc, offset),
      locale,
      now: clubWall(now, offset),
    );

/// Строка списка: обычная бронь или целая компания.
///
/// Компания приходит с сервера несколькими бронями с общим идентификатором группы. Показывать их
/// отдельными строками значит показать четыре одинаковых карточки, между которыми не видно
/// разницы, — игрок не поймёт, четыре у него брони или одна на четверых.
class ReservationEntry {
  ReservationEntry(this.reservations);

  final List<PlayerReservationDto> reservations;

  bool get isCompany => reservations.length > 1;

  PlayerReservationDto get first => reservations.first;

  String? get groupId => first.reservationGroupId;

  /// Места, которые ещё в силе. Отменённые из счёта уходят: «4 места» рядом с двумя
  /// отменёнными — это неправда о брони.
  List<PlayerReservationDto> get live => reservations
      .where(
        (r) =>
            r.state != ReservationStateNames.cancelled &&
            r.state != ReservationStateNames.noShow &&
            r.state != ReservationStateNames.rejected,
      )
      .toList();

  int get seatCount => live.isNotEmpty ? live.length : reservations.length;

  /// Состояние компании — состояние её живых мест. Когда живых не осталось, компания кончилась
  /// тем же, чем кончились её места: подставлять сюда «отменена» значит называть отменой и
  /// неявку, за которую человек мог заплатить.
  String get state => live.isNotEmpty ? live.first.state : first.state;

  /// Отыграно: по всем живым местам сервер сказал, что сессия кончилась.
  bool get isPlayed => live.isNotEmpty && live.every((r) => r.played == true);

  bool get isCancellable => live.any((r) => r.isCancellable);

  /// Сумма по всем живым местам. null — бронь без тарифа, её считают на стойке.
  int? get totalMinorUnits {
    final priced = live.where((r) => r.estimatedCostMinorUnits != null).toList();
    if (priced.isEmpty) return null;
    return priced.fold<int>(0, (sum, r) => sum + r.estimatedCostMinorUnits!);
  }

  String? get currencyCode => live.isNotEmpty ? live.first.currencyCode : first.currencyCode;

  /// Деньги за эту бронь заморожены прямо сейчас: она жива и ещё не началась. У отменённой,
  /// отклонённой и уже отыгранной держать нечего — там сумма просто цена вечера.
  bool get holdsMoney =>
      live.isNotEmpty &&
      live.every(
        (r) =>
            r.state == ReservationStateNames.pending || r.state == ReservationStateNames.confirmed,
      );
}

/// Собирает брони в строки списка: компании — под своим идентификатором группы, одиночные —
/// сами по себе. Порядок сервера сохраняется: он уже отсортирован по времени.
List<ReservationEntry> groupReservations(List<PlayerReservationDto> reservations) {
  final entries = <ReservationEntry>[];
  final byGroup = <String, ReservationEntry>{};

  for (final reservation in reservations) {
    final groupId = reservation.reservationGroupId;
    if (groupId == null) {
      entries.add(ReservationEntry([reservation]));
      continue;
    }

    final existing = byGroup[groupId];
    if (existing == null) {
      final entry = ReservationEntry([reservation]);
      byGroup[groupId] = entry;
      entries.add(entry);
    } else {
      existing.reservations.add(reservation);
    }
  }

  return entries;
}

class _ReservationCard extends StatelessWidget {
  const _ReservationCard({
    required this.entry,
    required this.now,
    required this.onCancel,
    required this.onMove,
    this.busy = false,
    this.utcOffsetMinutes,
  });

  final int? utcOffsetMinutes;

  final ReservationEntry entry;
  final DateTime now;
  final VoidCallback onCancel;

  /// Запрос по этой брони уже в пути: кнопки выключены, пока не придёт ответ.
  final bool busy;

  /// null — переносить нечего или некуда: компанию отсюда не переносят.
  final VoidCallback? onMove;

  PlayerReservationDto get reservation => entry.first;

  /// Состояние словами. Незнакомое приходит с сервера как есть — лучше сырой код, чем
  /// уверенное враньё про «подтверждена».
  String _stateLabel(L l) => entry.isPlayed
      ? l.customerReservationsStatePlayed
      : switch (entry.state) {
          ReservationStateNames.pending => l.customerReservationsStatePending,
          ReservationStateNames.confirmed => l.customerReservationsStateConfirmed,
          ReservationStateNames.seated => l.customerReservationsStateSeated,
          ReservationStateNames.cancelled => l.customerReservationsStateCancelled,
          ReservationStateNames.noShow => l.customerReservationsStateNoShow,
          ReservationStateNames.rejected => l.customerReservationsStateRejected,
          _ => reservation.state,
        };

  StatusTone get _stateTone => entry.isPlayed
      ? StatusTone.neutral
      : switch (entry.state) {
          ReservationStateNames.pending => StatusTone.waiting,
          ReservationStateNames.confirmed || ReservationStateNames.seated => StatusTone.positive,
          ReservationStateNames.rejected || ReservationStateNames.noShow => StatusTone.negative,
          _ => StatusTone.neutral,
        };

  /// Почему клуб отказал — словами, а не кодом состояния. Причина приходит кодом из общего
  /// справочника: текст на языке стойки игроку не помог бы, а перевод у кода свой на каждый язык.
  /// Пояснение администратора, если он его написал, идёт следом — оно и есть вся конкретика.
  List<Widget> _rejection(L l, ThemeData theme) {
    if (entry.state != ReservationStateNames.rejected) return const [];
    final reason = switch (reservation.rejectReasonCode) {
      RejectReasonCodes.noSeats => l.bookingRejectNoSeats,
      RejectReasonCodes.maintenance => l.bookingRejectMaintenance,
      RejectReasonCodes.event => l.bookingRejectEvent,
      RejectReasonCodes.other => null,
      _ => null,
    };
    final note = reservation.rejectReasonNote?.trim();
    final hasNote = note != null && note.isNotEmpty;
    final lines = [
      ?reason,
      if (hasNote) note,
      // Ни кода, ни пояснения: «деньги вернулись» без единого слова о том, почему, выглядит
      // капризом клуба. Сказать, что причины нет, честнее, чем промолчать.
      if (reason == null && !hasNote) l.customerReservationsRejectNoReason,
      // Заморозка при отказе возвращается всегда: человеку это важнее самой причины.
      l.customerReservationsRejectMoneyBack,
    ];
    return [
      for (final line in lines)
        Text(
          line,
          style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
    ];
  }

  /// Сколько клуб ещё может думать над заявкой. Срок стоит только у заявок в ожидании: у
  /// подтверждённой отвечать больше не на что.
  ///
  /// Молчание до срока — не отказ и не потеря денег: заявка снимется сама, а замороженное
  /// вернётся целиком. Игрок должен видеть и то, и другое, иначе будет звонить на стойку.
  List<Widget> _respondBy(L l, ThemeData theme, String locale) {
    final respondBy = reservation.respondByUtc;
    if (entry.state != ReservationStateNames.pending || respondBy == null) return const [];

    final left = respondBy.difference(now);
    if (left.isNegative) {
      return [
        const SizedBox(height: Space.s1),
        Text(
          l.customerReservationsRespondOver,
          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error),
        ),
      ];
    }

    final minutes = left.inMinutes;
    final remaining = minutes < 1
        ? l.customerReservationsRespondSoon
        : l.customerReservationsRespondLeft(formatDurationMinutes(l, minutes));
    final at = formatTimeOfDay(clubWall(respondBy, utcOffsetMinutes), locale);

    return [
      const SizedBox(height: Space.s1),
      Text(
        '${l.customerReservationsRespondBy(at)} · $remaining',
        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.primary),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.s4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Место и состояние — в строку, пока помещаются; на крупном шрифте бейдж уходит
            // под название, а не выдавливает его за край.
            Wrap(
              spacing: Space.s2,
              runSpacing: Space.s1,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  entry.isCompany
                      ? l.customerReservationsCompanySeats(entry.seatCount)
                      : reservation.seatName ?? l.customerReservationsNoSeat,
                  style: theme.textTheme.titleMedium,
                ),
                StatusBadge(label: _stateLabel(l), tone: _stateTone),
              ],
            ),
            const SizedBox(height: Space.s1),
            Text(
              _clubRange(l, reservation, locale, now, utcOffsetMinutes),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            ..._respondBy(l, theme, locale),
            ..._rejection(l, theme),
            // Сколько денег держит эта бронь. Раньше сумма стояла только у компании, и
            // человек с тремя бронями видел в кошельке один общий «придержано», а в списке —
            // три карточки без чисел: какая держит сколько, восстановить было нечем.
            if (entry.totalMinorUnits case final held? when entry.holdsMoney)
              Text(
                l.customerReservationsHeld(
                  formatMoney(held, entry.currencyCode ?? defaultCurrencyCode, locale: locale),
                ),
                style: theme.textTheme.bodyMedium,
              )
            else if (entry.totalMinorUnits case final total?)
              Text(
                formatMoney(total, entry.currencyCode ?? defaultCurrencyCode, locale: locale),
                style: theme.textTheme.bodyMedium,
              ),
            if (entry.isCancellable)
              Wrap(
                children: [
                  if (onMove != null)
                    TextButton(
                      onPressed: busy ? null : onMove,
                      child: Text(l.customerReservationsMove),
                    ),
                  TextButton(
                    onPressed: busy ? null : onCancel,
                    style: TextButton.styleFrom(foregroundColor: theme.colorScheme.error),
                    child: Text(
                      entry.isCompany ? l.customerReservationsCancelCompany : l.commonCancelAction,
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Лист переноса: один выбор времени и одна кнопка. Места и длительности здесь нет намеренно —
/// «перенести» отвечает на вопрос «когда», а не «как теперь». Всё время — по часам клуба.
class _MoveSheet extends StatefulWidget {
  const _MoveSheet({
    required this.initial,
    required this.minutes,
    required this.now,
    required this.workingHours,
  });

  final DateTime initial;

  /// Длительность брони: перенесённая обязана целиком лечь в часы работы.
  final int minutes;
  final DateTime now;
  final List<BranchWorkingHoursDayDto> workingHours;

  @override
  State<_MoveSheet> createState() => _MoveSheetState();
}

class _MoveSheetState extends State<_MoveSheet> {
  late DateTime _value = widget.initial;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    // Прежнее время не проверяется: его клуб уже принял.
    final closed =
        _value != widget.initial &&
        !coversHours(widget.workingHours, _value, _value.add(Duration(minutes: widget.minutes)));

    return AppSheet(
      title: l.customerReservationsMoveTitle,
      content: [
        DateTimeField(
          label: l.customerReservationsMoveWhen,
          value: _value,
          firstAllowed: widget.now,
          suggest: (next) => firstOpenHour(widget.workingHours, next, minutes: widget.minutes),
          onChanged: (value) => setState(() => _value = value),
        ),
        ClubHoursNote(schedule: widget.workingHours, day: _value),
      ],
      actions: ActionStack(
        error: closed ? l.customerErrorClubClosed : null,
        primary: AppAction(
          l.customerReservationsMoveConfirm,
          closed ? null : () => Navigator.of(context).pop(_value),
        ),
      ),
    );
  }
}
