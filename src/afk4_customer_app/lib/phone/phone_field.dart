import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_localizations.dart';

/// Код страны пришит слева и в поле не набирается.
const String phonePrefix = '+992';

/// Номер, набранный или вставленный с «+» и не нашим кодом: он идёт как есть, без префикса и обрезки,
/// иначе «+7 900…» стало бы чужим таджикским номером и SMS ушла бы постороннему. Голые одиннадцать и
/// больше цифр — тоже не наш номер.
bool isForeignPhone(String value) {
  final digits = value.replaceAll(RegExp(r'\D'), '');
  if (digits.startsWith('992')) return false;
  // «+9» и «+99» ещё могут оказаться нашим кодом, но пока это набираемый код, а не местные цифры.
  return value.trimLeft().startsWith('+') || digits.length > 10;
}

/// Девять местных цифр из набранного или вставленного: номер с кодом страны его не удваивает.
/// Порт `localPhoneDigits` из `@afk4/formatting`.
String localPhoneDigits(String value) {
  var digits = value.replaceAll(RegExp(r'\D'), '');
  if (digits.startsWith('992')) digits = digits.substring(3);
  return digits.length > 9 ? digits.substring(0, 9) : digits;
}

/// Маска «93 738 00 70» (2-3-2-2), та же, что на ПК клуба.
String formatLocalPhone(String value) {
  if (isForeignPhone(value)) {
    final digits = value.replaceAll(RegExp(r'\D'), '');
    final kept = digits.length > 15 ? digits.substring(0, 15) : digits;
    return value.trimLeft().startsWith('+') ? '+$kept' : kept;
  }
  final local = localPhoneDigits(value);
  return [
    for (final (from, to) in const [(0, 2), (2, 5), (5, 7), (7, 9)])
      if (local.length > from) local.substring(from, local.length < to ? local.length : to),
  ].join(' ');
}

/// Номер для сервера. null — набран не целиком.
String? phoneNumberFrom(String value) {
  if (isForeignPhone(value)) {
    final digits = value.replaceAll(RegExp(r'\D'), '');
    // Без «+» такой номер неоднозначен: чей это код, гадать нельзя.
    final ok = value.trimLeft().startsWith('+') && digits.length >= 11 && digits.length <= 15;
    return ok ? '+$digits' : null;
  }
  final local = localPhoneDigits(value);
  return local.length == 9 ? '$phonePrefix$local' : null;
}

/// Почему номер не принят.
String phoneProblem(L l, String value) =>
    isForeignPhone(value) ? l.customerPhoneErrForeignPhone : l.customerPhoneErrInvalidPhone;

/// Поле телефона по образцу `PhoneField` веб-кита: префикс слева, номер группами.
class PhoneField extends StatelessWidget {
  const PhoneField({
    super.key,
    required this.controller,
    required this.label,
    this.helperText,
    this.enabled = true,
    this.autofocus = false,
    this.onSubmitted,
  });

  final TextEditingController controller;
  final String label;
  final String? helperText;
  final bool enabled;
  final bool autofocus;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<TextEditingValue>(
      valueListenable: controller,
      builder: (context, value, _) => _field(isForeignPhone(value.text)),
    );
  }

  Widget _field(bool foreign) {
    return TextField(
      controller: controller,
      enabled: enabled,
      autofocus: autofocus,
      keyboardType: TextInputType.phone,
      autofillHints: const [AutofillHints.telephoneNumber],
      inputFormatters: [_PhoneMask()],
      decoration: InputDecoration(
        labelText: label,
        helperText: helperText,
        helperMaxLines: 3,
        // Свой код страны набран — пришитый не нужен.
        prefixText: foreign ? null : '$phonePrefix ',
        // Префикс виден и в пустом поле: набирать ли 992, не гадают.
        floatingLabelBehavior: FloatingLabelBehavior.always,
      ),
      onSubmitted: onSubmitted,
    );
  }
}

class _PhoneMask extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) {
    final text = formatLocalPhone(newValue.text);
    // Курсор остаётся после тех же цифр: правка середины номера не уносит его в конец.
    final end = newValue.selection.end;
    if (isForeignPhone(text)) {
      return TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(
          offset: end < 0 || end > text.length ? text.length : end,
        ),
      );
    }
    var digits = end < 0 ? 9 : localPhoneDigits(newValue.text.substring(0, end)).length;
    var offset = 0;
    while (offset < text.length && digits > 0) {
      if (text[offset] != ' ') digits--;
      offset++;
    }
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: offset),
    );
  }
}
