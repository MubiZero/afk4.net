import 'dart:async';

import 'package:flutter/material.dart';

import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../organization/branch_choice.dart';
import '../organization/opening_hours.dart';
import '../api/idempotency.dart';
import 'club_time.dart';
import 'date_time_field.dart';
import 'reservations_screen.dart';
import 'tariff_picker.dart';
import '../shell/actions.dart';
import '../shell/app_sheet.dart';
import '../shell/group_header.dart';
import '../shell/quantity_stepper.dart';
import '../theme/space.dart';
import '../shell/api_error_text.dart';

/// Новая бронь: когда игрок хочет прийти.
///
/// Место выбирает клуб, поэтому лист об этом прямо говорит — иначе игрок не понимает,
/// получит ли он вообще машину, а в киберклубе это половина смысла брони.
/// На сколько бронируют вечер. Те же шаги, что и у посадки за ПК: клуб продаёт часы, и в них
/// же человек думает о своём вечере.
const List<int> bookingDurationsMinutes = [60, 120, 180, 240];

class NewReservationSheet extends StatefulWidget {
  const NewReservationSheet({
    super.key,
    required this.api,
    required this.clock,
    this.accountOpen = true,
    this.branch = const BranchChoice(),
  });

  final PlayerApiClient api;
  final DateTime Function() clock;

  /// Есть ли у игрока счёт в этом клубе. Пока нет, прайс спрашивать не по чему: он идёт по
  /// профилю, а профиль появляется вместе со счётом. Правила приёма теперь спрашиваются и
  /// до него — по названному залу.
  final bool accountOpen;

  /// Зал первой брони. Со счётом в клубе не нужен: зал в нём уже записан.
  final BranchChoice branch;

  @override
  State<NewReservationSheet> createState() => _NewReservationSheetState();
}

class _NewReservationSheetState extends State<NewReservationSheet> {
  /// Начало по часам клуба. Стоит сразу — ближайший час, когда клуб открыт: пустое поле только
  /// готовило отказ. Пока игрок не выбрал своё, предложение уточняется правилами клуба.
  late DateTime _startsAt = _suggestedStart();
  bool _startChosen = false;

  int? get _offset => _rules?.utcOffsetMinutes;
  DateTime get _clubNow => clubWall(widget.clock(), _offset);
  DateTime get _startsAtInstant => fromClubWall(_startsAt, _offset);
  DateTime get _endsAtInstant => _startsAtInstant.add(Duration(minutes: _minutes));

  DateTime _suggestedStart() =>
      firstOpenHour(_rules?.workingHours ?? const [], nextWholeHour(_clubNow), minutes: _minutes);

  /// Сколько играем. Конец брони считается отсюда: «сегодня с 19 до 22» человек держит в голове
  /// как «в 19 на три часа», и второй полный выбор даты со временем — это ещё два системных
  /// диалога ради числа, которое он уже знает.
  int _minutes = bookingDurationsMinutes.first;

  bool _pending = false;

  /// Что не так со временем. Ошибка живёт под полями, а не в снекбаре внизу экрана:
  /// исправлять её нужно здесь же, а снекбар исчезает вместе с объяснением.
  String? _problem;

  /// Сколько мест бронируется. Один — обычная бронь, больше — компания: сервер заведёт их
  /// одной группой и заморозит деньги за всех сразу.
  int _seats = 1;

  /// Ключ попытки: повтор после обрыва обязан прийти с тем же, иначе бронь встанет дважды и
  /// деньги заморозятся дважды. Другое время, число мест или тариф — другая попытка.
  final AttemptKey _attempt = AttemptKey();

  /// Из чего состоит попытка: время, число мест и тариф. Изменил что-то — это уже другая бронь,
  /// и ключ ей нужен свой.
  String get _attemptSubject =>
      '${_startsAtInstant.toUtc().toIso8601String()}:$_minutes:$_seats:$_tariffId';

