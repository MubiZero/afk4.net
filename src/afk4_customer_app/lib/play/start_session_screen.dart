import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/idempotency.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../reservations/tariff_picker.dart';
import '../shell/load_failure.dart';
import '../profile/pin_sheet.dart';
import '../shell/app_sheet.dart';
import '../shell/actions.dart';
import '../shell/empty_state.dart';
import '../shell/group_header.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';
import '../shell/app_scaffold.dart';
import '../shell/api_error_text.dart';
import '../wallet/top_up_sheet.dart';

/// Чем кончился шаг выбора времени.
sealed class SitDownOutcome {
  const SitDownOutcome();
}

/// Сессия началась с телефона — на этом ПК.
final class SessionStarted extends SitDownOutcome {
  const SessionStarted(this.seatName);

  final String seatName;
}

/// Время игрок выберет на самом ПК: телефон только впускает его.
final class ChooseOnPc extends SitDownOutcome {
  const ChooseOnPc();
}

/// Код с монитора сменился, пока игрок выбирал: набирать новый надо на первом шаге, здесь поля нет.
final class CodeExpired extends SitDownOutcome {
  const CodeExpired();
}

/// Сколько брать из пакета: те же часы, что у тарифов, пока хватает, и всё, что можно взять сейчас.
/// Тот же набор, что на экране ПК.
List<int> packageMinuteOptions(int usableMinutes) {
  final steps = [60, 120, 180, 300].where((minutes) => minutes <= usableMinutes).toList();
  return usableMinutes > 0 && !steps.contains(usableMinutes) ? [...steps, usableMinutes] : steps;
}

/// Второй шаг «Сесть за ПК»: ПК уже назван кодом с его монитора, осталось выбрать тариф и время
/// и начать играть с баланса.
///
/// Это та операция, ради которой обычно ищут оператора. Пока он занят с другим гостем, игрок
/// ждёт; здесь он не ждёт вообще. Выбирать здесь не обязательно: тихая кнопка внизу отдаёт выбор
/// самому ПК — там тот же прайс, и кому-то удобнее решать, уже сев.
class StartSessionScreen extends StatefulWidget {
  const StartSessionScreen({
    super.key,
    required this.api,
    required this.branchId,
    required this.seatingCode,
    this.pinSet,
    this.canTopUp = false,
  });

  final PlayerApiClient api;

  /// Клуб принимает онлайн и номер подтверждён — тогда пополнить можно прямо отсюда.
  final bool canTopUp;

  /// Код с монитора, прочитанный на первом шаге. Раньше здесь лежал выбранный из списка ПК — и
  /// занять машину можно было не приходя в клуб.
  final String seatingCode;

  /// Задан ли ПИН-код для посадки за ПК. null — неизвестно (профиль не прочитан): тогда молчим,
  /// потому что пугать человека предупреждением о том, чего мы не знаем, хуже молчания.
  final bool? pinSet;

  /// Филиал игрока — из его профиля. Без него спрашивать нечего: и места, и тарифы у клуба свои.
  final String branchId;

  @override
  State<StartSessionScreen> createState() => _StartSessionScreenState();
}

class _StartSessionScreenState extends State<StartSessionScreen> {
  List<PlayerSeatDto>? _seats;

  /// Тарифы, варианты времени и суммы приходят от сервера готовыми: набор времени (в том числе
  /// «5 часов») и цену решает он, а не приложение.
  List<PlayerTariffOfferDto> _tariffs = const [];

  List<PlayerPackageOfferDto> _packages = const [];

  /// Что сервер сказал про место и деньги: за каким ПК человек стоит и сколько у него на балансе.
  PlayerStartOffersDto? _here;

  /// Часы работы тарифов для подписи: в предложениях сервера их нет, только время открытия.
  Map<String, TariffOptionDto> _schedules = const {};
  bool _loadFailed = false;

  /// Код отказа сервера, если загрузка упала по понятной причине (чужой код, ПК не привязан).
  String? _loadError;

