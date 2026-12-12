import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../shell/app_card.dart';
import '../shell/nested_screen.dart';
import '../shell/actions.dart';
import '../shell/empty_state.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';
import '../shell/api_error_text.dart';

/// События клуба: турнир по пятницам, ночь игры, чемпионат зала.
///
/// Клуб заполняет ими будни, поэтому здесь ходят деньги — взнос за участие. Всё, что игрок
/// должен понять до нажатия: когда, во что играют, сколько стоит, сколько мест осталось и
/// вернутся ли деньги, если передумает.
class EventsScreen extends StatefulWidget {
  const EventsScreen({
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
  State<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends State<EventsScreen> {
  List<PlayerTournamentDto>? _events;
  Object? _failure;
  String? _busyId;
  String? _error;

  /// События, по которым последняя попытка записи или снятия кончилась неясно (обрыв, 5xx, 429):
  /// сервер мог принять её и списать или вернуть взнос. У записи ключа нет — её естественный
  /// ключ сама пара «игрок и событие», — поэтому повтор после неясного исхода узнаётся по этому
  /// списку: «уже записан» после него значит, что прошлая попытка удалась.
  final Set<String> _unsure = {};

  /// Взнос списался или вернулся — главной пора перечитать баланс, а не оставлять прежний.
  bool _walletChanged = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final events = await widget.api.getEvents(widget.branchId);
      if (!mounted) return;
      setState(() {
        _events = events;
        _failure = null;
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() => _failure = _events == null ? error : null);
    }
  }

  Future<void> _register(PlayerTournamentDto event) async {
    final l = L.of(context);
    final locale = context.languageCode;
    final confirmed = await confirmAction(
      context,
      title: l.customerEventsConfirmTitle(event.title),
      body: event.isFree
          ? l.customerEventsConfirmFree
          : l.customerEventsConfirmPaid(event.entryFee.format(locale)),
      cancelLabel: l.customerEventsDismiss,
      confirmLabel: l.customerEventsRegister,
    );
    if (!confirmed || !mounted) return;

    await _run(
      event,
      () => widget.api.registerForEvent(event.tournamentId),
      toast: l.customerEventsRegisteredToast(event.title),
      alreadyDoneCode: TournamentRefusalCodes.alreadyRegistered,
    );
  }

  Future<void> _cancel(PlayerTournamentDto event) async {
    final l = L.of(context);
    final locale = context.languageCode;
    final confirmed = await confirmAction(
      context,
      title: l.customerEventsCancelConfirmTitle,
      body: event.isFree
          ? l.customerEventsCancelConfirmFree
          : l.customerEventsCancelConfirmPaid(event.entryFee.format(locale)),
      cancelLabel: l.customerEventsDismiss,
      confirmLabel: l.customerEventsCancel,
      // Место могут занять сразу после отмены: вернуть его не получится.
      irreversible: true,
    );
    if (!confirmed || !mounted) return;

    await _run(
      event,
      () => widget.api.cancelEventRegistration(event.tournamentId),
      toast: l.customerEventsCancelledToast(event.title),
      alreadyDoneCode: TournamentRefusalCodes.notRegistered,
    );
  }

  /// Общий ход записи и снятия: обе кнопки трогают деньги, обе обязаны вернуться в рабочее
  /// состояние при любом сбое — висящая кнопка читается как зависшее списание.
  Future<void> _run(
    PlayerTournamentDto event,
    Future<PlayerTournamentDto> Function() action, {
    required String toast,
    required String alreadyDoneCode,
  }) async {
    final l = L.of(context);
    setState(() {
      _busyId = event.tournamentId;
      _error = null;
    });

    PlayerApiException? failure;
    var succeeded = false;
    try {
      await action();
      succeeded = true;
    } on PlayerApiException catch (error) {
      // Прошлая попытка кончилась неясно, а теперь сервер говорит «уже сделано»: это она и была.
      succeeded = error.message == alreadyDoneCode && _unsure.contains(event.tournamentId);
      failure = succeeded ? null : error;
      if (error.isOutcomeUnknown) {
        _unsure.add(event.tournamentId);
      } else {
        _unsure.remove(event.tournamentId);
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busyId = null;
        _error = l.customerEventsErrGeneric;
      });
      return;
    }
    if (!mounted) return;

    if (failure != null) {
      setState(() {
        _busyId = null;
        _error = failure!.describe(
          l,
          codes: {
            BillingErrorCodeNames.insufficientFunds: l.customerEventsErrFunds,
            TournamentRefusalCodes.full: l.customerEventsErrFull,
            TournamentRefusalCodes.alreadyStarted: l.customerEventsErrStarted,
            TournamentRefusalCodes.cancelled: l.customerEventsErrCancelled,
            // Взнос за это событие уже списан: «попробуйте ещё раз» звало бы заплатить второй раз.
            TournamentRefusalCodes.alreadyRegistered: l.customerEventsErrAlreadyIn,
            TournamentRefusalCodes.notRegistered: l.customerEventsErrNotIn,
            TournamentRefusalCodes.notPublished: l.customerEventsErrUnpublished,
          },
          fallback: l.customerEventsErrGeneric,
        );
      });
      // Отказ почти всегда значит, что список устарел: мест не осталось или событие отменили.
      await _load();
      return;
    }

    _unsure.remove(event.tournamentId);
    unawaited(HapticFeedback.lightImpact());
    setState(() {
      _busyId = null;
      _walletChanged = _walletChanged || !event.isFree;
    });
    showToast(context, toast);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final events = _events;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(_walletChanged);
      },
      child: NestedScreen(
        title: l.customerEventsTitle,
        place: widget.place,
        placeLogoUrl: widget.placeLogoUrl,
        loadError: l.customerEventsLoadError,
        failure: _failure,
        onRetry: _load,
        onRefresh: _load,
        skeleton: ListSkeleton(rows: 2, rowHeight: 160, label: l.customerCommonLoading),
        body: events == null ? null : _body(l, events),
      ),
    );
  }

  Widget _body(L l, List<PlayerTournamentDto> events) {
    final theme = Theme.of(context);

    final locale = context.languageCode;

    return ListView(
      padding: const EdgeInsets.all(Space.s4),
      children: [
        if (_error != null) ...[
          Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
          const SizedBox(height: Space.s4),
        ],
        if (events.isEmpty)
          EmptyState(icon: Icons.emoji_events_outlined, title: l.customerEventsNone)
        else
          for (final event in events)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.s3),
              child: EventCard(
                event: event,
                locale: locale,
                busy: _busyId == event.tournamentId,
                clock: widget.clock,
                onRegister: () => _register(event),
                onCancel: () => _cancel(event),
              ),
            ),
      ],
    );
  }
}

