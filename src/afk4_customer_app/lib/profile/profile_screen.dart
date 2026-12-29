import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../push/push_service.dart';
import '../l10n/app_localizations.dart';
import '../format/phone.dart';
import '../shell/app_scaffold.dart';
import '../shell/load_failure.dart';
import '../theme/brand_mark.dart';
import 'phone_change_sheet.dart';
import 'pin_sheet.dart';
import '../shell/app_card.dart';
import '../shell/app_sheet.dart';
import '../shell/actions.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';
import '../shell/group_header.dart';
import '../shell/language_picker.dart';
import '../shell/api_error_text.dart';

/// Профиль: кто вошёл, чем садиться за ПК, на каком языке говорить, в каком оформлении
/// показываться, и выходы — из аккаунта и из клуба.
///
/// Имя, номер и PIN принадлежат человеку и одинаковы во всех клубах сети. Рассылка — дело
/// клуба, поэтому её карточка появляется, только когда счёт в клубе уже есть.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({
    super.key,
    required this.api,
    this.person,
    this.accountOpen = true,
    this.push,
    required this.onSignOut,
    required this.onChangeClub,
    required this.onLocaleChanged,
    this.themeMode = ThemeMode.dark,
    this.onThemeModeChanged,
    this.onPhoneVerified,
    this.onPersonChanged,
  });

  final PlayerApiClient api;

  /// Личность: имя, номер и признак «PIN задан». null — список клубов не спросился, тогда
  /// экран обходится клубным профилем, как раньше.
  final MePersonDto? person;

  /// Есть ли у игрока счёт в этом клубе. Пока нет, клубного профиля не существует.
  final bool accountOpen;

  /// Уведомления на телефон. null — платформа их не поддерживает (веб, тесты).
  final PushService? push;
  final VoidCallback onSignOut;
  final VoidCallback onChangeClub;
  final ValueChanged<Locale> onLocaleChanged;

  /// Текущее оформление и его смена. Смена null — карточки выбора нет: выбирать некому.
  final ThemeMode themeMode;
  final ValueChanged<ThemeMode>? onThemeModeChanged;

  /// Номер подтвердили отсюда — оболочке пора считать игрока подтверждённым.
  final VoidCallback? onPhoneVerified;

  /// Личность изменилась — имя, язык или PIN. Оболочке пора перечитать её.
  final Future<void> Function()? onPersonChanged;

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

enum _Load { loading, failed, ready }

class _ProfileScreenState extends State<ProfileScreen> {
  _Load _state = _Load.loading;
  Object? _failure;
  PlayerProfileDto? _profile;
  bool _saving = false;
  bool _pushEnabled = false;
  bool _deleting = false;

  /// Удаление спрашивается отдельно и называет последствие: восстановить учётную запись нельзя,
  /// а деньги и долг остаются вопросом к клубу, а не к кнопке.
  Future<void> _confirmDelete() async {
    final l = L.of(context);
    final confirmed = await confirmAction(
      context,
      title: l.customerProfileDeleteTitle,
      body: l.customerProfileDeleteBody,
      cancelLabel: l.commonCancel,
      confirmLabel: l.commonDelete,
      // Восстановить учётную запись нельзя — единственное по-настоящему необратимое действие
      // в приложении, и подтверждение у него красное и залитое, а не тихая ссылка.
      irreversible: true,
    );
    if (!confirmed || !mounted) return;
    await _delete();
  }

