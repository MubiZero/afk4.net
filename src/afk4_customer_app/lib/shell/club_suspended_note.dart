import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import 'top_banner.dart';

/// Клуб приостановлен: смотреть и закончить начатое можно, нового он не примет. Сказано до нажатия,
/// а не отказом после заполненной брони.
class ClubSuspendedNote extends StatelessWidget {
  const ClubSuspendedNote({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return TopBanner(
      color: theme.colorScheme.errorContainer,
      foreground: theme.colorScheme.onErrorContainer,
      icon: Icons.pause_circle_outline,
      content: Text(
        L.of(context).customerClubErrSuspended,
        style: theme.textTheme.titleSmall?.copyWith(color: theme.colorScheme.onErrorContainer),
      ),
    );
  }
}
