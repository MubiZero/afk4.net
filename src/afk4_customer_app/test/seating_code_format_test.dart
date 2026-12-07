import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/api/seating_code_format.dart';

void main() {
  test('длина совпадает с той, что проверяет сервер', () {
    final source = File('../AFK4.Shared.Contracts/Devices/SeatingCodeFormat.cs').readAsStringSync();
    final match = RegExp(r'public const int Length\s*=\s*(\d+)').firstMatch(source);

    expect(match, isNotNull);
    expect(int.parse(match!.group(1)!), SeatingCodeFormat.length);
  });

  // Те же примеры, что в tests/AFK4.Shared.Contracts.Tests/SeatingCodeFormatTests.cs.
  test('чистит набранное так же, как сервер', () {
    expect(SeatingCode.normalize('482913'), '482913');
    expect(SeatingCode.normalize('482 913'), '482913');
    expect(SeatingCode.normalize(' 482-913 '), '482913');
    expect(SeatingCode.normalize('٤٨٢٩١٣'), '');
  });

  test('код — ровно шесть цифр после очистки', () {
    expect(SeatingCode.parseTyped('123 456'), '123456');
    expect(SeatingCode.parseTyped('12345'), isNull);
    expect(SeatingCode.parseTyped('1234567'), isNull);
    expect(SeatingCode.parseTyped(''), isNull);
  });
}
