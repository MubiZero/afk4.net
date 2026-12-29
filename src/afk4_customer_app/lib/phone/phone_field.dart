import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Код страны пришит слева и в поле не набирается.
const String phonePrefix = '+992';

/// Девять местных цифр из набранного или вставленного: номер с кодом страны его не удваивает.
/// Порт `localPhoneDigits` из `@afk4/formatting`.
String localPhoneDigits(String value) {
  var digits = value.replaceAll(RegExp(r'\D'), '');
  if (digits.startsWith('992')) digits = digits.substring(3);
  return digits.length > 9 ? digits.substring(0, 9) : digits;
}

/// Маска «93 738 00 70» (2-3-2-2), та же, что на ПК клуба.
String formatLocalPhone(String value) {
  final local = localPhoneDigits(value);
  return [
    for (final (from, to) in const [(0, 2), (2, 5), (5, 7), (7, 9)])
      if (local.length > from) local.substring(from, local.length < to ? local.length : to),
  ].join(' ');
}

/// Номер для сервера. null — набран не целиком.
String? phoneNumberFrom(String value) {
  final local = localPhoneDigits(value);
  return local.length == 9 ? '$phonePrefix$local' : null;
}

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
        prefixText: '$phonePrefix ',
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
