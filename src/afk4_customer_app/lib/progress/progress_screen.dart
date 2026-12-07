import 'package:flutter/material.dart';

import '../api/contracts.dart';
import '../api/dto_rules.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../shell/app_scaffold.dart';
import '../shell/load_failure.dart';
import '../theme/app_theme.dart';
import '../shell/group_header.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';

/// Стаж игрока: уровень, часы за ПК и достижения.
///
/// История визитов отвечает «когда я приходил», а этот экран — «сколько я всего наиграл».
/// Второй вопрос игроку интереснее, и до сих пор ответа на него в приложении не было.
class ProgressScreen extends StatefulWidget {
  const ProgressScreen({super.key, required this.api});

  final PlayerApiClient api;

  @override
  State<ProgressScreen> createState() => _ProgressScreenState();
}

class _ProgressScreenState extends State<ProgressScreen> {
  PlayerAchievementsDto? _data;
  bool _failed = false;
  bool _offline = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final data = await widget.api.getAchievements();
      if (!mounted) return;
      setState(() => _data = data);
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _offline = error.isOffline;
        _failed = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final data = _data;

    return AppScaffold(
      compact: true,
      title: l.customerProgressTitle,
      onRefresh: _load,
      slivers: [
        SliverPadding(
          padding: sectionPadding,
          sliver: SliverList.list(
            children: [
              if (_failed && data == null)
                _offline
                    ? LoadFailure.offline(message: l.customerErrorOffline, onRetry: _load)
                    : LoadFailure(message: l.customerProgressError, onRetry: _load)
              else if (data == null)
                ListSkeleton(rows: 3, rowHeight: 88, label: l.customerCommonLoading)
              else ...[
                LevelCard(data: data),
                const SizedBox(height: Space.s5),
                GroupHeader(l.customerProgressAchievements),
                for (final achievement in data.achievements) ...[
                  _AchievementTile(achievement: achievement),
                  const SizedBox(height: Space.s3),
                ],
              ],
            ],
          ),
        ),
      ],
    );
  }
}

/// Карточка уровня. Часы за ПК — то, что игрок про себя знает и без нас; ценность в том, что
/// они сложены и названы уровнем, а до следующего видно, сколько осталось.
class LevelCard extends StatelessWidget {
  const LevelCard({super.key, required this.data});

  final PlayerAchievementsDto data;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final toNext = data.minutesToNextLevel;

    return Container(
      padding: const EdgeInsets.all(Space.s5),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            theme.colorScheme.primary.withValues(alpha: 0.24),
            theme.colorScheme.secondary.withValues(alpha: 0.20),
          ],
        ),
        border: Border.all(color: theme.colorScheme.outline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.military_tech_outlined, color: theme.colorScheme.primary),
              const SizedBox(width: Space.s2),
              Text(
                l.customerProgressLevel('${data.level}'),
                style: theme.textTheme.headlineSmall,
              ),
            ],
          ),
          const SizedBox(height: Space.s2),
          Text(
            l.customerProgressHours(formatDurationMinutes(l, data.playedMinutes), data.visitCount),
            style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: Space.s1),
          Text(
            // Достигнут потолок — так и говорим. «До следующего уровня 0 ч» звучало бы как
            // подсчёт, который вот-вот сорвётся.
            toNext == null
                ? l.customerProgressMaxLevel
                : l.customerProgressToNext(formatDurationMinutes(l, toNext, rounding: DurationRounding.ceil)),
            style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.primary),
          ),
        ],
      ),
    );
  }
}

/// Одно достижение. Прогресс виден и до получения — иначе список выглядит как набор запертых
/// дверей без замочных скважин.
class _AchievementTile extends StatelessWidget {
  const _AchievementTile({required this.achievement});

  final PlayerAchievementDto achievement;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final unlocked = achievement.unlocked;
    final accent = unlocked ? theme.colorScheme.primary : theme.colorScheme.onSurfaceVariant;

    return Container(
      padding: const EdgeInsets.all(Space.s4),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(AppTheme.radiusControl),
        border: Border.all(color: theme.colorScheme.outline),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: accent.withValues(alpha: unlocked ? 0.18 : 0.08),
            ),
            child: Icon(_iconFor(achievement.code), size: IconSize.lg, color: accent),
          ),
          const SizedBox(width: Space.s3),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_titleFor(l, achievement.code), style: theme.textTheme.titleSmall),
                const SizedBox(height: Space.s1),
                Text(
                  _hintFor(l, achievement.code),
                  style: theme.textTheme.bodySmall
                      ?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                ),
              ],
            ),
          ),
          const SizedBox(width: Space.s3),
          if (unlocked)
            Icon(Icons.check_circle, color: theme.colorScheme.primary)
          else
            Text(
              l.customerProgressLocked('${achievement.progress}', '${achievement.target}'),
              style: theme.textTheme.labelMedium
                  ?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
        ],
      ),
    );
  }

  /// Коды достижений сервер присылает кодами, а подписи живут здесь — у них три языка.
  /// Незнакомый код (сервер новее приложения) показывается своим кодом, а не прячется:
  /// пропавшее достижение выглядело бы как потерянное.
  static String _titleFor(L l, String code) => switch (code) {
        PlayerAchievementCodes.firstVisit => l.customerAchievementFirstVisit,
        PlayerAchievementCodes.regular => l.customerAchievementRegular,
        PlayerAchievementCodes.veteran => l.customerAchievementVeteran,
        PlayerAchievementCodes.nightOwl => l.customerAchievementNightOwl,
        PlayerAchievementCodes.marathon => l.customerAchievementMarathon,
        PlayerAchievementCodes.reviewer => l.customerAchievementReviewer,
        _ => code,
      };

  static String _hintFor(L l, String code) => switch (code) {
        PlayerAchievementCodes.firstVisit => l.customerAchievementFirstVisitHint,
        PlayerAchievementCodes.regular => l.customerAchievementRegularHint,
        PlayerAchievementCodes.veteran => l.customerAchievementVeteranHint,
        PlayerAchievementCodes.nightOwl => l.customerAchievementNightOwlHint,
        PlayerAchievementCodes.marathon => l.customerAchievementMarathonHint,
        PlayerAchievementCodes.reviewer => l.customerAchievementReviewerHint,
        _ => '',
      };

  static IconData _iconFor(String code) => switch (code) {
        PlayerAchievementCodes.firstVisit => Icons.flag_outlined,
        PlayerAchievementCodes.regular => Icons.repeat_rounded,
        PlayerAchievementCodes.veteran => Icons.workspace_premium_outlined,
        PlayerAchievementCodes.nightOwl => Icons.nightlight_outlined,
        PlayerAchievementCodes.marathon => Icons.timer_outlined,
        PlayerAchievementCodes.reviewer => Icons.rate_review_outlined,
        _ => Icons.emoji_events_outlined,
      };
}