  List<TariffOptionDto> _tariffs = const [];

  /// Прайс спросили и получили ответ. Без счёта пустой список до ответа — не «клуб не выложил».
  bool _tariffsLoaded = false;

  /// Правила приёма заявок у филиала — то, чем лист объясняет «так решил клуб». null —
  /// не спросились; тогда лист молчит, а не выдумывает за клуб.
  PlayerBookingRulesDto? _rules;
  String? _tariffId;
  ReservationQuoteDto? _quote;
  bool _quoting = false;
  String? _priceProblem;

  /// Номер последнего запроса цены. Игрок успевает перещёлкать тарифы и время быстрее, чем
  /// отвечает сеть, и без этого счётчика на экран мог бы лечь ответ на предыдущий выбор.
  int _quoteRequest = 0;

  /// Зал, в который придёт игрок. Живёт в листе, а не только наверху: ответ должен быть виден
  /// в той же форме, где его дали.
  String? _branchId;

  /// Выбор зала в том виде, в каком его показывают и отправляют. Со счётом в клубе выбора
  /// нет: зал записан в счёте, и названный заново его не переписывает.
  BranchChoice get _choice => widget.accountOpen
      ? const BranchChoice()
      : BranchChoice(halls: widget.branch.halls, chosenId: _branchId, onChosen: _chooseBranch);

  @override
  void initState() {
    super.initState();
    _branchId = widget.branch.branchId;
    // Прайс и правила приёма — по названному залу, ещё до счёта: тарифы, цена и предоплата нужнее
    // всего тому, кто бронирует здесь впервые.
    if (widget.accountOpen) {
      unawaited(_loadHomeBranch());
    } else if (_branchId case final branchId?) {
      unawaited(_loadBranch(branchId));
    }
  }

  /// Игрок назвал зал. Правила и прайс у каждого свои, поэтому спрашиваются заново, а наверх ответ
  /// уходит затем, чтобы пополнение не спросило то же самое второй раз.
  void _chooseBranch(String branchId) {
    setState(() {
      _branchId = branchId;
      _rules = null;
      _tariffs = const [];
      _tariffsLoaded = false;
      _tariffId = null;
      _quote = null;
      _quoteRequest++;
    });
    widget.branch.onChosen?.call(branchId);
    unawaited(_loadBranch(branchId));
  }

  Future<void> _loadHomeBranch() async {
    try {
      final branchId = (await widget.api.getProfile()).homeBranchId;
      if (branchId != null && mounted) await _loadBranch(branchId);
    } on PlayerApiException {
      // Прайса нет — бронь всё равно можно поставить, её посчитают на стойке.
    }
  }

  /// Ответ про зал, который уже сменили, не нужен.
  bool _stale(String branchId) => !mounted || (!widget.accountOpen && branchId != _branchId);

  Future<void> _loadBranch(String branchId) =>
      Future.wait([_loadRules(branchId), _loadTariffs(branchId)]);

  Future<void> _loadTariffs(String branchId) async {
    try {
      final tariffs = await widget.api.getTariffs(branchId);
      if (_stale(branchId)) return;
      setState(() {
        _tariffs = tariffs;
        _tariffsLoaded = true;
        // Единственный тариф выбирать не за что — он и так выбран. Клубу с одним прайсом
        // это экономит касание, а игроку показывает цену сразу.
        if (tariffs.length == 1) _tariffId = tariffs.single.tariffVersionId;
      });
      _refreshQuote();
    } on PlayerApiException {
      // Прайса нет — бронь всё равно можно поставить, её посчитают на стойке.
    }
  }

  /// Правила клуба. Не спросились — лист работает как работал: отказ всё равно объяснит
  /// сервер, а выдуманное правило хуже отсутствующего.
  Future<void> _loadRules(String branchId) async {
    try {
      final rules = await widget.api.getBookingRules(branchId);
      if (_stale(branchId)) return;
      setState(() {
        _rules = rules;
        if (!_startChosen) _startsAt = _suggestedStart();
      });
      _refreshQuote();
    } on PlayerApiException {
      // Молчим: правила — объяснение, а не условие брони.
    }
  }

