import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/format/phone.dart';
import 'package:afk4_customer_app/phone/phone_field.dart';

void main() {
  // Те же примеры, что в packages/formatting/src/index.test.ts: приложение и веб показывают номер
  // одинаково.
  test('для чтения номер делится на группы, а чужой или неполный остаётся как есть', () {
    expect(displayPhone('+992930000010'), '+992 93 000 00 10');
    expect(displayPhone('992937380070'), '+992 93 738 00 70');
    expect(displayPhone('+7 916 000-00-00'), '+7 916 000-00-00');
    expect(displayPhone('93738'), '93738');
  });

  // Те же правила, что у `formatLocal` веб-кита.
  test('набранный номер делится на группы, а код страны не удваивается', () {
    expect(formatLocalPhone('937380070'), '93 738 00 70');
    expect(formatLocalPhone('+992 93 738 00 70'), '93 738 00 70');
    expect(formatLocalPhone('9373'), '93 73');
    expect(phoneNumberFrom('93 738 00 70'), '+992937380070');
    expect(phoneNumberFrom('93 738'), isNull);
  });

  // Вставленный «+7…» раньше обрезался в чужой «+992…», и SMS уходила постороннему.
  test('номер другой страны не обрезается в таджикский', () {
    expect(formatLocalPhone('+7 916 123-45-67'), '+79161234567');
    expect(phoneNumberFrom('+79161234567'), '+79161234567');
    expect(phoneNumberFrom('+998 90 123 45 67'), '+998901234567');
    expect(phoneNumberFrom('+7 916'), isNull);
    expect(phoneNumberFrom('89161234567'), isNull);
    // Свой код, набранный с плюсом, по-прежнему не удваивается.
    expect(formatLocalPhone('+992 93 738 00 70'), '93 738 00 70');
  });
}
