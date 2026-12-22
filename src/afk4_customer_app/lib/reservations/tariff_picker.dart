import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../shell/group_header.dart';
import '../money/money.dart';
import '../theme/space.dart';

/// Часы тарифа словами: «08:00–16:00», «Пн Вт 08:00–16:00», «Сб Вс». Возвращает null у тарифа без
/// расписания — приписка «круглосуточно» к каждому обычному тарифу только зашумила бы список.
///
/// Здесь не решается, действует ли тариф на выбранное время: у клуба свой часовой пояс, у
/// телефона свой, и в поездке они разные. Ответ даёт сервер при бронировании, а это подпись.
String? tariffScheduleLabel(TariffOptionDto tariff, L l) => tariffWindowLabel(
  l,
  daysMask: tariff.appliesOnDaysMask,
  fromMinute: tariff.appliesFromMinuteOfDay,
  toMinute: tariff.appliesToMinuteOfDay,
);

/// То же по голым полям расписания: им пользуется и витрина клуба до входа, где тариф приходит
/// не выбираемым вариантом, а строкой прайса.
String? tariffWindowLabel(L l, {int? daysMask, int? fromMinute, int? toMinute}) {
  final from = fromMinute;
  final to = toMinute;
  final hours = from != null && to != null && from != to
      ? formatHoursRange(formatMinuteOfDay(from), formatMinuteOfDay(to))
      : null;

  const everyDay = 0;
  const allDays = 0x7F;
  final mask = daysMask;
  // null — сервер вообще не ограничивал тариф днями; 0 и все семь бит — то же самое другими
  // словами. Во всех трёх случаях перечислять дни нечего.
  final days = mask == null || mask == everyDay || mask == allDays
      ? null
      : [
          for (var index = 0; index < 7; index++)
            if (mask & (1 << index) != 0) _dayName(index, l),
        ].join(' ');

  if (hours == null && days == null) return null;
  return [days, hours].whereType<String>().join(' ');
}

String _dayName(int index, L l) => switch (index) {
  0 => l.commonWeekdayShortMon,
  1 => l.commonWeekdayShortTue,
  2 => l.commonWeekdayShortWed,
  3 => l.commonWeekdayShortThu,
  4 => l.commonWeekdayShortFri,
  5 => l.commonWeekdayShortSat,
  _ => l.commonWeekdayShortSun,
};

/// Выбор тарифа и цена брони по нему.
///
/// Цена приходит с сервера, а не считается здесь: минимальное оплачиваемое время и шаг
/// округления живут в биллинге. Приложение, умножающее минуты на цену, показало бы одну сумму,
/// а списалась бы другая — и это худший вид расхождения, какой может быть в деньгах.
class TariffPicker extends StatelessWidget {
  const TariffPicker({
    super.key,
    required this.tariffs,
    required this.selectedId,
    required this.quote,
    required this.quoting,
    required this.problem,
    required this.onSelected,
  });

  final List<TariffOptionDto> tariffs;
  final String? selectedId;

  /// Посчитанная сервером стоимость. null — время ещё не выбрано или расчёт не удался.
  final ReservationQuoteDto? quote;
  final bool quoting;

  /// Что пошло не так с расчётом: тариф сняли с публикации или сервер не ответил.
  final String? problem;

  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    // Клуб не завёл прайс — это нормальная жизнь маленького клуба, а не поломка. Бронь
    // остаётся возможной, просто считают её на стойке.
    if (tariffs.isEmpty) {
      return Text(
        l.customerReservationsTariffNone,
        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        GroupHeader(l.commonPlayerTariff),
        Wrap(
          spacing: Space.s2,
          runSpacing: Space.s2,
          children: [
            for (final tariff in tariffs)
              ChoiceChip(
                // Часы стоят рядом с названием: клуб с «Утренним» и «Вечерним» различает их
                // временем, и игрок должен видеть его до отказа, а не после.
                label: Text(switch (tariffScheduleLabel(tariff, l)) {
                  final String schedule => '${tariff.name} · $schedule',
                  null => tariff.name,
                }),
                selected: tariff.tariffVersionId == selectedId,
                onSelected: (_) => onSelected(tariff.tariffVersionId),
              ),
          ],
        ),
        const SizedBox(height: Space.s2),
        if (problem != null)
          Text(problem!, style: TextStyle(color: theme.colorScheme.error))
        else if (quoting)
          Text(
            l.customerReservationsTariffHint,
            style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          )
        else if (quote != null) ...[
          Text(
            l.customerReservationsPrice(
              formatMoney(quote!.amountMinorUnits, quote!.currencyCode, locale: locale),
            ),
            style: theme.textTheme.titleMedium?.copyWith(color: theme.colorScheme.primary),
          ),
          // Минимум тарифа объясняется до подтверждения: час брони на тарифе с минимумом в два
          // часа стоит два часа, и узнавать это из чека — худший момент.
          if (quote!.hasMinimum)
            Text(
              l.customerReservationsPriceMinimum(formatDurationMinutes(l, quote!.billableMinutes)),
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          // Деньги замораживаются в момент брони. Молча уменьшить баланс значит получить
          // вопрос «куда делись деньги» вместо понятной брони.
          Text(
            l.customerReservationsHoldNote,
            style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
        ] else
          Text(
            l.customerReservationsTariffHint,
            style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
      ],
    );
  }
}
