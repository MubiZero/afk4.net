import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../shell/top_banner.dart';
import 'demo_backend.dart';

/// Полоса над приложением в учебной сборке: смотрящий не должен принять выдуманный клуб и
/// выдуманные деньги за настоящие, а код входа ему нужен сразу, без поиска.
class DemoBanner extends StatelessWidget {
  const DemoBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return TopBanner(
      color: scheme.secondaryContainer,
      foreground: scheme.onSecondaryContainer,
      icon: Icons.school_outlined,
      content: Text(
        L.of(context).customerDemoBanner(DemoBackend.smsCode),
        style: TextStyle(color: scheme.onSecondaryContainer),
      ),
    );
  }
}
