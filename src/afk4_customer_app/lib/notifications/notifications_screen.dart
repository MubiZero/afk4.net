import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../push/push_notification.dart';
import '../shell/app_scaffold.dart';
import '../shell/load_failure.dart';
import '../shell/empty_state.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';

/// Что клуб присылал этому человеку.
///
/// До этого экрана пуш был единственным способом узнать о событии, и пропущенный пуш —
/// выключенные уведомления, переустановленное приложение, мёртвый токен — прочитать было негде.
/// Поэтому в списке есть и то, что до телефона не доехало: именно в этом и была дыра.
///
/// Прочитанным список помечается при открытии, а не по одному сообщению: его читают целиком.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key, required this.api, this.onRead, this.onOpenDestination});

  final PlayerApiClient api;

  /// Список открыли и прочитали — экрану выше пора убрать значок непрочитанного.
  final VoidCallback? onRead;

  /// Тот же переход, что уводил бы нажатие на живой пуш. null — список открыт без оболочки
  /// (тесты): строки тогда просто нечего нажимать.
  final void Function(PushDestination destination)? onOpenDestination;

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

enum _Load { loading, ready, failed }

class _NotificationsScreenState extends State<NotificationsScreen> {
  _Load _state = _Load.loading;
  Object? _failure;
  List<PlayerNotificationDto> _items = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _state = _Load.loading);
    try {
      final feed = await widget.api.getNotifications();
      if (!mounted) return;
      setState(() {
        _items = feed.notifications;
        _state = _Load.ready;
      });
      // Отметка ставится после показа, а не вместо него: упавшая отметка не должна прятать
      // список, который уже загрузился.
      try {
        await widget.api.markNotificationsRead();
        widget.onRead?.call();
      } on PlayerApiException {
        // Не отметилось — значит в следующий раз откроется с тем же непрочитанным. Это лучше,
        // чем ошибка поверх прочитанного списка.
      }
    } on PlayerApiException catch (error) {
      if (mounted) {
        setState(() {
          _failure = error;
          _state = _Load.failed;
        });
      }
    }
  }

  IconData _icon(String templateKey) => switch (templateKey) {
    NotificationTemplateKeys.playerBalanceToppedUp => Icons.account_balance_wallet_outlined,
    NotificationTemplateKeys.playerOrderReady => Icons.restaurant_outlined,
    NotificationTemplateKeys.playerReservationSoon ||
    NotificationTemplateKeys.playerReservationConfirmed ||
    NotificationTemplateKeys.playerReservationRejected => Icons.event_outlined,
    NotificationTemplateKeys.playerReviewReplied => Icons.rate_review_outlined,
    NotificationTemplateKeys.playerSessionEnding => Icons.timer_outlined,
    NotificationTemplateKeys.playerBirthdayGift => Icons.cake_outlined,
    _ => Icons.notifications_outlined,
  };

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    return Scaffold(
      body: CustomScrollView(
        slivers: [
          appHeader(context, title: l.customerNotificationsTitle, compact: true),
          if (_state == _Load.loading)
            SliverToBoxAdapter(child: ListSkeleton(rows: 4, label: l.customerCommonLoading))
          else if (_state == _Load.failed)
            SliverFillRemaining(
              child: LoadFailure.fromError(
                _failure,
                message: l.customerNotificationsError,
                onRetry: _load,
              ),
            )
          else if (_items.isEmpty)
            SliverFillRemaining(
              child: EmptyState(
                icon: Icons.notifications_none_outlined,
                title: l.customerNotificationsEmpty,
              ),
            )
          else
            SliverList.separated(
              itemCount: _items.length,
              separatorBuilder: (_, _) => const Divider(height: 1),
              itemBuilder: (_, index) {
                final item = _items[index];
                // То же сопоставление, что уводит нажатие на живой пуш: строка истории ведёт
                // туда же, куда вело бы то же событие, придя уведомлением прямо сейчас.
                final destination = pushDestinationFor(item.templateKey);
                return ListTile(
                  leading: Icon(_icon(item.templateKey)),
                  title: Text(
                    item.subject,
                    style: item.isUnread
                        ? const TextStyle(fontWeight: AppTheme.emphasisWeight)
                        : null,
                  ),
                  subtitle: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(item.body),
                      const SizedBox(height: Space.s1),
                      Text(
                        formatDateTime(l, item.createdAtUtc, locale),
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                  onTap: destination == null || widget.onOpenDestination == null
                      ? null
                      : () {
                          Navigator.of(context).pop();
                          widget.onOpenDestination!(destination);
                        },
                );
              },
            ),
        ],
      ),
    );
  }
}
