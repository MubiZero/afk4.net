import 'dart:async';

/// Опрос сервера, пока экран ждёт чужого решения: кухня несёт заказ, ПК забирает вход, банк
/// подтверждает оплату.
///
/// [limit] — сколько ждать вообще. После него [timedOut] true, и экран сам говорит человеку,
/// что ждать дальше незачем: вечный спиннер хуже честного «не дождались».
class Poll {
  Poll({required this.every, this.limit});

  final Duration every;
  final Duration? limit;

  Timer? _timer;
  DateTime? _deadline;

  bool get timedOut => _deadline != null && DateTime.now().isAfter(_deadline!);

  void start(void Function() tick) {
    stop();
    if (limit case final limit?) _deadline = DateTime.now().add(limit);
    _timer = Timer.periodic(every, (_) => tick());
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
    _deadline = null;
  }
}
