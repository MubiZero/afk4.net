import 'dart:async';

import '../l10n/app_localizations.dart';

/// Отсчёт до следующей SMS с кодом: вход и подтверждение номера ждут одинаково.
///
/// Молчаливо выключенная кнопка «прислать заново» выглядит как поломка, а без отсчёта она
/// ловила 429 на ровном месте. Сколько ждать, говорит сервер; отсчёт только показывает это.
class ResendCountdown {
  ResendCountdown(this._onTick);

  /// Перерисовать экран: обычно `() => setState(() {})`.
  final void Function() _onTick;

  Timer? _timer;
  int _secondsLeft = 0;

  bool get waiting => _secondsLeft > 0;

  String label(L l) => waiting ? l.customerPhoneResendIn('$_secondsLeft') : l.customerPhoneResend;

  void start(int seconds) {
    _timer?.cancel();
    _secondsLeft = seconds;
    _onTick();
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      _secondsLeft -= 1;
      if (_secondsLeft <= 0) timer.cancel();
      _onTick();
    });
  }

  void dispose() => _timer?.cancel();
}
