import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/app_theme.dart';
import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../api/idempotency.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../theme/app_palette.dart';
import '../shell/app_card.dart';
import '../shell/nested_screen.dart';
import '../shell/group_header.dart';
import '../shell/actions.dart';
import '../shell/empty_state.dart';
import '../theme/space.dart';
import '../shell/api_error_text.dart';

/// Часы пакета для показа. Секунды — единица сервера, человек считает часами, и «5 ч»
/// читается там, где «18000 с» не значит ничего. Неполный час показывается с минутами,
/// потому что пакет на 90 минут — обычное дело.
String formatPackageDuration(L l, int seconds) => formatDurationMinutes(l, seconds ~/ 60);

/// Пакеты часов: предоплата вперёд, час дешевле поминутного тарифа.
///
/// Покупка идёт с кошелька и не ждёт открытой смены — предоплачивают как раз до того, как
/// дошли до клуба. Свои пакеты показываются здесь же: купить и не знать, сколько осталось,
/// значит купить вслепую.
class PackagesScreen extends StatefulWidget {
  const PackagesScreen({
    super.key,
    required this.api,
    this.place,
    this.placeLogoUrl,
    required this.branchId,
    this.clock = DateTime.now,
  });

  final PlayerApiClient api;

  /// Клуб, в котором игрок сейчас, — строкой над заголовком, как у разделов.
  final String? place;
  final String? placeLogoUrl;
  final String branchId;
  final DateTime Function() clock;

  @override
  State<PackagesScreen> createState() => _PackagesScreenState();
}

class _PackagesScreenState extends State<PackagesScreen> {
  List<PackageOptionDto>? _offers;
  List<PlayerPackageDto>? _mine;
  Object? _failure;
  String? _buyingId;
  String? _error;

  /// Кошелёк списался — вернуть это главной, чтобы баланс там не остался прежним.
  bool _walletChanged = false;

  /// Ключ попытки: повтор покупки после обрыва обязан прийти с тем же, иначе пакет будет
  /// куплен и оплачен дважды. Выбор другого пакета — другая попытка со своим ключом.
  final AttemptKey _attempt = AttemptKey();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final offers = await widget.api.getPackages(widget.branchId);
      final mine = await widget.api.getMyPackages();
      if (!mounted) return;
      setState(() {
        _offers = offers;
        _mine = mine;
        _failure = null;
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() => _failure = _offers == null ? error : null);
    }
  }

  Future<void> _buy(PackageOptionDto offer) async {
    final l = L.of(context);
    final locale = context.languageCode;
    final confirmed = await confirmAction(
      context,
      title: offer.name,
      // Сумма и время в вопросе, а не только в карточке: подтверждают то, что видят в
      // подтверждении.
      body: [
        l.customerPackagesConfirm(
          formatMoney(offer.priceMinorUnits, offer.currencyCode, locale: locale),
          formatPackageDuration(l, offer.totalSeconds),
        ),
        ?packageHoursLabel(l, offer.appliesFromMinuteOfDay, offer.appliesToMinuteOfDay),
      ].join('\n'),
      cancelLabel: l.commonCancel,
      confirmLabel: l.customerPackagesBuy,
    );
    if (!confirmed || !mounted) return;

    setState(() {
      _buyingId = offer.packageDefinitionId;
      _error = null;
    });

    try {
      await widget.api.purchasePackage(
        branchId: widget.branchId,
        packageDefinitionId: offer.packageDefinitionId,
        idempotencyKey: _attempt.forSubject(offer.packageDefinitionId),
      );
      _attempt.done();
      if (!mounted) return;
      unawaited(HapticFeedback.lightImpact());
      setState(() {
        _buyingId = null;
        _walletChanged = true;
      });
      showToast(context, l.customerPackagesBought(offer.name));
      await _load();
    } on PlayerApiException catch (error) {
      // Решённый отказ (4xx) закрывает попытку; неизвестный исход (сеть, 5xx, 429) держит ключ.
      if (!error.isOutcomeUnknown) _attempt.done();
      if (!mounted) return;
      setState(() {
        _buyingId = null;
        _error = error.describe(
          l,
          codes: {BillingErrorCodeNames.insufficientFunds: l.customerPackagesErrFunds},
          fallback: l.customerPackagesErrGeneric,
        );
      });
    } catch (_) {
      // Любой другой сбой обязан вернуть кнопку в рабочее состояние: висящее «Покупаем…»
      // читается как зависшее списание денег.
      if (!mounted) return;
      setState(() {
        _buyingId = null;
        _error = l.customerPackagesErrGeneric;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final offers = _offers;
    final mine = _mine;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(_walletChanged);
      },
      child: NestedScreen(
        title: l.customerPackagesTitle,
        place: widget.place,
        placeLogoUrl: widget.placeLogoUrl,
        loadError: l.customerPackagesLoadError,
        failure: _failure,
        onRetry: _load,
        onRefresh: _load,
        body: offers == null || mine == null ? null : _body(l, offers, mine),
      ),
    );
  }

  Widget _body(L l, List<PackageOptionDto> offers, List<PlayerPackageDto> mine) {
    final theme = Theme.of(context);

    final locale = context.languageCode;
    final now = widget.clock();
    final active = mine.where((package) => package.isUsable(now)).toList();
    final spent = mine.where((package) => !package.isUsable(now)).toList();

    return ListView(
      padding: const EdgeInsets.all(Space.s4),
      children: [
        if (_error != null) ...[
          Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
          const SizedBox(height: Space.s4),
        ],
        if (active.isNotEmpty) ...[
          GroupHeader(l.customerPackagesMine),
          for (final package in active)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.s2),
              child: _MinePackageCard(package: package, locale: locale, clock: widget.clock),
            ),
          const SizedBox(height: Space.s6),
        ],
        GroupHeader(l.customerPackagesOffers),
        if (offers.isEmpty)
          EmptyState(icon: Icons.confirmation_number_outlined, title: l.customerPackagesNone)
        else
          for (final offer in offers)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.s3),
              child: _OfferCard(
                offer: offer,
                locale: locale,
                busy: _buyingId == offer.packageDefinitionId,
                anyBusy: _buyingId != null,
                onBuy: () => _buy(offer),
              ),
            ),
        if (spent.isNotEmpty) ...[
          const SizedBox(height: Space.s6),
          GroupHeader(l.customerPackagesSpent),
          for (final package in spent)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.s2),
              child: _MinePackageCard(package: package, locale: locale, clock: widget.clock),
            ),
        ],
      ],
    );
  }
}