  /// Пересчитывает стоимость под текущий выбор. Зовётся при смене тарифа и времени: цена
  /// зависит и от того, и от другого.
  Future<void> _refreshQuote() async {
    final tariffId = _tariffId;
    final start = _startsAtInstant;
    final end = _endsAtInstant;
    if (tariffId == null) {
      setState(() {
        _quote = null;
        _priceProblem = null;
      });
      return;
    }

    final request = ++_quoteRequest;
    setState(() {
      _quoting = true;
      _priceProblem = null;
    });

    try {
      final quote = await widget.api.quoteReservation(
        tariffVersionId: tariffId,
        startsAtUtc: start,
        endsAtUtc: end,
        seatCount: _seats,
      );
      if (!mounted || request != _quoteRequest) return;
      setState(() {
        _quote = quote;
        _quoting = false;
      });
    } on PlayerApiException catch (error) {
      if (!mounted || request != _quoteRequest) return;
      final l = L.of(context);
      setState(() {
        _quoting = false;
        _quote = null;
        _priceProblem = error.describe(
          l,
          statuses: {404: l.customerTariffGone},
          fallback: l.customerReservationsPriceFailed,
        );
      });
    }
  }

  Future<void> _create() async {
    final l = L.of(context);
    final problem =
        reservationTimeProblem(l, _startsAtInstant, _endsAtInstant, now: widget.clock()) ??
        // Клуб держит первую бронь под предоплату, а без тарифа замораживать нечего.
        (_rules?.prepaymentRequired == true && _tariffs.isNotEmpty && _tariffId == null
            ? l.customerReservationsChooseTariff
            : null);
    if (problem != null) {
      setState(() => _problem = problem);
      return;
    }

    setState(() {
      _problem = null;
      _pending = true;
    });
    try {
      // Зал называется только там, где его ещё некому знать: у игрока со счётом он записан
      // в самом счёте.
      final branchId = widget.accountOpen ? null : _branchId;
      if (_seats > 1) {
        await widget.api.createReservationGroup(
          seatCount: _seats,
          startsAtUtc: _startsAtInstant,
          endsAtUtc: _endsAtInstant,
          idempotencyKey: _attempt.forSubject(_attemptSubject),
          tariffVersionId: _tariffId,
          branchId: branchId,
        );
      } else {
        await widget.api.createReservation(
          startsAtUtc: _startsAtInstant,
          endsAtUtc: _endsAtInstant,
          idempotencyKey: _attempt.forSubject(_attemptSubject),
          tariffVersionId: _tariffId,
          branchId: branchId,
        );
      }
      _attempt.done();
      if (mounted) Navigator.of(context).pop(true);
    } on PlayerApiException catch (error) {
      // Решённый отказ (4xx) закрывает попытку; неизвестный исход (сеть, 5xx, 429) держит ключ.
      if (!error.isOutcomeUnknown) _attempt.done();
      if (!mounted) return;
      setState(() {
        _pending = false;
        // Занятое время и нехватка денег — не сбои, а нормальные ответы сервера, и звучать
        // они должны каждый по-своему: из первого выход — другое время, из второго — пополнить
        // кошелёк.
        _problem = error.describe(
          l,
          codes: {
            // Причина важнее кода: «нет денег на всю компанию» — это другой ответ, чем «время занято».
            BillingErrorCodeNames.insufficientFunds: _seats > 1
                ? l.customerReservationsGroupNoFunds
                : l.customerReservationsNoFunds,
            PlayerBookingErrorCodeNames.invalidSeatCount: l.customerReservationsGroupTooMany(
              '$PlayerReservationGroupLimits.maxSeats',
            ),
            // «Мест нет» — это не «время занято»: время свободно, кончились машины. Компании
            // добавляется выход, которого у одиночной брони нет, — взять меньше мест.
            PlayerBookingErrorCodeNames.noSeatsAvailable: _seats > 1
                ? l.customerReservationsGroupNoSeats
                : l.customerReservationsNoSeats,
            // Тариф с расписанием на выбранный час не действует. Выход отсюда — другой тариф или
            // другое время, и общая «не удалось» не подсказывает ни того, ни другого.
            TariffErrorCodeNames.outsideItsHours: l.customerTariffOutsideHours,
            // Тариф сняли с публикации между тем, как игрок открыл лист брони, и нажатием
            // «Забронировать» — тот же случай, что и «тариф пропал» при обновлении цены.
            TariffErrorCodeNames.notAvailable: l.customerTariffGone,
            // Решения клуба, а не сбои: у каждого свой выход — позвонить, пополнить,
            // дождаться своей брони.
            PlayerBookingErrorCodeNames.bookingDisabled: l.customerReservationsErrDisabled,
            PlayerBookingErrorCodeNames.prepaymentRequired: l.customerReservationsErrPrepay,
            PlayerBookingErrorCodeNames.activeReservationLimit: l.customerReservationsErrLimit,
            // Зал не назван или его в сети уже нет. Оба ответа с выходом: назвать зал в форме
            // выше — он тут же, над временем.
            PlayerClubMembershipErrors.branchRequired: l.customerBranchErrRequired,
            PlayerClubMembershipErrors.branchNotFound: l.customerBranchErrGone,
          },
          statuses: {409: l.customerReservationsConflict},
          fallback: l.customerReservationsCreateError,
        );
      });
    }
  }