/// Карточка события. Отдельный виджет — ради тестов: правила «что показать» проверяются на
/// ней, а не через весь экран с сетью.
class EventCard extends StatelessWidget {
  const EventCard({
    super.key,
    required this.event,
    required this.locale,
    required this.onRegister,
    required this.onCancel,
    this.busy = false,
    this.clock = DateTime.now,
  });

  final PlayerTournamentDto event;
  final String locale;
  final VoidCallback onRegister;
  final VoidCallback onCancel;
  final bool busy;
  final DateTime Function() clock;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final spots = event.freeSpots;
    final full = spots == 0 && !event.isRegistered;

    return AppCard(
      padding: const EdgeInsets.all(Space.s4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(event.title, style: theme.textTheme.titleMedium),
          const SizedBox(height: Space.s1),
          Text(
            formatDateTime(l, event.startsAtUtc, locale, now: clock()),
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.primary),
          ),
          if (event.discipline.isNotEmpty) ...[
            const SizedBox(height: Space.s1),
            Text(
              event.discipline,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          ],
          if (event.description.isNotEmpty) ...[
            const SizedBox(height: Space.s2),
            Text(event.description, style: theme.textTheme.bodyMedium),
          ],
          const SizedBox(height: Space.s3),
          Wrap(
            spacing: Space.s2,
            runSpacing: Space.s2,
            children: [
              _Tag(
                text: event.isFree
                    ? l.customerEventsFree
                    : l.customerEventsFee(event.entryFee.format(locale)),
                accent: !event.isFree,
              ),
              // «Осталось N мест» — только когда потолок есть: у события без ограничения такая
              // строка была бы выдумкой.
              if (spots != null)
                _Tag(text: spots == 0 ? l.customerEventsNoSpots : l.customerEventsSpotsLeft(spots))
              else if (event.registeredCount > 0)
                _Tag(text: l.customerEventsGoing(event.registeredCount)),
            ],
          ),
          const SizedBox(height: Space.s3),
          if (event.isCancelled)
            // Отменённое событие остаётся в списке у того, кто на него шёл, — вместе с причиной.
            // Молча убрать его значит оставить человека собираться на вечер, которого не будет.
            Text(
              event.cancelReason.isEmpty
                  ? l.customerEventsCancelledByClub
                  : '${l.customerEventsCancelledByClub}: ${event.cancelReason}',
              style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.error),
            )
          else if (event.isRegistered)
            Row(
              children: [
                Icon(
                  Icons.check_circle_outline,
                  size: IconSize.md,
                  color: theme.colorScheme.primary,
                ),
                const SizedBox(width: Space.s2),
                Expanded(
                  child: Text(
                    l.customerEventsRegistered,
                    style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.primary),
                  ),
                ),
                TextButton(
                  style: TextButton.styleFrom(foregroundColor: theme.colorScheme.error),
                  onPressed: busy ? null : onCancel,
                  child: Text(l.customerEventsCancel),
                ),
              ],
            )
          else
            PrimaryButton(
              action: AppAction(
                full ? l.customerEventsNoSpots : l.customerEventsRegister,
                busy || full ? null : onRegister,
              ),
            ),
        ],
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.text, this.accent = false});

  final String text;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = accent ? theme.colorScheme.primary : theme.colorScheme.onSurfaceVariant;

    return AppCard(
      compact: true,
      color: theme.colorScheme.surface,
      padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s2),
      child: Text(text, style: theme.textTheme.labelMedium?.copyWith(color: color)),
    );
  }
}
