import 'package:flutter/widgets.dart';

extension LocaleContext on BuildContext {
  /// Язык интерфейса, как его ждут `formatMoney`, `formatDateTime` и прочие форматтеры: «ru», «en», «tg».
  String get languageCode => Localizations.localeOf(this).languageCode;
}
