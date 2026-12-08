import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/contracts.dart';
import '../api/pin_policy.dart';
import '../api/player_api_client.dart';
import '../format/phone.dart';
import '../l10n/app_localizations.dart';
import '../phone/resend_countdown.dart';
import '../shell/actions.dart';
import '../shell/app_sheet.dart';
import '../theme/space.dart';
import '../shell/api_error_text.dart';

/// PIN, которым игрок садится за ПК.
///
/// Это не пароль от приложения: сюда входят по коду из SMS, а PIN нужен на экране самого ПК
/// в клубе. Первый PIN задают без доказательств. Заданный меняют нынешним PIN или, забыв его,
/// кодом из SMS на номер аккаунта: иначе подобравший открытое приложение задал бы свой PIN и
/// им же сменил номер.
class PinSheet extends StatefulWidget {
  const PinSheet({super.key, required this.api, required this.pinSet, this.phoneNumber});

  final PlayerApiClient api;

  /// Задан ли PIN сейчас: заданный меняют, только доказав себя.
  final bool pinSet;

  /// Номер аккаунта, куда уйдёт код для забывшего PIN; только чтобы назвать его на экране.
  final String? phoneNumber;

  @override
  State<PinSheet> createState() => _PinSheetState();
}

class _PinSheetState extends State<PinSheet> {
  final _current = TextEditingController();
  final _code = TextEditingController();
  final _pin = TextEditingController();
  final _repeat = TextEditingController();

  /// Код из SMS ушёл: нынешний PIN больше не нужен, себя доказывает код.
  bool _codeSent = false;
  bool _saving = false;
  String? _error;

  late final ResendCountdown _resend = ResendCountdown(() => setState(() {}));

  @override
  void dispose() {
    _resend.dispose();
    _current.dispose();
    _code.dispose();
    _pin.dispose();
    _repeat.dispose();
    super.dispose();
  }

  /// Что не так с введённым — до отправки. Сервер проверит то же самое, но ответит одним
  /// кодом, а игроку нужно знать, какое из полей чинить.
  String? _problem(L l) {
    if (widget.pinSet && !_codeSent && !PinPolicy.isWellFormed(_current.text.trim())) {
      return l.customerPinErrCurrentRequired;
    }
    if (_codeSent && _code.text.trim().isEmpty) return l.customerPhoneErrInvalidCode;
    final pin = _pin.text.trim();
    if (!PinPolicy.isWellFormed(pin)) {
      return l.customerPinErrFormat('${PinPolicy.length}');
    }
    if (_repeat.text.trim() != pin) return l.customerPinErrRepeat;
    return null;
  }

  Future<void> _save() async {
    final l = L.of(context);
    final problem = _problem(l);
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.setPin(
        _pin.text.trim(),
        currentPin: widget.pinSet && !_codeSent ? _current.text.trim() : null,
        code: _codeSent ? _code.text.trim() : null,
      );
      if (mounted) Navigator.of(context).pop(true);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = _problemText(l, error);
      });
    }
  }

  /// Забывший PIN получает код на номер аккаунта и доказывает себя им.
  Future<void> _sendCode() async {
    final l = L.of(context);
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final started = await widget.api.sendPinResetCode();
      if (!mounted) return;
      setState(() {
        _codeSent = true;
        _saving = false;
      });
      _resend.start(started.resendAfterSeconds);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = _problemText(l, error);
      });
      // Код уже ушёл только что: ждать нужно не отправки, а самой SMS.
      final wait = error.detailAsInt('resendAfterSeconds');
      if (wait != null && wait > 0) {
        setState(() => _codeSent = true);
        _resend.start(wait);
      }
    }
  }

  static String _problemText(L l, PlayerApiException error) => error.describe(
    l,
    codes: {
      PlayerProfileErrorCodeNames.invalidPin: l.customerPinErrFormat('${PinPolicy.length}'),
      PlayerProfileErrorCodeNames.currentPinRequired: l.customerPinErrCurrentRequired,
      PlayerProfileErrorCodeNames.currentPinRefused: l.customerPinErrCurrent,
      PhoneVerificationErrorCodeNames.cooldownActive: l.customerPhoneErrCooldown,
      PhoneVerificationErrorCodeNames.rateLimited: l.customerPhoneErrCooldown,
      PhoneVerificationErrorCodeNames.smsUnavailable: l.customerPhoneErrSms,
      PhoneVerificationErrorCodeNames.invalidCode: switch (error.attemptsLeft) {
        final left? => l.customerPhoneErrCodeLeft(left),
        null => l.customerPhoneErrInvalidCode,
      },
      PhoneVerificationErrorCodeNames.codeExpired: l.customerPhoneErrExpired,
      PhoneVerificationErrorCodeNames.noActiveCode: l.customerPhoneErrExpired,
      PhoneVerificationErrorCodeNames.tooManyAttempts: l.customerPhoneErrTooManyAttempts,
    },
    fallback: l.customerPinErrSave,
  );

  TextField _pinField(TextEditingController controller, String label, {bool autofocus = false}) =>
      TextField(
        controller: controller,
        enabled: !_saving,
        autofocus: autofocus,
        obscureText: true,
        keyboardType: TextInputType.number,
        maxLength: PinPolicy.length,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        decoration: InputDecoration(labelText: label),
      );

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final hintStyle = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final proveWithCurrent = widget.pinSet && !_codeSent;

    return AppSheet(
      title: widget.pinSet ? l.customerPinChange : l.customerPinTitle,
      content: [
        Text(
          l.customerPinIntro,
          style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: Space.s1),
        Text(l.customerPinScope, style: hintStyle),
        const SizedBox(height: Space.s5),
        if (proveWithCurrent) ...[
          _pinField(_current, l.customerPinCurrent, autofocus: true),
          const SizedBox(height: Space.s1),
        ],
        if (_codeSent) ...[
          if (widget.phoneNumber case final phone?)
            Text(l.customerPhoneSent(displayPhone(phone)), style: theme.textTheme.bodyMedium),
          const SizedBox(height: Space.s3),
          TextField(
            controller: _code,
            enabled: !_saving,
            autofocus: true,
            keyboardType: TextInputType.number,
            autofillHints: const [AutofillHints.oneTimeCode],
            decoration: InputDecoration(labelText: l.customerPhoneCode),
          ),
          const SizedBox(height: Space.s1),
        ],
        TextField(
          controller: _pin,
          enabled: !_saving,
          autofocus: !widget.pinSet,
          obscureText: true,
          keyboardType: TextInputType.number,
          maxLength: PinPolicy.length,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: InputDecoration(
            labelText: l.commonPinNew,
            helperText: l.customerPinRule('${PinPolicy.length}'),
          ),
        ),
        const SizedBox(height: Space.s1),
        TextField(
          controller: _repeat,
          enabled: !_saving,
          obscureText: true,
          keyboardType: TextInputType.number,
          maxLength: PinPolicy.length,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: InputDecoration(labelText: l.commonPinRepeat),
          onSubmitted: (_) => _saving ? null : _save(),
        ),
        if (proveWithCurrent) ...[
          const SizedBox(height: Space.s2),
          Text(l.customerPinForgot, style: hintStyle),
        ],
      ],
      actions: ActionStack(
        error: _error,
        primary: AppAction(_saving ? l.customerPinSaving : l.commonSave, _saving ? null : _save),
        tertiary: !widget.pinSet
            ? null
            : _codeSent
            ? AppAction(_resend.label(l), _resend.waiting || _saving ? null : _sendCode)
            : AppAction(l.commonPinForgot, _saving ? null : _sendCode),
      ),
    );
  }
}
