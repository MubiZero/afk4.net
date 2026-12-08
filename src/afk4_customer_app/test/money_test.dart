import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/api/contracts.dart';
import 'package:afk4_customer_app/money/money.dart';

/// Общие примеры с `@afk4/money`: те же читает `bun test` в packages/money. Расходятся порты, падают оба.
final _vectors =
    jsonDecode(File('../../packages/money/test-vectors.json').readAsStringSync())
        as Map<String, dynamic>;

List<Map<String, dynamic>> _section(String name) =>
    (_vectors[name] as List).cast<Map<String, dynamic>>();

/// Пробелы-разделители разрядов у разных локалей разные (обычный, неразрывный, узкий) —
/// тест проверяет структуру суммы, а не то, каким именно пробелом её разбил `intl`.
String normalized(String value) => value.replaceAll(RegExp(r'\s'), ' ');

void main() {
  test('минорные единицы переводятся в мажорные и обратно', () {
    expect(minorToMajor(12345), 123.45);
    for (final v in _section('majorToMinor')) {
      expect(majorToMinor((v['major'] as num).toDouble()), v['expected'], reason: '${v['major']}');
    }
  });

  test('валюта показывается знаком, а незнакомая — своим кодом', () {
    expect(currencySymbol('TJS'), 'с.');
    expect(currencySymbol('usd'), r'$');
    expect(currencySymbol('GBP'), 'GBP');
  });

  // Целые суммы без копеек, настоящий минус: так пишет `formatMoney` из `@afk4/money`.
  test('сумма показывается так же, как в вебе', () {
    for (final v in _section('formatMoney')) {
      expect(
        normalized(
          formatMoney(v['minor'] as int, v['currency'] as String, locale: v['locale'] as String),
        ),
        v['expected'],
        reason: '${v['minor']} ${v['currency']} ${v['locale']}',
      );
    }
  });

  // `intl` не знает таджикского: без отката приложение падало бы на каждой сумме,
  // показанной на этом языке, — а это весь кошелёк.
  test('таджикская локаль не роняет форматирование, а считается русской', () {
    expect(formatMoney(120050, 'TJS', locale: 'tg'), formatMoney(120050, 'TJS', locale: 'ru'));
    expect(numberLocale('tg'), 'ru');
    expect(numberLocale('en'), 'en');
  });

  test('сумма из поля ввода разбирается по общим правилам', () {
    for (final v in _section('parseMoneyInput')) {
      expect(parseMoneyInput(v['text'] as String), v['expected'], reason: '«${v['text']}»');
    }
  });

  test('дробное число пишется по языку, таджикский как русский', () {
    expect(formatDecimal(4.5, 'ru'), '4,5');
    expect(formatDecimal(4, 'tg'), '4,0');
    expect(formatDecimal(3.25, 'en'), '3.3');
    expect(formatDecimal(5, 'ru', pattern: '0.#'), '5');
  });

  test('сумма из ответа сервера форматируется так же, как по частям', () {
    const price = MoneyDto(currencyCode: 'TJS', minorUnits: 120050);
    expect(price.format('ru'), formatMoney(120050, 'TJS', locale: 'ru'));
    expect(price.format('en'), formatMoney(120050, 'TJS', locale: 'en'));
  });
}
