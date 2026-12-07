import 'dart:async';

import 'package:flutter/material.dart';

import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';
import '../organization/organization.dart';
import '../theme/brand_mark.dart';
import '../shell/group_header.dart';
import '../theme/space.dart';
import '../shell/api_error_text.dart';

/// Вход в приложение: номер телефона и код из SMS.
///
/// Дверь одна на всех — и для того, кто здесь впервые, и для того, кто играет третий год.
/// Разделить «войти» и «зарегистрироваться» значило бы сказать каждому звонящему, знаком ли
/// системе его номер. Незнакомого человека после кода спрашивают об имени и языке — и это
/// вся регистрация.
///
/// Клуб на входе не участвует: аккаунт один на все клубы сети.
class SignInScreen extends StatefulWidget {
  const SignInScreen({
    super.key,
    required this.organization,
    required this.api,
    required this.onSignedIn,
    required this.onChangeClub,
    this.onLocaleChanged,
  });

  /// Клуб, выбранный до входа: игрок видит, куда попадёт. Ни на вход, ни на аккаунт он не
  /// влияет.
  final Organization organization;
  final PlayerApiClient api;
  final VoidCallback onSignedIn;
  final VoidCallback onChangeClub;

  /// Язык, выбранный при регистрации, применяется сразу — человек назвал его как раз затем,
  /// чтобы читать приложение на нём.
  final ValueChanged<Locale>? onLocaleChanged;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

/// Три шага двери: назвать номер, ввести код, назваться самому.
enum _Step { phone, code, profile }

class _SignInScreenState extends State<SignInScreen> {
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();

  _Step _step = _Step.phone;
  String _locale = 'ru';
  bool _busy = false;
  String? _error;
  String? _notice;

  /// Сколько секунд сервер просит подождать до следующего кода. Без отсчёта кнопка «прислать
  /// заново» ловила 429 на ровном месте — в отличие от такого же листа подтверждения номера,
  /// где отсчёт есть с самого начала.
  int _resendIn = 0;
  Timer? _countdown;

