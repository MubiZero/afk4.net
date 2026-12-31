import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../theme/app_palette.dart';
import '../theme/app_theme.dart';
import 'live_session.dart';
import '../shell/actions.dart';
import '../theme/space.dart';

/// Текущая сессия: где игрок сидит и сколько времени идёт или осталось.
class LiveSessionCard extends StatefulWidget {
  const LiveSessionCard({
    super.key,
    required this.session,
    required this.fetchedAt,
    this.onExtend,
    this.onEnd,
    this.onOrder,
    this.clock = DateTime.now,
  });

  final ActiveSessionDto session;

  /// Продлить время. null — продлевать нечего: у открытой сессии нет оплаченного остатка,
  /// она и так идёт, пока игрок не встанет.
  final VoidCallback? onExtend;

  /// Встать из-за ПК самому. Стоит здесь по той же причине, что и продление: решение «всё,
  /// я пошёл» принимается, глядя на эти же цифры, а не в отдельном разделе.
  final VoidCallback? onEnd;

  /// Позвать бар. Заказ возможен только во время сессии — то есть это единственное действие,
  /// жёстко привязанное к этой карточке, и единственное, которого на ней не было: за ним
  /// приходилось листать вниз, к плиткам.
  final VoidCallback? onOrder;

  /// Момент ответа сервера. От него отсчитывается остаток оплаченной сессии.
  final DateTime fetchedAt;

  /// Подменяется тестом, чтобы часы не зависели от настоящего времени.
  final DateTime Function() clock;

  @override
  State<LiveSessionCard> createState() => _LiveSessionCardState();
}

class _LiveSessionCardState extends State<LiveSessionCard> {
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final session = widget.session;
    final now = widget.clock();
    final fixed = session.mode == SessionDurationMode.fixed;
    final canExtend = fixed && widget.onExtend != null && session.extendUnavailableReason == null;

    final remaining = fixed
        ? projectRemainingSeconds(session.remainingSeconds ?? 0, widget.fetchedAt, now: now)
        : null;
    final clock = formatCountdown(remaining ?? elapsedSeconds(session.startedAtUtc, now: now));
    final urgency = remaining == null ? RemainingUrgency.calm : remainingUrgency(remaining);
    final alarming = urgency != RemainingUrgency.calm;

    final warning = switch (urgency) {
      RemainingUrgency.ended => l.customerDashboardSessionEnded,
      RemainingUrgency.endingSoon => l.customerDashboardSessionEndingSoon,
      RemainingUrgency.calm => null,
    };

