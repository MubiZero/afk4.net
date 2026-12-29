import 'dart:async';

import 'package:flutter/material.dart';

import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';
import '../phone/resend_countdown.dart';
import '../shell/actions.dart';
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
/// Клуб на входе не участвует: аккаунт один на все клубы сети, поэтому игрока сначала узнают, а
/// где он играет, спрашивают после (см. `_Root`).
///
/// Вход не обязателен, чтобы посмотреть клубы (решение владельца 20.12): под формой коротко
/// сказано, что такое AFK4.NET, и есть дорога к витрине без аккаунта.
class SignInScreen extends StatefulWidget {
  const SignInScreen({
    super.key,
    required this.api,
    required this.onSignedIn,
    this.onLocaleChanged,
    this.onBrowseClubs,
    this.forClub,
  });

  final PlayerApiClient api;
  final VoidCallback onSignedIn;

  /// Язык, выбранный при регистрации, применяется сразу — человек назвал его как раз затем,
  /// чтобы читать приложение на нём.
  final ValueChanged<Locale>? onLocaleChanged;

  /// Открыть витрину клубов без входа. null — дороги нет (тесты и места, где витрина не нужна).
  final VoidCallback? onBrowseClubs;

  /// Клуб, который гость выбрал на витрине и ради которого входит. Вход говорит, зачем он, а
  /// после входа приложение открывает этот клуб.
  final String? forClub;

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

  /// Язык, названный на этом экране или в сессии. Пока не назван — тот, на котором приложение уже
  /// говорит: после перезапуска на шаге имени это сохранённый выбор, а не язык телефона.
  String? _picked;
  String get _locale => _picked ?? Localizations.localeOf(context).languageCode;
  bool _busy = false;
  String? _error;
  String? _notice;

  /// Сколько секунд сервер просит подождать до следующего кода. Без отсчёта кнопка «прислать
  /// заново» ловила 429 на ровном месте — в отличие от такого же листа подтверждения номера,
  /// где отсчёт есть с самого начала.
  late final ResendCountdown _resend = ResendCountdown(() => setState(() {}));

  @override
  void initState() {
    super.initState();
    // Код уже введён (вход прерван перезапуском или имя не спрашивали раньше) — остаётся назваться.
    final session = widget.api.session;
    if (session != null && !session.profileCompleted) _step = _Step.profile;
    _picked = session?.preferredLocale;
  }

  @override
  void dispose() {
    _resend.dispose();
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
        // Сессия умерла на шаге имени: спрашивать имя не у кого, вход начинается заново.
        if (_step == _Step.profile && widget.api.session == null) _step = _Step.phone;
      });
      return;
    }
    if (mounted) setState(() => _busy = false);
  }

  /// Обрыв связи — не «неверный код». В вебе оба случая показывались одинаково, и игрок
  /// при пропавшем интернете шёл искать SMS, которая давно пришла.
  String _message(L l, PlayerApiException error) => _step == _Step.profile
      ? error.describe(l, fallback: l.customerSigninSaveError)
      : error.describe(
          l,
          // SMS не ушла: сервер говорит это кодом, и «попробуйте позже» тут честнее, чем «не вышло».
          codes: {PhoneVerificationErrorCodeNames.smsUnavailable: l.customerPhoneErrSms},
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
          fallback: l.customerSigninFailed,
        );

  Future<void> _requestCode() => _run(() async {
    final phone = _phone.text.trim();
    final started = await widget.api.startSignIn(phone);
    if (!mounted) return;
    setState(() {
      _step = _Step.code;
      _notice = L.of(context).customerSigninCodeSentAny(phone);
    });
    _resend.start(started.resendAfterSeconds);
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
      _picked = session.preferredLocale ?? _picked;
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
              const SizedBox(height: Space.s10),
              if (_step == _Step.profile) ...[
                Text(
                  l.customerSigninNameTitle,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: Space.s1),
                Text(
                  l.customerSigninNameHint,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ] else ...[
                Text(l.customerSigninTitle, style: theme.textTheme.headlineLarge),
                if (widget.forClub case final club?) ...[
                  const SizedBox(height: Space.s1),
                  Text(
                    l.customerSigninForClub(club),
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ],
              const SizedBox(height: Space.s8),
              ..._fields(l, theme),
              if (_notice != null) ...[
                const SizedBox(height: Space.s3),
                Text(
                  _notice!,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: Space.s3),
                Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
              ],
              const SizedBox(height: Space.s6),
              ..._actions(l),
              if (_step == _Step.phone && widget.onBrowseClubs != null) ...[
                const SizedBox(height: Space.s8),
                _AboutNetwork(onBrowseClubs: widget.onBrowseClubs!),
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
            ButtonSegment(value: SupportedLocales.russian, label: Text(l.customerProfileLangRu)),
            ButtonSegment(value: SupportedLocales.tajik, label: Text(l.commonLangTg)),
            ButtonSegment(value: SupportedLocales.english, label: Text(l.customerProfileLangEn)),
          ],
          selected: {_locale},
          onSelectionChanged: _busy
              ? null
              : (selection) {
                  setState(() => _picked = selection.first);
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
        decoration: InputDecoration(labelText: l.commonPhone),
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
        decoration: InputDecoration(labelText: l.commonPhone),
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
        // Свой ключ: без него поле имени достаётся от поля телефона, и в вебе курсор в него не встаёт.
        key: const ValueKey('signin-name'),
        controller: _name,
        enabled: !_busy,
        autofocus: true,
        textCapitalization: TextCapitalization.words,
        autofillHints: const [AutofillHints.name],
        decoration: InputDecoration(labelText: l.commonName),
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
        child: Text(_busy ? l.commonSending : l.customerPhoneSend),
      ),
    ],
    _Step.code => [
      FilledButton(
        onPressed: _busy ? null : _submitCode,
        child: Text(_busy ? l.commonSigningIn : l.commonSignIn),
      ),
      const SizedBox(height: Space.s2),
      TextButton(
        onPressed: _busy || _resend.waiting ? null : _requestCode,
        child: Text(_resend.label(l)),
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

/// Что такое AFK4.NET — для того, кто открыл приложение впервые и ещё не решил, зачем ему
/// аккаунт. Три факта и дорога к клубам без входа: посмотреть цены и отзывы можно и так.
class _AboutNetwork extends StatelessWidget {
  const _AboutNetwork({required this.onBrowseClubs});

  final VoidCallback onBrowseClubs;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GroupHeader(l.customerSigninAboutTitle),
        _AboutLine(icon: Icons.person_outline, text: l.customerSigninAboutAccount),
        _AboutLine(icon: Icons.qr_code_2, text: l.customerSigninAboutQr),
        _AboutLine(icon: Icons.account_balance_wallet_outlined, text: l.customerSigninAboutMoney),
        const SizedBox(height: Space.s3),
        SecondaryButton(action: AppAction(l.customerSigninBrowseClubs, onBrowseClubs)),
      ],
    );
  }
}

class _AboutLine extends StatelessWidget {
  const _AboutLine({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.s2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: IconSize.md, color: theme.colorScheme.primary),
          const SizedBox(width: Space.s3),
          Expanded(child: Text(text, style: theme.textTheme.bodyMedium)),
        ],
      ),
    );
  }
}
