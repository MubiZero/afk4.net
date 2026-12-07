import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/format/phone.dart';

void main() {
  // Те же примеры, что в packages/formatting/src/index.test.ts: приложение и веб показывают номер
  // одинаково.
  test('для чтения номер делится на группы, а чужой или неполный остаётся как есть', () {
    expect(displayPhone('+992930000010'), '+992 93 000 00 10');
    expect(displayPhone('992937380070'), '+992 93 738 00 70');
    expect(displayPhone('+7 916 000-00-00'), '+7 916 000-00-00');
    expect(displayPhone('93738'), '93738');
  });
}
