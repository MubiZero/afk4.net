import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/pin_policy.dart';

void main() {
  test('принимает шесть цифр и отвергает всё остальное', () {
    expect(PinPolicy.isWellFormed('123456'), isTrue);
    expect(PinPolicy.isWellFormed('12345'), isFalse);
    expect(PinPolicy.isWellFormed('1234567'), isFalse);
    expect(PinPolicy.isWellFormed('12345a'), isFalse);
    expect(PinPolicy.isWellFormed('1234 6'), isFalse);
    expect(PinPolicy.isWellFormed(''), isFalse);
    expect(PinPolicy.isWellFormed('٦٦٦٦٦٦'), isFalse);
  });
}