  /// Выбрано либо одно, либо другое: пакет уже оплачен, тариф к нему не нужен.
  String? _tariffId;
  String? _packageId;
  int? _minutes;

  bool _starting = false;

  /// ПИН задали прямо здесь: предупреждение уходит, не дожидаясь перечитывания профиля.
  bool _pinJustSet = false;
  String? _error;

  /// Ключ попытки: повтор после обрыва обязан прийти с тем же, иначе сессия начнётся дважды
  /// и деньги спишутся дважды. Другое место, тариф или время — другая попытка со своим ключом.
  final AttemptKey _attempt = AttemptKey();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final seats = await widget.api.getSeats(widget.branchId);
      final offers = await widget.api.getStartOffers(widget.seatingCode);
      // Часы тарифа — только подпись: не нашлись, и экран остаётся рабочим.
      final schedules = await widget.api
          .getTariffs(widget.branchId)
          .then(
            (list) => {for (final tariff in list) tariff.tariffVersionId: tariff},
            onError: (_) => const <String, TariffOptionDto>{},
          );
      if (!mounted) return;
      setState(() {
        _seats = seats;
        _here = offers;
        _tariffs = offers.tariffs;
        _packages = offers.packages;
        _schedules = schedules;
        _loadFailed = false;
        _loadError = null;
        // Единственный тариф выбирать не из чего, а свободное место чаще всего одно и то же —
        // предвыбор экономит два касания в ситуации, где игрок торопится.
        // Свой пакет — первый вариант: часы уже оплачены, и платить за них второй раз незачем.
        if (_tariffId == null && _packageId == null) {
          _packageId = offers.packages
              .where((package) => package.usableMinutes > 0)
              .firstOrNull
              ?.playerPackageId;
          final selectable = offers.tariffs.where((tariff) => tariff.appliesNow).toList();
          if (_packageId == null && selectable.length == 1) {
            _tariffId = selectable.single.tariffVersionId;
          }
        }
        _keepMinutesValid();
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      if (error.message == SeatingCodeErrorCodeNames.invalid) {
        Navigator.of(context).pop(const CodeExpired());
        return;
      }
      setState(() {
        _loadFailed = _seats == null;
        _loadError = error.message;
      });
    }
  }

  PlayerTariffOfferDto? get _offered =>
      _tariffs.where((tariff) => tariff.tariffVersionId == _tariffId).firstOrNull;

  PlayerPackageOfferDto? get _package =>
      _packages.where((package) => package.playerPackageId == _packageId).firstOrNull;

  /// Выбранное время обязано быть среди вариантов выбранного пакета или тарифа — и по карману;
  /// иначе берётся первый такой.
  void _keepMinutesValid() {
    if (_packageId != null) {
      final options = packageMinuteOptions(_package?.usableMinutes ?? 0);
      if (options.isNotEmpty) {
        if (!options.contains(_minutes)) _minutes = options.first;
        return;
      }
      _packageId = null;
    }
    final options = [
      for (final option in _offered?.options ?? const <PlayerDurationOfferDto>[])
        if (option.affordable) option.minutes,
    ];
    if (!options.contains(_minutes)) _minutes = options.firstOrNull;
  }

  PlayerDurationOfferDto? get _chosen => _packageId != null
      ? null
      : _offered?.options
            .where((option) => option.minutes == _minutes && option.affordable)
            .firstOrNull;

  Future<void> _topUp() async {
    final l = L.of(context);
    final outcome = await showAppSheet<TopUpOutcome>(
      context,
      (_) => TopUpSheet(
        api: widget.api,
        currencyCode: _here!.balance.currencyCode,
        intents: const [],
      ),
    );
    if (outcome == null || !mounted) return;
    showToast(context, topUpOutcomeText(l, outcome));
    await _load();
  }

