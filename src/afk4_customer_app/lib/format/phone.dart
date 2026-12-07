/// Телефон для чтения: «+992 93 738 00 70». Порт `displayPhone` из `@afk4/formatting`, на тех же
/// примерах (test/phone_test.dart): сервер хранит цифры подряд, а двенадцать цифр без пробелов не
/// прочесть и не продиктовать. Номер другой страны или неполный показывается как пришёл:
/// группировать его по нашей маске значит исказить.
String displayPhone(String value) {
  final digits = value.replaceAll(RegExp(r'\D'), '');
  if (digits.length != 12 || !digits.startsWith('992')) return value;
  final local = digits.substring(3);
  return '+992 ${local.substring(0, 2)} ${local.substring(2, 5)} ${local.substring(5, 7)} ${local.substring(7, 9)}';
}