    final dark = theme.brightness == Brightness.dark;
    // Идущая сессия — единственное, что на экране живёт прямо сейчас, и выглядит она так же:
    // подсвеченная карточка с бегущими цифрами. На исходе оплаченного времени свет меняется
    // на тревожный — игрока не должно выбрасывать из-за компьютера при спокойном экране.
    final signal = alarming ? theme.colorScheme.error : AppPalette.of(context).success;

    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        border: Border.all(color: alarming ? signal : theme.colorScheme.outline),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Color.alphaBlend(
              signal.withValues(alpha: dark ? 0.18 : 0.10),
              theme.colorScheme.surface,
            ),
            theme.colorScheme.surface,
          ],
        ),
        boxShadow: dark ? AppTheme.accentGlow(signal) : null,
      ),
      child: Padding(
        padding: const EdgeInsets.all(Space.s5),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                _Pulse(
                  color: signal,
                  label: fixed ? l.customerDashboardSessionRemaining : l.commonPlayerSessionActive,
                ),
                // Место — опознавательный знак сессии, поэтому набрано как ярлык, а не строкой
                // в общем ряду: игрок ищет его глазами, когда возвращается к экрану.
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s1),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.onSurface.withValues(alpha: AppTheme.faintTintAlpha),
                    borderRadius: BorderRadius.circular(AppTheme.radiusPill),
                  ),
                  child: Text(session.seatName, style: theme.textTheme.labelLarge),
                ),
              ],
            ),
            const SizedBox(height: Space.s3),
            // Читалке отдаётся подпись со смыслом, а само поле цифр скрыто: иначе она
            // проговаривает время каждую секунду и перебивает всё остальное.
            Semantics(
              label: [
                fixed ? l.a11ySessionRemaining : l.a11ySessionElapsed,
                clock,
                ?warning,
              ].join(' '),
              child: ExcludeSemantics(
                child: Text(
                  clock,
                  style: theme.textTheme.displaySmall?.copyWith(
                    color: alarming ? theme.colorScheme.error : null,
                  ),
                ),
              ),
            ),
            if (warning != null)
              Padding(
                padding: const EdgeInsets.only(top: Space.s1),
                child: Text(
                  warning,
                  style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.error),
                ),
              ),
            // По какой цене идёт счёт и где человек сидит. Одной строкой и приглушённо: это
            // справка, а не то, ради чего смотрят на карточку, — но без неё растущая сумма
            // остаётся числом, которое нечем проверить.
            ...(() {
              final parts = [
                ?session.tariffName,
                if (session.pricePerHourMinorUnits != null)
                  l.commonPlayerPerHour(
                    formatMoney(
                      session.pricePerHourMinorUnits!,
                      session.currencyCode,
                      locale: context.languageCode,
                    ),
                  ),
                ?session.zoneName,
              ];
              if (parts.isEmpty) return const <Widget>[];
              return [
                Padding(
                  padding: const EdgeInsets.only(top: Space.s2),
                  child: Text(
                    parts.join(' · '),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              ];
            })(),
            // Оплаченная наперёд сессия не набегает по секундам — бегущая стоимость только
            // у открытой.
            if (!fixed && session.accruedCostMinorUnits != null)
              Padding(
                padding: const EdgeInsets.only(top: Space.s1),
                child: Text(
                  '≈ ${formatMoney(session.accruedCostMinorUnits!, session.currencyCode, locale: context.languageCode)} '
                  '${l.customerDashboardAccrued}',
                  style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.primary),
                ),
              ),
            // Продление стоит в карточке сессии, а не в отдельном разделе: его нажимают ровно в
            // тот момент, когда смотрят на убегающие цифры. Бар — второе действие, «закончить» —
            // третье и тише остальных: уйти можно в любой момент, а главное на этой карточке —
            // «остаться подольше».
            // Кому продлевает не приложение, тому кнопка не нужна: она вела в лист с отказом.
            if (fixed && session.extendUnavailableReason != null)
              Padding(
                padding: const EdgeInsets.only(top: Space.s3),
                child: Text(
                  switch (session.extendUnavailableReason) {
                    PlayerOfferUnavailableReasonNames.packageSession =>
                      l.customerSessionExtendUnavailablePackage,
                    PlayerOfferUnavailableReasonNames.lockedByStaff => l.commonPlayerLockedByStaff,
                    _ => l.commonPlayerExtendByAdmin,
                  },
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
            if (canExtend || widget.onOrder != null || widget.onEnd != null) ...[
              const SizedBox(height: Space.s4),
              ActionStack(
                primary: canExtend
                    ? AppAction(
                        l.customerSessionExtendAction,
                        widget.onExtend,
                        icon: Icons.more_time,
                      )
                    : null,
                secondary: widget.onOrder != null
                    ? AppAction(
                        l.customerActionsOrder,
                        widget.onOrder,
                        icon: Icons.local_cafe_outlined,
                      )
                    : null,
                tertiary: widget.onEnd != null
                    ? AppAction(l.customerSessionEndAction, widget.onEnd, icon: Icons.logout)
                    : null,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Подпись состояния со светящейся точкой — знак того, что цифры рядом живые.
///
/// Точка НЕ мигает намеренно: бесконечная анимация никогда не даёт дереву успокоиться, и
/// `pumpAndSettle` виснет в каждом тесте, где на экране есть сессия. Секунды на часах и так
/// тикают — движения на экране достаточно.
class _Pulse extends StatelessWidget {
  const _Pulse({required this.color, required this.label});

  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            boxShadow: [BoxShadow(color: color, blurRadius: 10)],
          ),
        ),
        const SizedBox(width: Space.s2),
        Text(
          label,
          style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
      ],
    );
  }
}