  Future<void> _start() async {
    final l = L.of(context);
    final packageId = _packageId;
    final tariffId = packageId != null ? '' : _offered?.tariffRuleVersionId;
    final minutes = _minutes;
    final code = widget.seatingCode;
    if (tariffId == null || minutes == null) return;

    setState(() {
      _starting = true;
      _error = null;
    });

    try {
      final seatId = await widget.api.startSession(
        seatingCode: code,
        tariffRuleVersionId: tariffId,
        durationMinutes: minutes,
        playerPackageId: packageId,
        idempotencyKey: _attempt.forSubject('$code:${packageId ?? tariffId}:$minutes'),
      );
      _attempt.done();
      if (!mounted) return;
      unawaited(HapticFeedback.mediumImpact());
      // Имя места подтверждает, что человек не ошибся монитором: код он набрал с одного экрана,
      // а сессия началась именно там, где он стоит.
      final seatName =
          _seats?.where((seat) => seat.seatId == seatId).firstOrNull?.seatName ?? _here?.seatLabel;
      Navigator.of(context).pop(SessionStarted(seatName ?? l.customerPlayTitle));
    } on PlayerApiException catch (error) {
      // Решённый отказ (4xx) закрывает попытку; неизвестный исход (сеть, 5xx, 429) держит ключ.
      if (!error.isOutcomeUnknown) _attempt.done();
      if (!mounted) return;
      if (error.message == SeatingCodeErrorCodeNames.invalid) {
        Navigator.of(context).pop(const CodeExpired());
        return;
      }
      setState(() {
        _starting = false;
        _error = error.describe(
          l,
          codes: {
            PackageErrorCodeNames.outsideItsHours: l.commonPlayerPackageClosed,
            BillingErrorCodeNames.insufficientBalance: l.customerPlayErrFunds,
            // ПК показывает код, но к платформе не привязан: сам игрок этого не исправит, а
            // «попробуйте ещё раз» отправило бы его набирать те же цифры до бесконечности.
            PlayerOfferErrorCodeNames.deviceNotAssigned: l.customerPlayErrDeviceGone,
            // ПК сверх бесплатного тарифа клуба: место свободно, но сессию на нём не начать.
            PlanLimitNames.deviceOutsidePlanCode: l.customerPlayErrOutsidePlan,
            // Клуб сам закрыл этот ПК: «место заняли» звало бы выбрать другое в спешке, а тут
            // спешить некуда — ПК вернут в зал, когда закончат.
            SessionErrorCodeNames.deviceInMaintenance: l.customerPlayErrMaintenance,
            PlayerOfferErrorCodeNames.invalidTariff: l.customerTariffGone,
            TariffErrorCodeNames.outsideItsHours: l.customerTariffOutsideHours,
            PlayerOfferErrorCodeNames.invalidDuration: l.customerSessionErrDuration,
            PlayerClubMembershipErrors.branchRequired: l.customerBranchErrRequired,
            PlayerClubMembershipErrors.branchNotFound: l.customerBranchErrGone,
          },
          statuses: {409: l.customerPlayErrTaken},
          fallback: l.customerPlayErrGeneric,
        );
      });
      // Место могли занять за те секунды, что игрок выбирал: список перечитывается, чтобы он
      // выбирал из действительно свободного.
      await _load();
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _starting = false;
        _error = l.customerPlayErrGeneric;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);

    return Scaffold(
      appBar: nestedAppBar(context, title: l.customerPlayTitle),
      body: _body(l),
      bottomNavigationBar: (_seats?.any((seat) => seat.isAvailable) ?? false) && _hasChoice
          ? _footer(l)
          : null,
    );
  }

  bool get _hasChoice =>
      _tariffs.isNotEmpty || _packages.any((package) => package.usableMinutes > 0);

  Future<void> _setPin() async {
    final saved = await showAppSheet<bool>(
      context,
      (_) => PinSheet(api: widget.api, pinSet: false),
    );
    if (saved != true || !mounted) return;
    setState(() => _pinJustSet = true);
  }

