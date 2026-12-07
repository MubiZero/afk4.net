import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../theme/app_theme.dart';
import '../shell/load_failure.dart';
import '../shell/group_header.dart';
import '../shell/skeleton.dart';
import '../shell/actions.dart';
import '../theme/space.dart';
import '../shell/app_scaffold.dart';
import '../shell/api_error_text.dart';

/// «Приведи друга».
///
/// Платит клуб и он же назначает суммы, поэтому условия приходят с сервера, а не зашиты сюда.
/// Деньги приходят не за код, а за первое настоящее пополнение друга — экран говорит об этом
/// прямо, иначе игрок ждёт бонус сразу после того, как назовёт код.
class ReferralScreen extends StatefulWidget {
  const ReferralScreen({super.key, required this.api, this.place, this.placeLogoUrl});

  final PlayerApiClient api;

  /// Клуб, в котором игрок сейчас, — строкой над заголовком, как у разделов.
  final String? place;
  final String? placeLogoUrl;

  @override
  State<ReferralScreen> createState() => _ReferralScreenState();
}

class _ReferralScreenState extends State<ReferralScreen> {
  PlayerReferralDto? _data;
  bool _failed = false;
  final TextEditingController _codeController = TextEditingController();
  bool _claiming = false;
  String? _claimError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await widget.api.getReferral();
      if (!mounted) return;
      setState(() {
        _data = data;
        _failed = false;
      });
    } on PlayerApiException {
      if (mounted) setState(() => _failed = _data == null);
    }
  }

  Future<void> _copyCode(String code) async {
    final l = L.of(context);
    await Clipboard.setData(ClipboardData(text: code));
    if (!mounted) return;
    unawaited(HapticFeedback.lightImpact());
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(l.customerReferralCopied)),
    );
  }

  Future<void> _claim() async {
    final l = L.of(context);
    final code = _codeController.text.trim();
    if (code.isEmpty) return;

    setState(() {
      _claiming = true;
      _claimError = null;
    });

    try {
      final name = await widget.api.claimReferralCode(code);
      if (!mounted) return;
      unawaited(HapticFeedback.lightImpact());
      setState(() => _claiming = false);
      _codeController.clear();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(name == null || name.isEmpty
            ? l.customerReferralClaimedPlain
            : l.customerReferralClaimed(name)),
      ));
      await _load();
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _claiming = false;
        // Каждая причина названа своим словом: выход из «это ваш код» и из «окно закрылось»
        // разный, и общая «не получилось» отправляет игрока гадать.
        _claimError = error.describe(l,
            codes: {
              ReferralErrorCodes.ownCode: l.customerReferralErrOwnCode,
              ReferralErrorCodes.alreadyClaimed: l.customerReferralErrAlready,
              ReferralErrorCodes.windowClosed: l.customerReferralErrWindow,
              ReferralErrorCodes.unknownCode: l.customerReferralErrUnknown,
              ReferralErrorCodes.disabled: l.customerReferralOff,
            },
            fallback: l.customerReferralErrGeneric);
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _claiming = false;
        _claimError = l.customerReferralErrGeneric;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    return Scaffold(
      appBar: nestedAppBar(context, title: l.customerReferralTitle, place: widget.place, placeLogoUrl: widget.placeLogoUrl),
      body: RefreshIndicator(onRefresh: _load, child: _body(l)),
    );
  }

  Widget _body(L l) {
    final theme = Theme.of(context);
    final data = _data;

    if (data == null) {
      return _failed
          ? LoadFailure(message: l.customerReferralLoadError, onRetry: _load)
          : ListSkeleton(label: l.customerCommonLoading);
    }

    if (!data.enabled) {
      return ListView(
        padding: const EdgeInsets.all(Space.s6),
        children: [
          Text(
            l.customerReferralOff,
            style: theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
        ],
      );
    }

    final locale = Localizations.localeOf(context).languageCode;
    String money(int minor) => formatMoney(minor, data.currencyCode, locale: locale);

    return ListView(
      padding: const EdgeInsets.all(Space.s4),
      children: [
        _CodeCard(code: data.code ?? '', onCopy: () => _copyCode(data.code ?? '')),
        const SizedBox(height: Space.s5),
        GroupHeader(l.customerReferralHow),
        _Step(number: '1', text: l.customerReferralStepShare),
        _Step(
          number: '2',
          text: data.minimumTopUpMinorUnits > 0
              ? l.customerReferralStepTopUp(money(data.minimumTopUpMinorUnits))
              : l.customerReferralStepTopUpAny,
        ),
        _Step(
          number: '3',
          text: l.customerReferralStepReward(
            money(data.referrerBonusMinorUnits),
            money(data.inviteeBonusMinorUnits),
          ),
        ),
        const SizedBox(height: Space.s6),
        GroupHeader(l.customerReferralMine),
        _StatsRow(
          invited: data.invitedCount,
          rewarded: data.rewardedCount,
          earned: money(data.earnedMinorUnits),
        ),
        const SizedBox(height: Space.s6),
        if (data.hasClaimedCode)
          Text(
            l.customerReferralAlreadyInvited,
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          )
        else if (data.canClaimCode) ...[
          GroupHeader(l.customerReferralHaveCode),
          TextField(
            controller: _codeController,
            textCapitalization: TextCapitalization.characters,
            decoration: InputDecoration(
              labelText: l.customerReferralEnterCode,
              errorText: _claimError,
            ),
          ),
          const SizedBox(height: Space.s3),
          PrimaryButton(
            action: AppAction(
              _claiming ? l.customerReferralClaiming : l.customerReferralClaim,
              _claiming ? null : _claim,
            ),
          ),
        ] else
          Text(
            l.customerReferralWindowClosedNote,
            style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
      ],
    );
  }
}

class _CodeCard extends StatelessWidget {
  const _CodeCard({required this.code, required this.onCopy});

  final String code;
  final VoidCallback onCopy;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        border: Border.all(color: theme.colorScheme.primary.withValues(alpha: 0.5)),
        color: theme.colorScheme.surface,
      ),
      padding: const EdgeInsets.all(Space.s5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            l.customerReferralYourCode,
            style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: Space.s3),
          Text(
            code,
            // Разрядка: код переписывают от руки и называют голосом, и слипшиеся знаки
            // читаются с ошибкой.
            style: theme.textTheme.displaySmall?.copyWith(letterSpacing: 4),
          ),
          const SizedBox(height: Space.s3),
          SecondaryButton(action: AppAction(l.customerReferralCopy, onCopy, icon: Icons.copy_outlined)),
        ],
      ),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.number, required this.text});

  final String number;
  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.s3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CircleAvatar(
            radius: 12,
            backgroundColor: theme.colorScheme.primary.withValues(alpha: 0.18),
            child: Text(number, style: theme.textTheme.labelMedium),
          ),
          const SizedBox(width: Space.s3),
          Expanded(child: Text(text, style: theme.textTheme.bodyMedium)),
        ],
      ),
    );
  }
}

class _StatsRow extends StatelessWidget {
  const _StatsRow({required this.invited, required this.rewarded, required this.earned});

  final int invited;
  final int rewarded;
  final String earned;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    Widget cell(String value, String label) => Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(value, style: theme.textTheme.titleLarge),
              Text(
                label,
                style:
                    theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
              ),
            ],
          ),
        );

    return Row(
      children: [
        cell('$invited', l.customerReferralInvited),
        // «Пришло» и «дошло до пополнения» — разные числа, и второе объясняет, почему денег
        // меньше, чем друзей.
        cell('$rewarded', l.customerReferralRewarded),
        cell(earned, l.customerReferralEarned),
      ],
    );
  }
}
