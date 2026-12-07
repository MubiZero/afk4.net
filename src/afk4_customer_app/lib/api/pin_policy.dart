import 'contracts.dart';

/// Форма ПИН-кода — ровно шесть цифр, и это единственное правило входа во всей системе: им
/// садится за ПК гость, им же входят сотрудник клуба, владелец и администратор платформы.
///
/// Правило живёт на сервере (`PinFormat` в `Identity/PinContracts.cs`), длина приезжает оттуда
/// через генератор контрактов.
class PinPolicy {
  const PinPolicy._();

  static const int length = PinFormat.length;

  /// Ровно шесть цифр и ничего кроме — то же, что проверит сервер. Цифры именно ASCII:
  /// арабо-индийские выглядят цифрами, но второй раз на другой раскладке их не набрать.
  static bool isWellFormed(String pin) =>
      pin.length == length &&
      pin.codeUnits.every((unit) => unit >= 0x30 && unit <= 0x39);
}