  Widget _body(L l) {
    final theme = Theme.of(context);
    final seats = _seats;

    if (seats == null) {
      return _loadFailed
          ? LoadFailure(
              message: switch (_loadError) {
                SeatingCodeErrorCodeNames.attemptsExceeded => l.customerPcSignInTooMany,
                PlayerOfferErrorCodeNames.deviceNotAssigned => l.customerPlayErrDeviceGone,
                _ => l.customerPlayLoadError,
              },
              onRetry: _load,
            )
          : ListSkeleton(label: l.customerCommonLoading);
    }

    if (!seats.any((seat) => seat.isAvailable)) {
      return EmptyState(
        icon: Icons.event_seat_outlined,
        title: l.customerPlayNoSeats,
        hint: l.customerPlayNoSeatsHint,
      );
    }

    // Без тарифа сессию не начать, и выбирать на этом экране больше нечего. Раньше блок
    // тарифов просто исчезал, а кнопка оставалась серой — игрок видел неработающий экран
    // и не понимал, он что-то сделал не так или клуб.
    if (!_hasChoice) {
      return EmptyState(
        icon: Icons.payments_outlined,
        title: l.customerPlayNoTariffs,
        hint: l.customerPlayNoTariffsHint,
        // Цены на телефоне не заведены, но ПК, может быть, пустит: вход на нём не требует выбора
        // здесь.
        action: SecondaryButton(action: AppAction(l.customerPlayChooseOnPc, _chooseOnPc)),
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(Space.s4),
        children: [
          // За каким ПК садишься — крупно и первым: деньги спишутся именно за него, и ошибку
          // монитором надо увидеть до нажатия, а не после.
          if (_here case final here?) ...[
            Text(
              [?here.seatLabel, ?here.zoneName].join(' · '),
              style: theme.textTheme.titleLarge,
            ),
            Text(
              '${l.customerDashboardBalance}: ${here.balance.format(context.languageCode)}',
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: Space.s4),
          ],
          // Про ПИН человек узнавал, только дойдя до ПК: экран лаунчера просит номер и код,
          // которого нет, — и обещание «начните игру без оператора» кончалось дорогой к стойке.
          if (widget.pinSet == false && !_pinJustSet) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Space.s4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(l.customerPlayPinNeeded, style: theme.textTheme.bodyMedium),
                    const SizedBox(height: Space.s3),
                    SecondaryButton(action: AppAction(l.customerPinSet, _setPin)),
                  ],
                ),
              ),
            ),
            const SizedBox(height: Space.s4),
          ],
          // Места — справкой: «есть ли вообще куда сесть». Выбирать из списка нечего — машину
          // назвал тот ПК, перед которым человек стоит.
          Text(
            l.customerPlaySeatsFree(seats.where((seat) => seat.isAvailable).length.toString()),
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
          if (_packages.isNotEmpty) ...[
            const SizedBox(height: Space.s4),
            GroupHeader(l.customerPackagesMine),
            for (final package in _packages) ...[
              Text(
                '${package.name} · '
                '${l.commonPlayerPackageLeft(formatDurationMinutes(l, package.remainingMinutes))}',
                style: theme.textTheme.bodyMedium,
              ),
              const SizedBox(height: Space.s2),
              // Вне своих часов пакет не прячется: пропавшие оплаченные часы читаются как пропажа.
              if (package.usableMinutes <= 0)
                Text(
                  l.commonPlayerPackageNotNow,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                )
              else
                Wrap(
                  spacing: Space.s2,
                  runSpacing: Space.s2,
                  children: [
                    for (final minutes in packageMinuteOptions(package.usableMinutes))
                      ChoiceChip(
                        label: Text(formatDurationMinutes(l, minutes)),
                        selected: package.playerPackageId == _packageId && minutes == _minutes,
                        onSelected: (_) => setState(() {
                          _packageId = package.playerPackageId;
                          _tariffId = null;
                          _minutes = minutes;
                          _error = null;
                        }),
                      ),
                  ],
                ),
              const SizedBox(height: Space.s2),
            ],
          ],
          if (_tariffs.isNotEmpty) ...[
            const SizedBox(height: Space.s4),
            GroupHeader(l.commonPlayerTariff),
            Wrap(
              spacing: Space.s2,
              runSpacing: Space.s2,
              children: [
                // Играют сию секунду — значит и тариф нужен действующий сию секунду. Тариф вне
                // своих часов не прячется: пропавший из списка «Утренний» читается как сбой, а
                // названный со своими часами объясняет и себя, и почему сейчас его не взять.
                // Выбрать его нельзя — иначе человек жмёт «Начать» и получает отказ сервера,
                // так и не поняв, при чём тут утро.
                for (final tariff in _tariffs)
                  ChoiceChip(
                    label: Text(
                      [
                        tariff.name,
                        ?_scheduleLabel(tariff, l),
                        if (!tariff.appliesNow) l.customerTariffUnavailableNow,
                      ].join(' · '),
                    ),
                    selected: tariff.tariffVersionId == _tariffId,
                    onSelected: tariff.appliesNow
                        ? (_) => setState(() {
                            _tariffId = tariff.tariffVersionId;
                            _packageId = null;
                            _error = null;
                            _keepMinutesValid();
                          })
                        : null,
                  ),
              ],
            ),
          ],
          if (_offered case final offered?) ...[
            const SizedBox(height: Space.s4),
            GroupHeader(l.customerPlayDuration),
            Wrap(
              spacing: Space.s2,
              runSpacing: Space.s2,
              children: [
                for (final option in offered.options)
                  ChoiceChip(
                    // На что не хватает — видно, сколько не хватает, и не нажать: отказ после
                    // нажатия хуже.
                    label: Text(
                      option.affordable
                          ? formatDurationMinutes(l, option.minutes)
                          : l.customerPlayShort(
                              formatDurationMinutes(l, option.minutes),
                              MoneyDto(
                                currencyCode: option.balanceAfter.currencyCode,
                                minorUnits: -option.balanceAfter.minorUnits,
                              ).format(context.languageCode),
                            ),
                    ),
                    selected: option.minutes == _minutes && option.affordable,
                    onSelected: option.affordable
                        ? (_) => setState(() => _minutes = option.minutes)
                        : null,
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _footer(L l) {
    final locale = context.languageCode;
    final chosen = _chosen;
    final package = _packageId == null ? null : _package;
    final seat = _here?.seatLabel;
    final short =
        package == null && (_offered?.options.any((option) => !option.affordable) ?? false);

    return PinnedActions(
      child: ActionStack(
        error: _error,
        // Чего ждёт выключенная кнопка — строкой над ней, а не вместо её названия.
        hint: _starting || package != null || chosen != null
            ? null
            : _tariffId == null
            ? l.customerPlayPickTariff
            : l.customerPlayErrFunds,
        primary: AppAction(
          switch ((_starting, package, chosen)) {
            (true, _, _) => l.customerPlayStarting,
            (_, _?, _) =>
              seat == null ? l.customerPlayConfirmPackage : l.customerPlayConfirmPackageAt(seat),
            (_, _, final ready?) =>
              seat == null
                  ? l.customerPlayConfirm(ready.amount.format(locale))
                  : l.customerPlayConfirmAt(seat, ready.amount.format(locale)),
            _ => l.customerPlayTitle,
          },
          _starting || (package == null && chosen == null) ? null : _start,
        ),
        secondary: widget.canTopUp && short
            ? AppAction(l.customerWalletTopUp, _starting ? null : _topUp)
            : null,
        tertiary: AppAction(l.customerPlayChooseOnPc, _starting ? null : _chooseOnPc),
      ),
    );
  }

  String? _scheduleLabel(PlayerTariffOfferDto tariff, L l) {
    final option = _schedules[tariff.tariffVersionId];
    return option == null ? null : tariffScheduleLabel(option, l);
  }

  void _chooseOnPc() => Navigator.of(context).pop(const ChooseOnPc());
}
