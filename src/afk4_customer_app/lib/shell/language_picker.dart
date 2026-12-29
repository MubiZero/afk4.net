import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../api/contracts.dart';

/// Выбор языка — один для входа и профиля. Языки названы сами собой («Тоҷикӣ», а не
/// «Таджикский»): свой язык ищет и тот, кто нынешнего не читает. Без галочки: с ней на узком
/// телефоне названия рвались посреди слова.
class LanguagePicker extends StatelessWidget {
  const LanguagePicker({super.key, required this.selected, required this.onSelected});

  final String selected;

  /// null — выбор сейчас не принимается.
  final ValueChanged<String>? onSelected;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final onSelected = this.onSelected;

    return SegmentedButton<String>(
      showSelectedIcon: false,
      segments: [
        ButtonSegment(value: SupportedLocales.russian, label: Text(l.customerProfileLangRu)),
        ButtonSegment(value: SupportedLocales.tajik, label: Text(l.customerProfileLangTg)),
        ButtonSegment(value: SupportedLocales.english, label: Text(l.customerProfileLangEn)),
      ],
      selected: {selected},
      onSelectionChanged: onSelected == null ? null : (value) => onSelected(value.first),
    );
  }
}