  /// Что клуб решил насчёт заявок — до того, как игрок заполнит форму и получит отказ.
  /// Молчим, когда решать нечего: клуб подтверждает сам и предоплаты с этого игрока не берёт.
  List<Widget> _clubRules(L l, ThemeData theme) {
    final rules = _rules;
    if (rules == null) return const [];

    final notes = <String>[
      if (rules.bookingOff) l.customerReservationsRuleOff,
      if (rules.reviewedByStaff)
        l.customerReservationsRuleManual(formatDurationMinutes(l, rules.respondWithinMinutes)),
      if (rules.prepaymentRequired) l.customerReservationsRulePrepay,
    ];
    if (notes.isEmpty) return const [];

    return [
      const SizedBox(height: Space.s2),
      for (final note in notes)
        Padding(
          padding: const EdgeInsets.only(top: Space.s1),
          child: Text(
            note,
            style: theme.textTheme.bodySmall?.copyWith(
              color: rules.bookingOff
                  ? theme.colorScheme.error
                  : theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return AppSheet(
      title: l.customerReservationsNewTitle,
      content: [
        // Зал идёт первым: от него зависят и правила приёма под ним, и сама возможность
        // забронировать. Спрашивать его после заполненной формы — значит отменять ответы,
        // которые игрок уже дал.
        if (_choice.asks) BranchPicker(choice: _choice),
        ..._clubRules(l, theme),
        const SizedBox(height: Space.s4),
        DateTimeField(
          label: l.customerReservationsStart,
          value: _startsAt,
          firstAllowed: _clubNow,
          suggest: (next) =>
              firstOpenHour(_rules?.workingHours ?? const [], next, minutes: _minutes),
          onChanged: (value) {
            setState(() {
              _startsAt = value;
              _startChosen = true;
              _problem = null;
            });
            _refreshQuote();
          },
        ),
        ClubHoursNote(schedule: _rules?.workingHours ?? const [], day: _startsAt),
        const SizedBox(height: Space.s4),
        GroupHeader(l.customerPlayDuration),
        Wrap(
          spacing: Space.s2,
          runSpacing: Space.s2,
          children: [
            for (final minutes in bookingDurationsMinutes)
              ChoiceChip(
                label: Text(formatDurationMinutes(l, minutes)),
                selected: minutes == _minutes,
                onSelected: (_) {
                  setState(() {
                    _minutes = minutes;
                    _problem = null;
                    if (!_startChosen) _startsAt = _suggestedStart();
                  });
                  _refreshQuote();
                },
              ),
          ],
        ),
        const SizedBox(height: Space.s4),
        // Число мест — выше цены: «К оплате 240 с.» над строкой «Мест: 4» читается как цена
        // одного места. Глаз идёт сверху вниз, и связь «столько мест — столько денег»
        // складывается только в этом порядке.
        _SeatCountField(
          seats: _seats,
          maxSeats: PlayerReservationGroupLimits.maxSeats,
          onChanged: (value) {
            setState(() {
              _seats = value;
              _problem = null;
            });
            _refreshQuote();
          },
        ),
        const SizedBox(height: Space.s4),
        // Тариф идёт после времени и мест: цена зависит от обоих, и до их выбора показывать
        // её нечем.
        // Без счёта прайс идёт по названному залу: пока зал не назван или ответа нет, молчим.
        if (widget.accountOpen || _tariffsLoaded)
          TariffPicker(
            tariffs: _tariffs,
            selectedId: _tariffId,
            quote: _quote,
            quoting: _quoting,
            problem: _priceProblem,
            onSelected: (id) {
              setState(() => _tariffId = id);
              _refreshQuote();
            },
          ),
        const SizedBox(height: Space.s3),
        Text(
          _seats > 1 ? l.customerReservationsGroupSeatNote : l.customerReservationsSeatNote,
          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
      ],
      actions: ActionStack(
        error: _problem,
        primary: AppAction(
          _pending ? l.customerReservationsCreating : l.customerReservationsCreate,
          // Пока зал не назван, бронировать нечем: сервер ответил бы тем самым отказом, из-за
          // которого этот вопрос и появился. Граница видна сразу — кнопка гаснет, а не отвечает
          // отказом после нажатия.
          _pending || _choice.unanswered ? null : _create,
        ),
      ),
    );
  }
}

/// Часы работы клуба в день [day]: вне их бронь не примут. Клуб часы не заполнял — молчим.
class ClubHoursNote extends StatelessWidget {
  const ClubHoursNote({super.key, required this.schedule, required this.day});

  final List<BranchWorkingHoursDayDto> schedule;
  final DateTime day;

  @override
  Widget build(BuildContext context) {
    if (schedule.isEmpty) return const SizedBox.shrink();

    final l = L.of(context);
    final theme = Theme.of(context);
    final hours = hoursOn(schedule, day);
    return Padding(
      padding: const EdgeInsets.only(top: Space.s2),
      child: Text(
        hours == null
            ? l.customerReservationsClubClosedDay
            : l.customerReservationsClubHours(hours),
        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
      ),
    );
  }
}

/// Сколько мест бронируем.
///
/// Шаговый выбор, а не поле ввода: компания в киберклубе — это два-три-четыре человека, и
/// клавиатура ради однозначного числа лишняя. Границы видны сразу — кнопка гаснет, а не
/// отвечает отказом после нажатия.
class _SeatCountField extends StatelessWidget {
  const _SeatCountField({required this.seats, required this.maxSeats, required this.onChanged});

  final int seats;
  final int maxSeats;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l.customerReservationsSeats, style: theme.textTheme.titleMedium),
              Text(
                seats > 1 ? l.customerReservationsSeatsCompany : l.customerReservationsSeatsAlone,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
        QuantityStepper(
          value: seats,
          min: 1,
          max: maxSeats,
          onChanged: onChanged,
          decreaseLabel: l.customerReservationsSeatsFewer,
          increaseLabel: l.customerReservationsSeatsMore,
        ),
      ],
    );
  }
}
