import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';

/// Насколько вперёд календарь брони даёт выбрать день. Сервер дальних броней не запрещает; год —
/// граница здравого смысла, чтобы листать было куда, но не до бесконечности.
const Duration bookingHorizon = Duration(days: 365);

/// Выбор даты и времени одним нажатием: сначала день, следом час.
///
/// На телефоне это системные диалоги, а не поле ввода: набирать дату руками неудобно и
/// легко ошибиться форматом. Прошедшие дни недоступны — бронь на вчера смысла не имеет.
class DateTimeField extends StatelessWidget {
  const DateTimeField({
    super.key,
    required this.label,
    required this.value,
    required this.firstAllowed,
    required this.onChanged,
    this.suggest,
  });

  final String label;
  final DateTime? value;

  /// Раньше этого момента выбирать нечего.
  final DateTime firstAllowed;
  final ValueChanged<DateTime> onChanged;

  /// Поправить предлагаемое время: например, не предлагать час, когда клуб закрыт.
  final DateTime Function(DateTime)? suggest;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;
    final chosen = value;

    return InkWell(
      onTap: () => _pick(context),
      child: InputDecorator(
        decoration: InputDecoration(labelText: label),
        child: Text(
          chosen == null ? l.customerReservationsNotChosen : formatDateTime(l, chosen, locale),
          style: theme.textTheme.bodyLarge,
        ),
      ),
    );
  }

  /// Что предложить, когда игрок ещё ничего не выбрал: ближайший целый час, а не текущую
  /// минуту. Бронь «начиная прямо сейчас» сервер всё равно не примет — предлагать её значит
  /// готовить отказ.
  DateTime get _suggested {
    final rounded = DateTime(
      firstAllowed.year,
      firstAllowed.month,
      firstAllowed.day,
      firstAllowed.hour,
    );
    final next = rounded.add(const Duration(hours: 1));
    return suggest?.call(next) ?? next;
  }

  Future<void> _pick(BuildContext context) async {
    final initial = value ?? _suggested;
    final day = await showDatePicker(
      context: context,
      initialDate: initial.isBefore(firstAllowed) ? firstAllowed : initial,
      firstDate: DateTime(firstAllowed.year, firstAllowed.month, firstAllowed.day),
      lastDate: firstAllowed.add(bookingHorizon),
    );
    if (day == null || !context.mounted) return;

    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(initial),
    );
    if (time == null) return;

    onChanged(DateTime(day.year, day.month, day.day, time.hour, time.minute));
  }
}