class _OfferCard extends StatelessWidget {
  const _OfferCard({
    required this.offer,
    required this.locale,
    required this.busy,
    required this.anyBusy,
    required this.onBuy,
  });

  final PackageOptionDto offer;
  final String locale;
  final bool busy;
  final bool anyBusy;
  final VoidCallback onBuy;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return AppCard(
      color: theme.colorScheme.surface,
      padding: const EdgeInsets.all(Space.s4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(offer.name, style: theme.textTheme.titleMedium)),
              Text(
                formatMoney(offer.priceMinorUnits, offer.currencyCode, locale: locale),
                style: theme.textTheme.titleMedium,
              ),
            ],
          ),
          const SizedBox(height: Space.s2),
          Text(
            formatPackageDuration(l, offer.includedSeconds),
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
          // Бонусные часы — причина покупать пакет, а не платить поминутно; молчать о них
          // значит прятать выгоду.
          if (offer.bonusSeconds > 0)
            Text(
              l.customerPackagesBonus(formatPackageDuration(l, offer.bonusSeconds)),
              style: theme.textTheme.bodyMedium?.copyWith(color: AppPalette.of(context).income),
            ),
          if (packageHoursLabel(l, offer.appliesFromMinuteOfDay, offer.appliesToMinuteOfDay)
              case final hours?)
            Text(hours, style: theme.textTheme.bodyMedium),
          if (offer.expiresAfterDays > 0)
            Text(
              l.customerPackagesExpiresIn(offer.expiresAfterDays),
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          const SizedBox(height: Space.s3),
          PrimaryButton(
            action: AppAction(
              busy ? l.customerPackagesBuying : l.customerPackagesBuy,
              anyBusy ? null : onBuy,
            ),
          ),
        ],
      ),
    );
  }
}

class _MinePackageCard extends StatelessWidget {
  const _MinePackageCard({required this.package, required this.locale, required this.clock});

  final PlayerPackageDto package;
  final String locale;
  final DateTime Function() clock;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final now = clock();
    final usable = package.isUsable(now);
    final success = AppPalette.of(context).success;

    return AppCard(
      color: theme.colorScheme.surface,
      borderColor: usable ? success.withValues(alpha: AppTheme.highlightOutlineAlpha) : null,
      padding: const EdgeInsets.all(Space.s4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(package.name, style: theme.textTheme.titleSmall),
          const SizedBox(height: Space.s1),
          Text(
            usable
                ? l.commonPlayerPackageLeft(formatPackageDuration(l, package.remainingSeconds))
                : package.refunded == true
                ? l.customerPackagesRefunded
                : package.isSpent
                ? l.customerPackagesUsedUp
                : l.customerPackagesExpired,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: usable ? success : theme.colorScheme.onSurfaceVariant,
            ),
          ),
          if (packageHoursLabel(l, package.appliesFromMinuteOfDay, package.appliesToMinuteOfDay)
              case final hours? when usable)
            Text(hours, style: theme.textTheme.bodySmall),
          if (package.expiresAtUtc != null && usable)
            Text(
              l.customerPackagesValidUntil(
                formatDateTime(l, package.expiresAtUtc!, locale, now: now),
              ),
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
        ],
      ),
    );
  }
}
