import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../organization/branch_choice.dart';
import '../api/idempotency.dart';
import '../shell/actions.dart';
import '../shell/app_sheet.dart';
import '../shell/group_header.dart';
import '../theme/space.dart';
import '../shell/status_badge.dart';
import '../shell/api_error_text.dart';
import '../shell/poll.dart';

/// Чем кончилось пополнение. Заявку на стойку ещё понесёт администратор, а онлайн-оплата
/// закрывается уже зачисленными деньгами — и говорить о них одинаково значит отправить
/// заплатившего человека выяснять к стойке.
enum TopUpOutcome { requested, paid }

/// Тост после листа пополнения: одни и те же слова, откуда бы лист ни открыли.
String topUpOutcomeText(L l, TopUpOutcome outcome) =>
    outcome == TopUpOutcome.paid ? l.customerWalletPaid : l.customerWalletSent;

/// Потолок одной заявки. Нужен не против богатых, а против ввода вроде `1e308`: он
/// превращается в бесконечность, а та уезжает на сервер как `null`.
const int maxTopUpMajor = 1000000;

/// Суммы, которые набирают чаще всего. Набирать их пальцем на телефоне — лишнее трение
/// там, где хватает одного касания.
const List<int> quickTopUpMajor = [50, 100, 200];

/// Пополнение кошелька: онлайн-оплатой из приложения банка или заявкой на стойку.
///
/// Живёт в листе снизу, а не на главной: пополняют раз в неделю, а смотрят на баланс и
/// сессию каждый визит — поле ввода не должно занимать главный экран.
///
/// Онлайн-оплата предлагается, только если клуб её принимает: способы спрашиваются у сервера
/// при открытии листа. Кнопка, которая откажет, хуже отсутствующей кнопки.
class TopUpSheet extends StatefulWidget {
  const TopUpSheet({
    super.key,
    required this.api,
    required this.currencyCode,
    required this.intents,
    this.branch = const BranchChoice(),
    this.openLink,
  });

  final PlayerApiClient api;

  /// Валюта кошелька игрока. Берётся из баланса, а не из константы: клуб на другой валюте
  /// получал бы заявку в чужих деньгах.
  final String currencyCode;

  /// Уже оставленные заявки — чтобы игрок не отправлял вторую, забыв про первую.
  final List<PlayerTopUpIntentDto> intents;

  /// Зал, в котором открыть счёт. Нужен первому пополнению в сети из нескольких залов: до
  /// него счёта в клубе нет, и деньги некуда зачислять.
  final BranchChoice branch;

  /// Чем открывать ссылку в приложение банка. В бою — `url_launcher`; тесты подставляют свой,
  /// иначе каждый тест упирался бы в платформенный канал, которого на тестовой машине нет.
  final Future<bool> Function(Uri)? openLink;

  @override
  State<TopUpSheet> createState() => _TopUpSheetState();
}

class _TopUpSheetState extends State<TopUpSheet> with WidgetsBindingObserver {
  /// Сколько ждём ответа банка, прежде чем отпустить человека. Дольше пяти минут держать
  /// экран незачем: деньги, ушедшие позже, всё равно зачислит вебхук банка.
  final Poll _poll = Poll(every: const Duration(seconds: 3), limit: const Duration(minutes: 5));

  final TextEditingController _amount = TextEditingController();
  bool _pending = false;
  String? _error;

  /// Ключ попытки — один на отправку заявки, переживающий неудачу.
  final AttemptKey _attempt = AttemptKey();

  /// Чем клуб принимает деньги. Null — ещё не спросили; до ответа онлайн не предлагаем.
  PlayerTopUpMethodsDto? _methods;

  /// Заявка, за которой сейчас следим, и время, до которого ждём банк.
  PlayerTopUpIntentDto? _awaiting;

  /// Зал, который назвал игрок. Ответ виден в той же форме, где его дали, и уходит наверх —
  /// чтобы бронь не спросила то же самое второй раз.
  String? _branchId;

  BranchChoice get _choice => BranchChoice(
    halls: widget.branch.halls,
    chosenId: _branchId,
    onChosen: (branchId) {
      setState(() => _branchId = branchId);
      widget.branch.onChosen?.call(branchId);
    },
  );

  @override
  void initState() {
    super.initState();
    _branchId = widget.branch.branchId;
    WidgetsBinding.instance.addObserver(this);
    _loadMethods();
  }

  @override
  void dispose() {
    _poll.stop();
    WidgetsBinding.instance.removeObserver(this);
    _amount.dispose();
    super.dispose();
  }