  void _startCountdown(int seconds) {
    _countdown?.cancel();
    setState(() => _resendIn = seconds);
    _countdown = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return timer.cancel();
      setState(() => _resendIn -= 1);
      if (_resendIn <= 0) timer.cancel();
    });
  }

  @override
  void initState() {
    super.initState();
    _locale = WidgetsBinding.instance.platformDispatcher.locale.languageCode;
    if (!const ['ru', 'tg', 'en'].contains(_locale)) _locale = 'ru';
  }

  @override
  void dispose() {
    _countdown?.cancel();
    _phone.dispose();
    _code.dispose();
    _name.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = _message(L.of(context), error);
        _busy = false;
      });
      return;
    }
    if (mounted) setState(() => _busy = false);
  }

  /// Обрыв связи — не «неверный код». В вебе оба случая показывались одинаково, и игрок
  /// при пропавшем интернете шёл искать SMS, которая давно пришла.
  String _message(L l, PlayerApiException error) => _step == _Step.profile
      ? error.describe(l, fallback: l.customerSigninSaveError)
      : error.describe(l,
          statuses: {
            // Сервер считает попытки — сказать, сколько осталось, честнее, чем сухое «неверный код».
            400: _step == _Step.code
                ? switch (error.attemptsLeft) {
                    final left? => l.customerSigninCodeErrorLeft(left),
                    null => l.customerSigninCodeError,
                  }
                : l.customerPhoneErrInvalidPhone,
            403: l.customerSigninBlocked,
            410: l.customerSigninCodeNone,
            429: l.customerSigninCodeTooMany,
          },
          fallback: l.customerSigninFailed);

  Future<void> _requestCode() => _run(() async {
        final phone = _phone.text.trim();
        final started = await widget.api.startSignIn(phone);
        if (!mounted) return;
        setState(() {
          _step = _Step.code;
          _notice = L.of(context).customerSigninCodeSentAny(phone);
        });
        _startCountdown(started.resendAfterSeconds);
      });

  Future<void> _submitCode() => _run(() async {
        final session = await widget.api.confirmSignIn(
          phoneNumber: _phone.text.trim(),
          code: _code.text.trim(),
        );
        if (!mounted) return;
        // Имя и язык спрашиваются только у того, кого мы ещё не знаем. Давнего игрока
        // тащить через форму знакомства значит не узнать его.
        if (session.profileCompleted) {
          widget.onSignedIn();
          return;
        }
        setState(() {
          _step = _Step.profile;
          _notice = null;
          _locale = session.preferredLocale ?? _locale;
        });
      });

  Future<void> _submitProfile() => _run(() async {
        final name = _name.text.trim();
        if (name.isEmpty) {
          if (mounted) setState(() => _error = L.of(context).customerSigninNameError);
          return;
        }
        await widget.api.updateMe(displayName: name, preferredLocale: _locale);
        final session = widget.api.session;
        if (session != null) widget.api.updateSession(session.withProfileCompleted(name));
        widget.onLocaleChanged?.call(Locale(_locale));
        if (mounted) widget.onSignedIn();
      });

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(Space.s6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: Space.s3),
              const Align(alignment: Alignment.centerLeft, child: BrandMark()),
              const SizedBox(height: 40),
              Text(
                _step == _Step.profile ? l.customerSigninNameTitle : l.customerSigninTitle,
                style: theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: Space.s1),
              Text(
                _step == _Step.profile ? l.customerSigninNameHint : widget.organization.name,
                style: _step == _Step.profile
                    ? theme.textTheme.bodyMedium
                        ?.copyWith(color: theme.colorScheme.onSurfaceVariant)
                    : theme.textTheme.headlineLarge,
              ),
              const SizedBox(height: Space.s8),
              ..._fields(l, theme),
              if (_notice != null) ...[
                const SizedBox(height: Space.s3),
                Text(
                  _notice!,
                  style: theme.textTheme.bodySmall
                      ?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: Space.s3),
                Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
              ],
              const SizedBox(height: Space.s6),
              ..._actions(l),
              // Из шага знакомства менять клуб некуда: человек уже вошёл, и его ждёт
              // приложение, а не второй выбор заведения.
              if (_step != _Step.profile) ...[
                const SizedBox(height: Space.s2),
                TextButton(
                  onPressed: _busy ? null : widget.onChangeClub,
                  child: Text(l.customerClubPickerChange),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  /// Язык интерфейса. Выбранный применяется сразу, не дожидаясь конца входа: человек называет
  /// его как раз затем, чтобы читать приложение на нём.
  Widget _languagePicker(L l) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        GroupHeader(l.customerSigninLangTitle),
        SegmentedButton<String>(
          segments: [
            ButtonSegment(value: 'ru', label: Text(l.customerProfileLangRu)),
            ButtonSegment(value: 'tg', label: Text(l.customerProfileLangTg)),
            ButtonSegment(value: 'en', label: Text(l.customerProfileLangEn)),
          ],
          selected: {_locale},
          onSelectionChanged: _busy
              ? null
              : (selection) {
                  setState(() => _locale = selection.first);
                  widget.onLocaleChanged?.call(Locale(_locale));
                },
        ),
      ],
    );
  }

  List<Widget> _fields(L l, ThemeData theme) => switch (_step) {
        _Step.phone => [
            TextField(
              controller: _phone,
              enabled: !_busy,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              decoration: InputDecoration(labelText: l.customerSigninPhone),
              onSubmitted: (_) => _requestCode(),
            ),
            const SizedBox(height: Space.s3),
            Text(
              l.customerSigninIntro,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: Space.s5),
            // Язык предлагался только на третьем шаге, после кода из SMS: таджикоязычный игрок
            // с русским телефоном читал первые два экрана не на своём языке — и это первое, что
            // он видел в приложении.
            _languagePicker(l),
          ],
        _Step.code => [
            TextField(
              controller: _phone,
              enabled: false,
              decoration: InputDecoration(labelText: l.customerSigninPhone),
            ),
            const SizedBox(height: Space.s3),
            TextField(
              controller: _code,
              enabled: !_busy,
              autofocus: true,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              decoration: InputDecoration(labelText: l.customerPhoneCode),
              onSubmitted: (_) => _submitCode(),
            ),
          ],
        _Step.profile => [
            TextField(
              controller: _name,
              enabled: !_busy,
              autofocus: true,
              textCapitalization: TextCapitalization.words,
              autofillHints: const [AutofillHints.name],
              decoration: InputDecoration(labelText: l.customerSigninName),
              onSubmitted: (_) => _submitProfile(),
            ),
            const SizedBox(height: Space.s5),
            _languagePicker(l),
          ],
      };

  List<Widget> _actions(L l) => switch (_step) {
        _Step.phone => [
            FilledButton(
              onPressed: _busy ? null : _requestCode,
              child: Text(_busy ? l.customerPhoneSending : l.customerPhoneSend),
            ),
          ],
        _Step.code => [
            FilledButton(
              onPressed: _busy ? null : _submitCode,
              child: Text(_busy ? l.customerSigninSubmitting : l.customerSigninSubmit),
            ),
            const SizedBox(height: Space.s2),
            TextButton(
              onPressed: _busy || _resendIn > 0 ? null : _requestCode,
              child: Text(
                _resendIn > 0 ? l.customerPhoneResendIn('$_resendIn') : l.customerPhoneResend,
              ),
            ),
          ],
        _Step.profile => [
            FilledButton(
              onPressed: _busy ? null : _submitProfile,
              child: Text(_busy ? l.customerSigninSaving : l.customerSigninFinish),
            ),
          ],
      };
}
