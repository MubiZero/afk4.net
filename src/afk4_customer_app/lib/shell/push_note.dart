import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import 'top_banner.dart';
import '../theme/space.dart';

/// Уведомление, пришедшее, пока игрок в приложении.
///
/// Система в этом случае не показывает ничего сама, а выдёргивать человека с экрана, где он
/// что-то делает, нельзя: полоса появляется над разделами, ждёт несколько секунд и уходит.
/// Переход предлагается, только когда есть куда вести, — кнопка в никуда хуже её отсутствия.
class PushNote extends StatelessWidget {
  const PushNote({super.key, required this.text, this.onOpen, required this.onDismiss});

  final String text;
  final VoidCallback? onOpen;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return TopBanner(
      color: theme.colorScheme.secondaryContainer,
      foreground: theme.colorScheme.onSecondaryContainer,
      icon: Icons.notifications_active_outlined,
      padding: const EdgeInsets.fromLTRB(Space.s5, Space.s3, Space.s2, Space.s3),
      content: Text(
        text,
        style: theme.textTheme.bodyMedium
            ?.copyWith(color: theme.colorScheme.onSecondaryContainer),
      ),
      actions: [
        if (onOpen != null)
          TextButton(
            onPressed: onOpen,
            // Полоса залита подсветкой акцента, и сам акцент на ней не читается: в
            // светлой теме фирменный зелёный давал 3,9:1. Текст на подложке — её пара.
            style: TextButton.styleFrom(
              foregroundColor: theme.colorScheme.onSecondaryContainer,
            ),
            child: Text(L.of(context).customerPushOpen),
          ),
        IconButton(
          onPressed: onDismiss,
          icon: const Icon(Icons.close, size: IconSize.md),
          color: theme.colorScheme.onSecondaryContainer,
          tooltip: MaterialLocalizations.of(context).closeButtonTooltip,
        ),
      ],
    );
  }
}
