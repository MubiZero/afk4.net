import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/contracts.dart';
import '../api/pin_policy.dart';
import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';
import '../format/phone.dart';
import '../phone/phone_field.dart';
import '../phone/resend_countdown.dart';
import '../shell/actions.dart';
import '../shell/api_error_text.dart';
import '../shell/app_sheet.dart';
import '../theme/space.dart';

/// Смена номера аккаунта: код приходит на НОВЫЙ номер, а PIN подтверждает, что меняет владелец,
/// а не тот, кто подобрал открытое приложение. Карточки во всех клубах переезжают вместе с ним.
///
/// Возвращает `true`, если номер сменился: профиль перечитывает личность.
class PhoneChangeSheet extends StatefulWidget {
  const PhoneChangeSheet({super.key, required this.api});

  final PlayerApiClient api;

  @override
  State<PhoneChangeSheet> createState() => _PhoneChangeSheetState();
}

enum _Step { phone, confirm }

class _PhoneChangeSheetState extends State<PhoneChangeSheet> {
  final TextEditingController _phone = TextEditingController();
  final TextEditingController _code = TextEditingController();
  final TextEditingController _pin = TextEditingController();

  _Step _step = _Step.phone;
  bool _pending = false;
  String? _problem;

  late final ResendCountdown _resend = ResendCountdown(() => setState(() {}));

  @override
  void dispose() {
    _resend.dispose();
    _phone.dispose();
    _code.dispose();
    _pin.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final l = L.of(context);
    final phone = phoneNumberFrom(_phone.text);
    if (phone == null) {
      setState(() => _problem = l.customerPhoneErrInvalidPhone);
      return;
    }
    setState(() {
      _pending = true;
      _problem = null;
    });
    try {
      final started = await widget.api.startPhoneChange(phone);
      if (!mounted) return;
      setState(() {
        _step = _Step.confirm;
        _pending = false;
      });
      _resend.start(started.resendAfterSeconds);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _pending = false;
        _problem = _problemText(l, error);
      });
      // Код уже ушёл только что: ждать нужно не отправки, а самой SMS.
      final wait = error.detailAsInt('resendAfterSeconds');
      if (wait != null && wait > 0) {
        setState(() => _step = _Step.confirm);
        _resend.start(wait);
      }
    }
  }

  Future<void> _confirm() async {
    final l = L.of(context);
    setState(() {
      _pending = true;
      _problem = null;
    });
    try {
      await widget.api.confirmPhoneChange(
        phone: phoneNumberFrom(_phone.text)!,
        code: _code.text.trim(),
        pin: _pin.text.trim(),
      );
      if (mounted) Navigator.of(context).pop(true);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _pending = false;
        _problem = _problemText(l, error);
        // Устаревший код и исчерпанные попытки лечатся только новым кодом.
        if (error.statusCode == 410 || error.statusCode == 429) _step = _Step.phone;
      });
    }
  }

  /// Каждая причина ведёт к своему шагу: ждать, встать из-за ПК, проверить PIN или обратиться в клуб.
  static String _problemText(L l, PlayerApiException error) => error.describe(
    l,
    codes: {
      PhoneVerificationErrorCodeNames.invalidPhone: l.customerPhoneErrInvalidPhone,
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
      PhoneVerificationErrorCodeNames.phoneAlreadyInUse: l.customerPhoneChangeErrTaken,
      PhoneChangeErrorCodeNames.samePhone: l.customerPhoneChangeErrSame,
      PhoneChangeErrorCodeNames.pinRefused: l.customerPhoneChangeErrPin,
      PhoneChangeErrorCodeNames.pinTooFresh: l.customerPhoneChangeErrPinFresh(
        '${((error.detailAsInt('retryAfterSeconds') ?? 0) / 3600).ceil()}',
      ),
      PhoneChangeErrorCodeNames.activeSession: l.customerPhoneChangeErrSession,
      PhoneChangeErrorCodeNames.conflict: l.customerPhoneChangeErrConflict,
    },
    fallback: l.customerPhoneChangeErrGeneric,
  );

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final phoneStep = _step == _Step.phone;

    return AppSheet(
      title: l.customerPhoneChangeTitle,
      content: [
        Text(
          l.customerPhoneChangeIntro,
          style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: Space.s4),
        if (phoneStep)
          PhoneField(
            controller: _phone,
            label: l.customerPhoneChangeNewNumber,
            enabled: !_pending,
            autofocus: true,
            onSubmitted: (_) => _pending ? null : _send(),
          )
        else ...[
          Text(
            l.customerPhoneSent(displayPhone(phoneNumberFrom(_phone.text) ?? _phone.text)),
            style: theme.textTheme.bodyMedium,
          ),
          const SizedBox(height: Space.s3),
          TextField(
            controller: _code,
            enabled: !_pending,
            autofocus: true,
            keyboardType: TextInputType.number,
            autofillHints: const [AutofillHints.oneTimeCode],
            decoration: InputDecoration(labelText: l.customerPhoneCode),
          ),
          const SizedBox(height: Space.s2),
          TextField(
            controller: _pin,
            enabled: !_pending,
            obscureText: true,
            keyboardType: TextInputType.number,
            maxLength: PinPolicy.length,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(
              labelText: l.customerPhoneChangePin,
              helperText: l.customerPhoneChangePinHint,
            ),
            onSubmitted: (_) => _pending ? null : _confirm(),
          ),
        ],
      ],
      actions: ActionStack(
        error: _problem,
        primary: phoneStep
            ? AppAction(_pending ? l.commonSending : l.customerPhoneSend, _pending ? null : _send)
            : AppAction(
                _pending ? l.customerPhoneConfirming : l.commonConfirm,
                _pending ? null : _confirm,
              ),
        tertiary: phoneStep
            ? null
            : AppAction(_resend.label(l), _resend.waiting || _pending ? null : _send),
      ),
    );
  }
}
