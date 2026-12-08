import 'package:intl/intl.dart';

import '../api/contracts.dart';

/// Деньги на сервере — целое число минорных единиц (дирамы, копейки). Здесь перевод в
/// мажорные единицы, которые видит и вводит человек. Порт пакета `@afk4/money`: расходиться
/// им нельзя, иначе одна и та же сумма читается по-разному в вебе и в приложении. Одинаковость
/// стережёт `packages/money/test-vectors.json`, который читают оба набора тестов.
double minorToMajor(int minorUnits) => minorUnits / 100;

/// Обратный перевод с округлением до минорной единицы. Прибавка epsilon — чтобы 1.005,
/// который в IEEE-754 лежит чуть ниже, округлялся вверх, как ждёт человек. Та же `Number.EPSILON`,
/// что у `majorToMinor` в `@afk4/money`: на краях полудирама порты обязаны давать одно и то же.
const double _epsilon = 2.220446049250313e-16;

int majorToMinor(double major) => ((major + _epsilon) * 100).round();

/// Сумма из поля ввода → целые минорные единицы или `null`, если это не сумма. Правила те же, что у
/// `parseMoneyInput` в `@afk4/money` (одни тест-векторы): любые пробелы разделяют тысячи, дробь после
/// запятой или точки не длиннее двух цифр, остальное только цифры, минус не принимается.
int? parseMoneyInput(String text) {
  final match = RegExp(r'^(\d+)(?:[.,](\d{1,2}))?$').firstMatch(text.replaceAll(RegExp(r'\s'), ''));
  if (match == null) return null;
  final whole = int.tryParse(match.group(1)!);
  if (whole == null) return null;
  return whole * 100 + int.parse((match.group(2) ?? '').padRight(2, '0'));
}

/// Валюта, когда клуб её не назвал. Та же, что подставляет сервер (`PlayerTopUpIntentRequest`:
/// CurrencyCode по умолчанию TJS): клубы платформы в Таджикистане.
const String defaultCurrencyCode = 'TJS';

/// Короткие знаки валют вместо ISO-кодов: «120 с.» читается, «120 TJS» — это жаргон.
/// Незнакомая валюта показывается своим кодом.
const Map<String, String> currencySymbols = {'TJS': 'с.', 'USD': r'$', 'EUR': '€', 'RUB': '₽'};

String currencySymbol(String currencyCode) =>
    currencySymbols[currencyCode.toUpperCase()] ?? currencyCode;

/// Сумма для показа: «12 с.», «12,5 с.», «1 200 с.». Целые суммы без дробной части, остальные до двух
/// знаков, разряды и разделитель по языку интерфейса, знак валюты после числа, настоящий минус
/// вместо дефиса. Правило и примеры общие с `formatMoney` в `@afk4/money`: одна сумма на телефоне,
/// на ПК игрока и у стойки пишется одинаково.
String formatMoney(int minorUnits, String currencyCode, {required String locale}) {
  final amount = NumberFormat('#,##0.##', numberLocale(locale)).format(minorToMajor(minorUnits));
  return '${amount.replaceAll('-', '\u2212')} ${currencySymbol(currencyCode)}';
}

/// Сумма из ответа сервера, готовая к показу: `price.format(locale)` вместо трёх аргументов
/// `formatMoney`, в которых легко перепутать валюту с чужой суммы.
extension MoneyDtoText on MoneyDto {
  String format(String locale) => formatMoney(minorUnits, currencyCode, locale: locale);
}

/// `intl` не знает таджикского и на нём не форматирует, а падает с ошибкой. Откат тот же,
/// что у системных строк Flutter, — русский: аудитория та же, разряды и запятая совпадают.
/// Без этого приложение роняло бы каждую сумму, показанную на таджикском.
String numberLocale(String locale) =>
    Intl.verifiedLocale(locale, NumberFormat.localeExists, onFailure: (_) => 'ru')!;

/// Дробное число для показа по языку интерфейса: «4,5», на английском «4.5». [pattern] — шаблон
/// `intl`: '0.0' держит один знак всегда, '0.#' показывает дробь, только когда она есть.
String formatDecimal(num value, String locale, {String pattern = '0.0'}) =>
    NumberFormat(pattern, numberLocale(locale)).format(value);