  /// Человек вернулся из приложения банка — спрашиваем сразу, не дожидаясь своей секунды.
  /// Именно в этот момент он и смотрит на экран.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _awaiting != null) {
      unawaited(_checkPayment());
    }
  }

  Future<void> _loadMethods() async {
    try {
      final methods = await widget.api.topUpMethods();
      if (mounted) setState(() => _methods = methods);
    } on PlayerApiException {
      // Не узнали — предлагаем стойку: она работает всегда, и это честнее, чем показать
      // онлайн-оплату, о которой мы ничего не знаем.
      if (mounted) {
        setState(() => _methods = const PlayerTopUpMethodsDto(counter: true, online: false));
      }
    }
  }

  Future<void> _submit({bool online = false}) async {
    final l = L.of(context);
    final minorUnits = parseMoneyInput(_amount.text);
    if (minorUnits == null || minorUnits <= 0 || minorUnits > maxTopUpMajor * 100) {
      _say(l.customerWalletAmountError);
      return;
    }
    final method = online ? TopUpMethodNames.eskhata : TopUpMethodNames.counter;

    setState(() {
      _pending = true;
      _error = null;
    });
    try {
      final intent = await widget.api.createTopUpIntent(
        amountMinorUnits: minorUnits,
        currencyCode: widget.currencyCode,
        branchId: _branchId,
        method: method,
        // Повтор после обрыва несёт тот же ключ: иначе у кассира будет вторая заявка на те же
        // деньги, а в банке — второй заказ. Другая сумма или другой способ — другая попытка.
        idempotencyKey: _attempt.forSubject('$minorUnits:$method'),
      );
      if (!mounted) return;
      if (online) {
        await _payInBank(intent);
        return;
      }
      // Лист закрывается сам: заявка отправлена, делать здесь больше нечего, а сводку с
      // ожидающей заявкой игрок увидит на главной.
      _attempt.done();
      Navigator.of(context).pop(TopUpOutcome.requested);
    } on PlayerApiException catch (error) {
      // Решённый отказ (4xx) закрывает попытку; неизвестный исход (сеть, 5xx, 429) держит ключ.
      if (!error.isOutcomeUnknown) _attempt.done();
      if (mounted) {
        setState(() => _pending = false);
        // Клуб закрыл счёт — это решение клуба, а не сбой отправки: «попробуйте ещё раз» звало бы
        // человека повторять то, что не выйдет ни с какого раза.
        _say(
          error.describe(
            l,
            codes: {
              // Клуб перестал принимать онлайн, пока лист был открыт: стойка при этом работает.
              PaymentIntentErrorCodeNames.onlinePaymentUnavailable:
                  l.customerWalletOnlineUnavailable,
              // Касса банка занята — это ожидание, а не поломка: через минуту она освободится, а
              // стойка принимает деньги прямо сейчас.
              PaymentIntentErrorCodeNames.onlinePaymentBusy: l.customerWalletOnlineBusy,
            },
            fallback: l.customerWalletSendError,
          ),
        );
      }
    } catch (_) {
      // Любой другой сбой тоже обязан вернуть кнопки: незакрытое «Отправляем…» человек читает
      // как ушедшие деньги и либо ждёт зря, либо отправляет заявку второй раз.
      if (mounted) {
        setState(() => _pending = false);
        _say(l.customerWalletSendError);
      }
    }
  }

  /// Уводит в приложение банка и остаётся ждать ответа. Ссылка в приложение не открылась —
  /// открываем страницу оплаты в браузере: приложения банка на телефоне может не быть, и
  /// упереться в тишину человек не должен.
  Future<void> _payInBank(PlayerTopUpIntentDto intent) async {
    final open = widget.openLink ?? (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);
    var opened = await _open(open, intent.deepLink);
    if (!opened) {
      opened = await _open(open, intent.payUrl);
    }

    if (!mounted) return;
    if (!opened) {
      setState(() => _pending = false);
      _say(L.of(context).customerWalletOnlineNoApp);
      return;
    }

    setState(() => _awaiting = intent);
    _poll.start(() => unawaited(_checkPayment()));
  }

  /// Одна попытка открыть ссылку. Телефон без приложения банка отвечает на `eskhata://` не
  /// «false», а отказом системы, и незаметная ошибка оставила бы лист в «Отправляем…»
  /// навсегда — при уже созданной заявке.
  Future<bool> _open(Future<bool> Function(Uri) open, String? link) async {
    if (link == null) return false;
    try {
      return await open(Uri.parse(link));
    } catch (_) {
      return false;
    }
  }

  /// Спрашивает банк об одной заявке. «Оплачено» приходит только после того, как деньги
  /// зачислены в кошелёк, — поэтому по нему можно закрывать лист.
  Future<void> _checkPayment() async {
    final intent = _awaiting;
    if (intent == null) return;

    String payment;
    try {
      payment = await widget.api.eskhataPaymentStatus(intent.paymentIntentId);
    } on PlayerApiException catch (error) {
      // Обрыв связи и занятый сервер — это «пока не знаем»: следующий опрос через несколько
      // секунд. А отказ с кодом (заявки нет, она чужая, срок вышел) повторами не лечится, и
      // держать человека перед спиннером до самого предела ожидания незачем.
      if (error.statusCode == null || error.statusCode! >= 500) return;
      if (!mounted) return;
      _stopWaiting();
      setState(() => _pending = false);
      _say(L.of(context).commonPlayerPaymentSlow);
      return;
    }
    if (!mounted) return;

    final l = L.of(context);
    if (payment == BankPaymentStatusNames.paid) {
      _stopWaiting();
      _attempt.done();
      Navigator.of(context).pop(TopUpOutcome.paid);
      return;
    }
    if (payment == BankPaymentStatusNames.failed) {
      _stopWaiting();
      setState(() => _pending = false);
      _say(l.commonPlayerPaymentFailed);
      return;
    }
    if (_poll.timedOut) {
      // Ждать дольше незачем: ушедшие деньги зачислит вебхук банка, и человеку об этом
      // говорят прямо, а не оставляют гадать.
      _stopWaiting();
      setState(() => _pending = false);
      _say(l.commonPlayerPaymentSlow);
    }
  }

  void _stopWaiting() {
    _poll.stop();
    _awaiting = null;
  }

  /// Причина — текстом в самом листе, над кнопками. Тост всплывал под листом, и лист его
  /// закрывал: человек видел, что кнопка снова нажимается, и не видел почему.
  void _say(String message) => setState(() => _error = message);

  /// Состояние заявки словами и цветом. «Ждём» остаётся только тому, что и правда ждёт денег:
  /// отменённая и истёкшая заявки раньше показывались как ожидающие.
  (String, StatusTone) _stateView(L l, PlayerTopUpIntentDto intent) => switch (intent.state) {
    PaymentIntentStateNames.fulfilled => (l.customerWalletStateFulfilled, StatusTone.positive),
    PaymentIntentStateNames.cancelled => (l.customerWalletStateCancelled, StatusTone.neutral),
    PaymentIntentStateNames.expired => (l.customerWalletStateExpired, StatusTone.neutral),
    _ when intent.isExpired => (l.customerWalletStateExpired, StatusTone.neutral),
    _ => (l.customerWalletStatePending, StatusTone.waiting),
  };

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;
    final online = _methods?.online ?? false;
    // Пока зал не назван, зачислять некуда: сервер ответит отказом, из-за которого этот вопрос
    // и появился.
    final blocked = _pending || _choice.unanswered;

    return AppSheet(
      title: l.customerWalletTopUp,
      content: [
        // Зал идёт до суммы: он решает, где заведётся кошелёк, а сумма — сколько на нём
        // будет. Вопрос о деньгах вперёд вопроса о месте читался бы как мелочь под ним.
        if (_choice.asks) ...[BranchPicker(choice: _choice), const SizedBox(height: Space.s4)],
        TextField(
          controller: _amount,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: l.commonAmount),
          onSubmitted: (_) => _pending ? null : _submit(online: online),
        ),
        const SizedBox(height: Space.s3),
        Wrap(
          spacing: Space.s2,
          runSpacing: Space.s2,
          children: [
            for (final amount in quickTopUpMajor)
              ActionChip(
                label: Text(formatMoney(amount * 100, widget.currencyCode, locale: locale)),
                onPressed: _pending ? null : () => _amount.text = '$amount',
              ),
          ],
        ),
        const SizedBox(height: Space.s3),
        // Что будет дальше. Без этого «заявка отправлена» оставляет игрока ждать
        // неизвестно чего.
        Text(
          online ? l.customerWalletOnlineNote : l.customerWalletNote,
          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
        if (widget.intents.isNotEmpty) ...[
          const SizedBox(height: Space.s6),
          GroupHeader(l.customerWalletIntents),
          for (final intent in widget.intents)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.s2),
              child: _IntentRow(intent: intent, state: _stateView(l, intent)),
            ),
        ],
      ],
      actions: _awaiting != null
          // Человек в приложении банка или только что из него вернулся. Лист говорит, чего
          // ждёт, и не даёт нажать оплату второй раз.
          ? Row(
              children: [
                const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(width: Space.s3),
                Expanded(child: Text(l.commonPlayerPaymentWaiting)),
              ],
            )
          : ActionStack(
              error: _error,
              // Онлайн-оплата стоит первой, когда клуб её принимает: это деньги, которые
              // доходят сами, без очереди к стойке.
              primary: online
                  ? AppAction(
                      _pending ? l.customerWalletRequesting : l.customerWalletOnlinePay,
                      blocked ? null : () => _submit(online: true),
                    )
                  : AppAction(
                      _pending ? l.customerWalletRequesting : l.customerWalletRequest,
                      blocked ? null : _submit,
                    ),
              secondary: online
                  ? AppAction(l.customerWalletRequest, blocked ? null : _submit)
                  : null,
            ),
    );
  }
}

class _IntentRow extends StatelessWidget {
  const _IntentRow({required this.intent, required this.state});

  final PlayerTopUpIntentDto intent;
  final (String, StatusTone) state;

  @override
  Widget build(BuildContext context) {
    final locale = context.languageCode;

    return Row(
      children: [
        Expanded(
          child: Text(formatMoney(intent.amountMinorUnits, intent.currencyCode, locale: locale)),
        ),
        StatusBadge(label: state.$1, tone: state.$2),
      ],
    );
  }
}
