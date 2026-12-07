import 'contracts.dart';

/// Код посадки с монитора ПК: шесть цифр, набранное чистится от всего, кроме ASCII-цифр.
///
/// Правило живёт на сервере (`SeatingCodeFormat` в `Devices/SeatingCodeFormat.cs`), длина приезжает
/// оттуда через генератор контрактов, а чистка повторяет серверную. Без этого приложение требовало
/// «ровно шесть цифр подряд» и отвергало вставленный «123 456», который сервер принял бы.
class SeatingCode {
  const SeatingCode._();

  /// Только ASCII-цифры из набранного: так чистит сервер, так же должен и клиент.
  static String normalize(String typed) =>
      String.fromCharCodes(typed.codeUnits.where((unit) => unit >= 0x30 && unit <= 0x39));

  /// Набранное — код, если после очистки осталось ровно [SeatingCodeFormat.length] цифр.
  static String? parseTyped(String typed) {
    final code = normalize(typed);
    return code.length == SeatingCodeFormat.length ? code : null;
  }
}
