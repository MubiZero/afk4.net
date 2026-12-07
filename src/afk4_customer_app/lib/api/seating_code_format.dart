/// Код посадки с монитора ПК: шесть цифр, набранное чистится от всего, кроме ASCII-цифр.
///
/// Правило живёт на сервере (`SeatingCodeFormat` в `Devices/SeatingCodeFormat.cs`); здесь оно
/// продублировано, потому что генератор контрактов переносит записи, а не статические классы.
/// Совпадение длины сторожит `test/seating_code_format_test.dart`. Без этого приложение требовало
/// «ровно шесть цифр подряд» и отвергало вставленный «123 456», который сервер принял бы.
class SeatingCodeFormat {
  const SeatingCodeFormat._();

  static const int length = 6;

  /// Только ASCII-цифры из набранного: так чистит сервер, так же должен и клиент.
  static String normalize(String typed) =>
      String.fromCharCodes(typed.codeUnits.where((unit) => unit >= 0x30 && unit <= 0x39));

  /// Набранное — код, если после очистки осталось ровно [length] цифр.
  static String? parseTyped(String typed) {
    final code = normalize(typed);
    return code.length == length ? code : null;
  }
}