  Future<void> _delete() async {
    final l = L.of(context);
    setState(() => _deleting = true);
    try {
      await widget.api.deleteAccount();
      if (!mounted) return;
      widget.onSignOut();
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      // Причина отказа приходит кодом, и каждая из них — разный следующий шаг человека: забрать
      // остаток, погасить долг или встать из-за ПК. Одна надпись «не удалось» не помогла бы ни в
      // одном из трёх случаев.
      final message = error.describe(
        l,
        codes: {
          PlayerAccountDeletionBlockerNames.remainingBalance: l.customerProfileDeleteBlockedBalance,
          PlayerAccountDeletionBlockerNames.outstandingDebt: l.customerProfileDeleteBlockedDebt,
          PlayerAccountDeletionBlockerNames.activeSession: l.customerProfileDeleteBlockedSession,
        },
        fallback: l.customerProfileDeleteError,
      );
      showToast(context, message);
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  @override
  void initState() {
    super.initState();
    _load();
    _readPushState();
  }

  @override
  void didUpdateWidget(ProfileScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.accountOpen && !oldWidget.accountOpen) _load();
  }

  Future<void> _readPushState() async {
    final push = widget.push;
    if (push == null || !push.isSupported) return;
    final enabled = await push.isEnabled();
    if (mounted) setState(() => _pushEnabled = enabled);
  }

  /// Включение может не состояться: система вправе отказать в разрешении. Тогда переключатель
  /// возвращается назад — врать игроку, что уведомления включены, хуже, чем не включить их.
  Future<void> _togglePush(bool value) async {
    final push = widget.push;
    if (push == null) return;

    setState(() => _saving = true);
    var enabled = false;
    if (value) {
      enabled = await push.enable();
    } else {
      await push.disable();
    }
    if (!mounted) return;
    setState(() {
      _pushEnabled = enabled;
      _saving = false;
    });
  }

  Future<void> _load() async {
    // В клубе, где счёта ещё нет, клубного профиля тоже нет — и это не сбой. Экран при этом
    // работает: имя, PIN и язык принадлежат человеку, а не заведению.
    if (!widget.accountOpen) {
      setState(() {
        _profile = null;
        _state = _Load.ready;
      });
      return;
    }

    // Ожидание показываем только когда показывать больше нечего. Экран перечитывает себя при
    // возврате на вкладку, и подмена готового профиля спиннером читается как сбой — человек
    // видел свои данные секунду назад.
    if (_profile == null) setState(() => _state = _Load.loading);
    try {
      final profile = await widget.api.getProfile();
      if (!mounted) return;
      setState(() {
        _profile = profile;
        _state = _Load.ready;
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      if (error.isNoAccountInClub) {
        setState(() {
          _profile = null;
          _state = _Load.ready;
        });
        return;
      }
      // Веб оставлял на экране вечный скелет: непонятно, грузится или сломалось.
      setState(() {
        _failure = error;
        _state = _Load.failed;
      });
    }
  }

  /// Язык применяется сразу, не дожидаясь сервера: это настройка интерфейса, и заминка
  /// в сети не повод показывать игроку чужой язык. На сервер он уходит как предпочтение —
  /// им пользуются письма и уведомления.
  ///
  /// Язык принадлежит человеку, а не клубу: выбрав его в одном заведении, игрок не должен
  /// выбирать заново в соседнем.
  Future<void> _chooseLanguage(String code) async {
    widget.onLocaleChanged(Locale(code));

    final person = widget.person;
    if (person == null) {
      await _save(preferredLocale: code);
      return;
    }

    setState(() => _saving = true);
    try {
      await widget.api.updateMe(preferredLocale: code);
      await widget.onPersonChanged?.call();
      if (mounted) showToast(context, lookupL(Locale(code)).customerProfileSaved);
    } on PlayerApiException catch (error) {
      if (mounted) showToast(context, _saveProblem(lookupL(Locale(code)), error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _save({String? preferredLocale, bool? marketingOptIn}) async {
    // Меняли язык — отвечаем уже на новом: перерисовки с ним к этой минуте может ещё не быть.
    final l = preferredLocale == null ? L.of(context) : lookupL(Locale(preferredLocale));
    setState(() => _saving = true);
    try {
      final updated = await widget.api.updateProfile(
        preferredLocale: preferredLocale,
        marketingOptIn: marketingOptIn,
      );
      if (!mounted) return;
      setState(() => _profile = updated);
      showToast(context, l.customerProfileSaved);
    } on PlayerApiException catch (error) {
      if (mounted) showToast(context, _saveProblem(l, error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Причина отказа словами: сервер отличает негодное имя от неподдержанного языка, и человеку
  /// от этого сразу видно, что именно поправить.
  static String _saveProblem(L l, PlayerApiException error) => error.describe(
    l,
    codes: {
      PlayerProfileErrorCodeNames.invalidDisplayName: l.customerProfileErrName,
      PlayerProfileErrorCodeNames.unsupportedLocale: l.customerProfileErrLocale,
    },
    fallback: l.customerProfileSaveError,
  );

  Future<void> _changeName(MePersonDto person) async {
    final l = L.of(context);
    final saved = await showAppSheet<bool>(
      context,
      (_) => _NameSheet(api: widget.api, person: person),
    );
    if (saved != true || !mounted) return;

    showToast(context, l.customerProfileSaved);
    await widget.onPersonChanged?.call();
    if (mounted) await _load();
  }

  /// Смена номера аккаунта: код на новый номер и PIN. Номер принадлежит человеку, поэтому карточки
  /// во всех клубах переезжают вместе с ним. PIN подтверждает смену, и без него просим задать его
  /// сначала, а не отказываем в конце. Свежим PIN номер сразу не меняют (сервер выдерживает сутки),
  /// поэтому после задания PIN лист смены не открывается: он отказал бы сразу.
  Future<void> _changePhone(MePersonDto person) async {
    final l = L.of(context);
    if (!person.pinSet) {
      final proceed = await confirmAction(
        context,
        title: l.customerPhoneChangeNeedsPinTitle,
        body: l.customerPhoneChangeNeedsPinBody,
        cancelLabel: l.commonCancel,
        confirmLabel: l.customerPinSet,
      );
      if (!proceed || !mounted) return;
      await _changePin(false, person.phoneNumber);
      return;
    }

    final changed = await showAppSheet<bool>(context, (_) => PhoneChangeSheet(api: widget.api));
    if (changed != true || !mounted) return;

    showToast(context, l.customerPhoneChangeDone);
    widget.onPhoneVerified?.call();
    await widget.onPersonChanged?.call();
    if (mounted) await _load();
  }

  /// PIN задают здесь и только здесь: клуб сетевой PIN не назначает, а SMS на это не тратится.
  Future<void> _changePin(bool pinSet, String? phoneNumber) async {
    final l = L.of(context);
    final saved = await showAppSheet<bool>(
      context,
      (_) => PinSheet(api: widget.api, pinSet: pinSet, phoneNumber: phoneNumber),
    );
    if (saved != true || !mounted) return;

    showToast(context, l.customerPinDone);
    await widget.onPersonChanged?.call();
  }

  /// День рождения — по желанию: клуб поздравит, а игры с возрастом откроются по нему. Выбор
  /// календарём, а не вводом цифр: «03.04» по-разному читают в разных странах.
  Future<void> _chooseBirthDate(String? current) async {
    final l = L.of(context);
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      // Календарь открывается на взрослом годе: игроки клуба чаще всего взрослые, и листать от
      // сегодняшнего дня назад два десятка лет никому не нужно.
      initialDate: current != null
          ? DateTime.parse(current)
          : DateTime(now.year - 18, now.month, now.day),
      firstDate: DateTime(now.year - PlayerBirthDateLimits.maxAge),
      lastDate: DateTime(now.year - PlayerBirthDateLimits.minAge, now.month, now.day),
      initialDatePickerMode: DatePickerMode.year,
      helpText: l.commonBirthday,
    );
    if (picked == null || !mounted) return;
    await _saveBirthDate(toIsoDate(picked));
  }

  Future<void> _saveBirthDate(String? birthDate) async {
    final l = L.of(context);
    setState(() => _saving = true);
    try {
      await widget.api.setBirthDate(birthDate);
      await widget.onPersonChanged?.call();
      if (mounted) showToast(context, l.customerProfileSaved);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      showToast(
        context,
        error.describe(
          l,
          codes: {PlayerProfileErrorCodeNames.invalidBirthDate: l.customerProfileBirthdayInvalid},
          fallback: l.customerProfileSaveError,
        ),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return AppScaffold(
      title: l.commonProfile,
      slivers: [
        SliverPadding(
          padding: sectionPadding,
          sliver: SliverList.list(
            children: switch (_state) {
              _Load.loading => [ListSkeleton(rows: 4, rowHeight: 96, label: l.a11yLoadingProfile)],
              _Load.failed => [
                LoadFailure.fromError(
                  _failure,
                  message: l.customerProfileLoadError,
                  onRetry: _load,
                ),
              ],
              _Load.ready => _body(l, theme, _profile),
            },
          ),
        ),
      ],
    );
  }

  /// Карточки вместо одного столбца контролов: кто я, чем сажусь за ПК, как со мной говорить,
  /// как отсюда выйти. Раньше настройка языка и кнопка выхода отличались друг от друга только
  /// текстом, и глазу не за что было зацепиться при беглом просмотре.
  List<Widget> _body(L l, ThemeData theme, PlayerProfileDto? profile) {
    final current = context.languageCode;
    final person = widget.person;

    // Имя и номер — человека, а не клубной карточки: в соседнем заведении они те же самые.
    // У заведённого клубом игрока имя аккаунта бывает пустым — тогда то, под которым его знает клуб.
    final ownName = person?.displayName ?? '';
    final displayName = ownName.isNotEmpty ? ownName : profile?.displayName ?? '';
    final phoneNumber = person?.phoneNumber ?? profile?.phoneNumber;
    final phoneVerified = person?.phoneVerified ?? profile?.phoneVerified ?? false;
    final pinSet = person?.pinSet ?? false;

    return [
      _Group(
        children: [
          Text(displayName, style: theme.textTheme.headlineSmall),
          const SizedBox(height: Space.s1),
          Text(
            phoneNumber == null ? missingValue : displayPhone(phoneNumber),
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
          // Подтверждённость номера — не украшение: от неё зависят пополнение и брони,
          // поэтому видно и состояние, и способ его изменить.
          Text(
            phoneVerified ? l.customerProfilePhoneNote : l.customerProfilePhoneUnverified,
            style: theme.textTheme.bodySmall?.copyWith(
              color: phoneVerified ? theme.colorScheme.onSurfaceVariant : theme.colorScheme.error,
            ),
          ),
          // С личностью имя и номер меняются для всего аккаунта, и клуб для этого не нужен.
          if (person != null) ...[
            const SizedBox(height: Space.s3),
            SecondaryButton(
              action: AppAction(
                l.customerProfileEditName,
                _saving ? null : () => _changeName(person),
              ),
            ),
            const SizedBox(height: Space.s2),
            SecondaryButton(
              action: AppAction(
                l.customerProfileChangePhone,
                _saving ? null : () => _changePhone(person),
              ),
            ),
          ],
        ],
      ),
      const SizedBox(height: Space.s3),
      // PIN — своей карточкой: это единственное место во всей системе, где его задают, и
      // выглядеть строкой настроек оно не должно.
      if (person != null) ...[
        _Group(
          children: [
            Text(l.customerPinTitle, style: theme.textTheme.titleMedium),
            const SizedBox(height: Space.s1),
            Text(
              pinSet ? l.customerPinStateSet : l.customerPinStateUnset,
              style: theme.textTheme.bodySmall?.copyWith(
                color: pinSet ? theme.colorScheme.onSurfaceVariant : theme.colorScheme.error,
              ),
            ),
            const SizedBox(height: Space.s1),
            Text(
              l.customerPinIntro,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: Space.s3),
            SecondaryButton(
              action: AppAction(
                pinSet ? l.commonPinChange : l.customerPinSet,
                _saving ? null : () => _changePin(pinSet, phoneNumber),
              ),
            ),
          ],
        ),
        const SizedBox(height: Space.s3),
      ],
      if (person != null) ...[
        _Group(
          children: [
            Text(l.commonBirthday, style: theme.textTheme.titleMedium),
            const SizedBox(height: Space.s1),
            Text(
              person.birthDate != null
                  ? formatCalendarDate(person.birthDate!, current)
                  : l.customerProfileBirthdayUnset,
              style: theme.textTheme.bodyMedium,
            ),
            const SizedBox(height: Space.s1),
            Text(
              l.customerProfileBirthdayHint,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: Space.s3),
            SecondaryButton(
              action: AppAction(
                person.birthDate != null
                    ? l.customerProfileBirthdayChange
                    : l.customerProfileBirthdaySet,
                _saving ? null : () => _chooseBirthDate(person.birthDate),
              ),
            ),
            if (person.birthDate != null)
              TertiaryButton(
                action: AppAction(
                  l.customerProfileBirthdayClear,
                  _saving ? null : () => _saveBirthDate(null),
                ),
              ),
          ],
        ),
        const SizedBox(height: Space.s3),
      ],
      _Group(
        children: [
          GroupHeader(l.commonPlayerLanguage),
          // Таджикский здесь наравне с остальными: приложение работает в Таджикистане, и
          // веб-версия, предлагавшая только русский и английский, просто теряла эту часть
          // аудитории.
          LanguagePicker(selected: current, onSelected: _saving ? null : _chooseLanguage),
        ],
      ),
      const SizedBox(height: Space.s3),
      // Оформление — настройка этого телефона, а не человека: сервер о ней не знает, ждать
      // нечего. Поэтому переключатель не блокируется, пока сохраняется язык.
      if (widget.onThemeModeChanged case final onThemeModeChanged?) ...[
        _Group(
          children: [
            GroupHeader(l.customerProfileTheme),
            SegmentedButton<ThemeMode>(
              // Как у языка: с галочкой на телефоне 360 px названия рвались посреди слова.
              showSelectedIcon: false,
              segments: [
                ButtonSegment(value: ThemeMode.system, label: Text(l.customerProfileThemeSystem)),
                ButtonSegment(value: ThemeMode.dark, label: Text(l.customerProfileThemeDark)),
                ButtonSegment(value: ThemeMode.light, label: Text(l.customerProfileThemeLight)),
              ],
              selected: {widget.themeMode},
              onSelectionChanged: (selection) => onThemeModeChanged(selection.first),
            ),
          ],
        ),
        const SizedBox(height: Space.s3),
      ],
      // Рассылка — своей карточкой, а не хвостом языковой: заголовок «Язык» над переключателем
      // об акциях обещал не то, что под ним стоит.
      // Пуши — отдельно от рассылки: это разные вещи. Рассылка про акции, пуши про то, что
      // сессия кончается через десять минут. Выключение здесь настоящее: устройство снимается
      // с сервера, а не просто прячется флажком.
      if (widget.push?.isSupported ?? false) ...[
        _Group(
          children: [
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(l.customerProfilePush),
              subtitle: Text(l.customerProfilePushNote),
              value: _pushEnabled,
              onChanged: _saving ? null : _togglePush,
            ),
          ],
        ),
        const SizedBox(height: Space.s3),
      ],
      // Рассылка — дело клуба: она про его акции, и до счёта в нём соглашаться не на что.
      if (profile != null) ...[
        _Group(
          children: [
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(l.customerProfileMarketing),
              value: profile.marketingOptIn,
              onChanged: _saving ? null : (value) => _save(marketingOptIn: value),
            ),
          ],
        ),
        const SizedBox(height: Space.s3),
      ],
      _Group(
        children: [
          SecondaryButton(action: AppAction(l.customerClubPickerChange, widget.onChangeClub)),
          const SizedBox(height: Space.s2),
          SecondaryButton(action: AppAction(l.commonSignOut, widget.onSignOut)),
          const SizedBox(height: Space.s2),
          TertiaryButton(
            action: AppAction(
              l.customerProfileDeleteAccount,
              _deleting ? null : _confirmDelete,
              danger: true,
            ),
          ),
        ],
      ),
      // Чей это продукт. Приложение носит цвет и знак клуба — игрок пришёл к нему, а не к
      // нам, — поэтому наш знак стоит здесь: в самом низу настроек, где подпись платформы
      // никому не мешает и никого не путает.
      const SizedBox(height: Space.s6),
      Center(
        child: Column(
          children: [
            const BrandMark(size: 30),
            const SizedBox(height: Space.s2),
            Text(
              l.customerProfilePoweredBy,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          ],
        ),
      ),
    ];
  }
}

/// Группа настроек одной карточкой. Соседство внутри карточки говорит «это об одном», и
/// говорит дешевле, чем заголовки над каждой строкой.
class _Group extends StatelessWidget {
  const _Group({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) => AppCard(
    padding: const EdgeInsets.all(Space.s4),
    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
  );
}

/// Имя человека: его видит администратор клуба. Одно на все клубы сети.
class _NameSheet extends StatefulWidget {
  const _NameSheet({required this.api, required this.person});

  final PlayerApiClient api;
  final MePersonDto person;

  @override
  State<_NameSheet> createState() => _NameSheetState();
}

class _NameSheetState extends State<_NameSheet> {
  late final _name = TextEditingController(text: widget.person.displayName);
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = L.of(context);
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = l.customerSigninNameError);
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.updateMe(displayName: name, preferredLocale: widget.person.preferredLocale);
      if (mounted) Navigator.of(context).pop(true);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = _ProfileScreenState._saveProblem(l, error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);

    return AppSheet(
      title: l.customerProfileEditName,
      content: [
        TextField(
          controller: _name,
          enabled: !_saving,
          autofocus: true,
          textCapitalization: TextCapitalization.words,
          autofillHints: const [AutofillHints.name],
          decoration: InputDecoration(labelText: l.commonName),
          onSubmitted: (_) => _save(),
        ),
      ],
      actions: ActionStack(error: _error, primary: AppAction(l.commonSave, _saving ? null : _save)),
    );
  }
}
