import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../shell/pressable.dart';
import '../theme/app_palette.dart';
import '../theme/app_theme.dart';
import 'halls_line.dart';
import 'opening_hours.dart';
import 'organization.dart';
import '../theme/space.dart';

/// Карточка клуба в витрине: фото зала, название поверх него, оценка, цена часа и адрес.
///
/// Клуб выбирают глазами. Строчка с названием отвечала только на вопрос «как называется» —
/// а игрок спрашивает «где это, сколько стоит и как там внутри». Поэтому карточка крупная и
/// начинается с фотографии: она отвечает на последний вопрос быстрее любого описания.
///
/// У сети из нескольких залов карточка говорит о сети, а не о первом её зале: адрес, часы и
/// описание принадлежат конкретному залу, и выданные за весь клуб они врут — игрок поехал бы
/// по адресу одного зала к часам другого. Про залы сети отвечают подробности, куда и уводит
/// «Подробнее»; свободные места чип считает по всем открытым залам и без того.
class ClubCard extends StatelessWidget {
  const ClubCard({
    super.key,
    required this.club,
    required this.onTap,
    this.onOpenReviews,
    this.onOpenDetails,
    this.distanceMeters,
    this.clock = DateTime.now,
  });

  final Organization club;
  final VoidCallback onTap;

  /// Сколько отсюда до ближайшего зала клуба. Не пусто только тогда, когда игрок сам попросил
  /// показать ближние: расстояние без спроса — это сообщение «мы знаем, где вы».
  final double? distanceMeters;

  /// Открыть отзывы. null — читать нечего (или некому показать): тогда оценка остаётся
  /// подписью и не притворяется кнопкой.
  final VoidCallback? onOpenReviews;

  /// Открыть подробности клуба: описание, залы с железом, расписание на неделю.
  final VoidCallback? onOpenDetails;

  /// Часы клуба сверяются с этим временем. Отдельный параметр — ради тестов: «открыто
  /// сейчас» иначе проверялось бы в час, когда идёт прогон.
  final DateTime Function() clock;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l = L.of(context);

    return Pressable(
      onPressed: onTap,
      borderRadius: BorderRadius.circular(AppTheme.radiusCard),
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: theme.colorScheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(AppTheme.radiusCard),
          border: Border.all(color: theme.colorScheme.outline),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _Cover(club: club, onOpenReviews: onOpenReviews),
            Padding(
              padding: const EdgeInsets.fromLTRB(Space.s4, Space.s3, Space.s4, Space.s4),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _AddressLine(club: club, distanceMeters: distanceMeters),
                  const SizedBox(height: Space.s3),
                  _OpeningLine(club: club, clock: clock),
                  _DescriptionLine(club: club),
                  // Цена и мест — то, ради чего игрок открывает карточку клуба на любом сервисе.
                  Wrap(
                    spacing: Space.s2,
                    runSpacing: Space.s2,
                    children: [
                      _Chip(
                        icon: Icons.payments_outlined,
                        label: club.pricePerHourFromMinorUnits == null
                            ? l.customerClubPickerPriceUnknown
                            : l.customerClubPickerPriceFrom(
                                formatMoney(
                                  club.pricePerHourFromMinorUnits!,
                                  club.currencyCode ?? defaultCurrencyCode,
                                  locale: Localizations.localeOf(
                                    context,
                                  ).languageCode,
                                ),
                              ),
                        highlighted: club.pricePerHourFromMinorUnits != null,
                      ),
                      ...?_seatsChip(context, club, clock()),
                      if (club.places.length > 1)
                        _Chip(
                          icon: Icons.apartment_outlined,
                          label: l.customerClubPickerMorePlaces(
                            club.places.length - 1,
                          ),
                        ),
                    ],
                  ),
                  // «Подробнее» — для того, кто уже присматривается: сравнивает железо и
                  // смотрит, работает ли клуб в субботу. В карточке этому места нет.
                  if (onOpenDetails != null)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton(
                        onPressed: onOpenDetails,
                        child: Text(l.customerClubPickerDetails),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Места клуба: сколько свободно у открытых сейчас залов — или сколько их всего, когда клуб
/// закрыт и свободны они все.
///
/// «40 мест» отвечает не на тот вопрос: сорок мест бывает и в забитом зале, а игрок выбирает
/// клуб, чтобы в него поехать. Пусто — клуб не сказал даже, сколько у него мест.
List<Widget>? _seatsChip(
  BuildContext context,
  Organization club,
  DateTime now,
) {
  final l = L.of(context);
  final open = club.seatsOpenNow(now);

  if (open == null) {
    return club.seatCount > 0
        ? [
            _Chip(
              icon: Icons.desktop_windows_outlined,
              label: l.customerClubPickerSeats(club.seatCount),
            ),
          ]
        : null;
  }

  return [
    open.free == 0
        ? _Chip(
            icon: Icons.do_not_disturb_on_outlined,
            label: l.customerClubPickerNoFreeSeats,
          )
        : _Chip(
            icon: Icons.desktop_windows_outlined,
            label: l.customerClubPickerFreeSeats(
              '${open.free}',
              '${open.total}',
            ),
            highlighted: true,
          ),
  ];
}

/// Фото зала с названием поверх него.
///
/// Фотографий может быть несколько — их листают: одна отвечает «как тут выглядит», остальные —
/// «а что ещё». Если фото нет вовсе, её место занимает фирменный градиент со знаком клуба:
/// пустой серый прямоугольник читался бы как ошибка загрузки, а не как «клуб не прислал фото».
class _Cover extends StatefulWidget {
  const _Cover({required this.club, this.onOpenReviews});

  final Organization club;
  final VoidCallback? onOpenReviews;

  @override
  State<_Cover> createState() => _CoverState();
}

class _CoverState extends State<_Cover> {
  final PageController _pages = PageController();
  int _page = 0;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = AppPalette.of(context);
    final photos = widget.club.photoUrls;

    return SizedBox(
      height: 150,
      width: double.infinity,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (photos.isEmpty)
            _CoverFallback(club: widget.club)
          else
            PageView.builder(
              controller: _pages,
              itemCount: photos.length,
              onPageChanged: (page) => setState(() => _page = page),
              itemBuilder: (context, index) => Image.network(
                photos[index],
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => _CoverFallback(club: widget.club),
                loadingBuilder: (context, child, progress) => progress == null
                    ? child
                    : _CoverFallback(club: widget.club),
              ),
            ),
          // Затемнение и подписи не перехватывают касания: под ними лента фото, и жест
          // листания должен доходить до неё.
          IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.center,
                  end: Alignment.bottomCenter,
                  colors: [palette.mediaScrim.withValues(alpha: 0), palette.mediaScrim],
                ),
              ),
            ),
          ),
          Positioned(
            left: 14,
            right: 14,
            bottom: 12,
            child: IgnorePointer(
              child: Text(
                widget.club.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.titleLarge?.copyWith(
                  color: palette.onMedia,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          // Точки-счётчик: без них не видно, что фото больше одного, и никто не листает.
          if (photos.length > 1)
            Positioned(
              right: 14,
              bottom: 14,
              child: IgnorePointer(
                child: _PhotoDots(count: photos.length, current: _page),
              ),
            ),
          // Плашка рисуется в 12 пунктах от края, а её зона касания — выше и ниже плашки: сама она
          // 28 пунктов в высоту, палец — нет. Отступ сверху поэтому меньше на разницу.
          Positioned(
            top: 12 - (AppTheme.minTouchTarget - _RatingBadge.visualHeight) / 2,
            right: 12,
            child: _RatingBadge(
              club: widget.club,
              onOpenReviews: widget.onOpenReviews,
            ),
          ),
        ],
      ),
    );
  }
}

/// Сколько фото и какое сейчас.
class _PhotoDots extends StatelessWidget {
  const _PhotoDots({required this.count, required this.current});

  final int count;
  final int current;

  @override
  Widget build(BuildContext context) {
    final onMedia = AppPalette.of(context).onMedia;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var index = 0; index < count; index++)
          Padding(
            padding: const EdgeInsets.only(left: Space.s1),
            child: Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: index == current ? onMedia : onMedia.withValues(alpha: 0.38),
              ),
            ),
          ),
      ],
    );
  }
}

class _CoverFallback extends StatelessWidget {
  const _CoverFallback({required this.club});

  final Organization club;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = theme.colorScheme.primary;
    final logo = club.logoUrl;

    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            accent.withValues(alpha: 0.32),
            theme.colorScheme.secondary.withValues(alpha: 0.26),
          ],
        ),
      ),
      child: Center(
        child: logo != null && logo.isNotEmpty
            ? Image.network(
                logo,
                height: 56,
                errorBuilder: (_, _, _) => _Monogram(club: club),
              )
            : _Monogram(club: club),
      ),
    );
  }
}

class _Monogram extends StatelessWidget {
  const _Monogram({required this.club});

  final Organization club;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Text(
      club.name.characters.first.toUpperCase(),
      // Буква стоит на подложке из цветов темы, а не на фото: в светлой теме подложка
      // бледная, и белая буква на ней пропала бы.
      style: theme.textTheme.displaySmall?.copyWith(
        color: theme.colorScheme.onSurface.withValues(alpha: 0.9),
        fontWeight: FontWeight.w700,
      ),
    );
  }
}

/// Оценка клуба. «Оценок пока нет» — не ноль звёзд: клуб, куда ещё никто не сходил, не хуже
/// клуба, который все ругают, и выглядеть хуже он не должен.
class _RatingBadge extends StatelessWidget {
  const _RatingBadge({required this.club, this.onOpenReviews});

  /// Высота нарисованной плашки при обычном размере шрифта.
  static const double visualHeight = 28;

  final Organization club;
  final VoidCallback? onOpenReviews;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = AppPalette.of(context);
    final l = L.of(context);
    final rating = club.rating;
    // Цифра отвечает «насколько хорошо», а на «почему» отвечают только слова игроков —
    // поэтому по оценке открываются отзывы. Пока их нет, открывать нечего.
    final openable = onOpenReviews != null && club.reviewCount > 0;

    final badge = DecoratedBox(
      decoration: BoxDecoration(
        color: palette.mediaScrim,
        borderRadius: BorderRadius.circular(AppTheme.radiusPill),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s2),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.star_rounded,
              size: IconSize.sm,
              color: rating == null ? palette.onMediaMuted : palette.ratingOnMedia,
            ),
            const SizedBox(width: Space.s1),
            Text(
              rating == null
                  ? l.customerClubPickerNoRating
                  : formatDecimal(rating, Localizations.localeOf(context).languageCode),
              style: theme.textTheme.labelMedium?.copyWith(color: palette.onMedia),
            ),
            if (rating != null && club.reviewCount > 0) ...[
              const SizedBox(width: Space.s2),
              Text(
                '·  ${club.reviewCount}',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: palette.onMediaMuted,
                ),
              ),
            ],
          ],
        ),
      ),
    );

    // Зона касания — не меньше минимума, плашка внутри неё по центру. Неоткрываемая оценка
    // занимает то же место, чтобы плашка не прыгала между клубами с отзывами и без.
    final area = ConstrainedBox(
      constraints: const BoxConstraints(
        minWidth: AppTheme.minTouchTarget,
        minHeight: AppTheme.minTouchTarget,
      ),
      child: Center(widthFactor: 1, heightFactor: 1, child: badge),
    );

    if (!openable) return area;

    return Semantics(
      button: true,
      label: l.customerReviewsTitle,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onOpenReviews,
        child: area,
      ),
    );
  }
}

class _AddressLine extends StatelessWidget {
  const _AddressLine({required this.club, this.distanceMeters});

  final Organization club;
  final double? distanceMeters;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Один зал — его адрес; сеть — сколько залов и в каких городах. Той же строкой, что и в
    // подробностях: два ответа на «где этот клуб» разъехались бы на первой же правке.
    final l = L.of(context);
    final text = hallsLine(l, club.places);
    if (text.isEmpty) return const SizedBox.shrink();

    // Километры с одним знаком: «3,2 км отсюда» человек примеряет на себя, «3247 м» — нет.
    final distance = distanceMeters == null
        ? null
        : l.customerClubPickerDistanceKm(
            formatDecimal(distanceMeters! / 1000, Localizations.localeOf(context).languageCode),
          );

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(
          Icons.place_outlined,
          size: IconSize.sm,
          color: theme.colorScheme.onSurfaceVariant,
        ),
        const SizedBox(width: Space.s2),
        Expanded(
          child: Text(
            distance == null ? text : '$text · $distance',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
      ],
    );
  }
}

/// Пара слов о клубе от владельца — то, чего не расскажут ни цена, ни адрес. Длинное описание
/// в карточку не помещаем: целиком его покажут подробности.
class _DescriptionLine extends StatelessWidget {
  const _DescriptionLine({required this.club});

  final Organization club;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Описание пишут залу, а не сети: у сети оно бы рассказывало про один зал от лица всех.
    final place = club.places.length == 1 ? club.places.single : null;
    final description = place?.description;
    if (description == null || description.isEmpty) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.s3),
      child: Text(
        description,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: theme.textTheme.bodyMedium,
      ),
    );
  }
}

/// Открыт ли клуб прямо сейчас. Семь строк расписания на карточке никто не читает, а
/// «открыто до 23:00» отвечает на единственный вопрос, который в этот момент задают.
class _OpeningLine extends StatelessWidget {
  const _OpeningLine({required this.club, required this.clock});

  final Organization club;
  final DateTime Function() clock;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    // «Открыто до 23:00» — про один зал. У сети залы закрываются в разное время, и часы
    // первого из них здесь звали бы к запертой двери соседнего; их показывают подробности.
    final place = club.places.length == 1 ? club.places.single : null;
    if (place == null) return const SizedBox.shrink();

    final now = openingNowLabel(l, place.workingHours, clock());
    if (now == null) return const SizedBox.shrink();
    final (text, open) = (now.text, now.open);

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.s3),
      child: Row(
        children: [
          Icon(
            open ? Icons.schedule : Icons.lock_clock,
            size: IconSize.sm,
            color: open
                ? theme.colorScheme.primary
                : theme.colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: Space.s2),
          Expanded(
            child: Text(
              text,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: open
                    ? theme.colorScheme.primary
                    : theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({
    required this.icon,
    required this.label,
    this.highlighted = false,
  });

  final IconData icon;
  final String label;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = highlighted
        ? theme.colorScheme.primary
        : theme.colorScheme.onSurfaceVariant;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: highlighted
            ? theme.colorScheme.primary.withValues(alpha: AppTheme.softTintAlpha)
            : theme.colorScheme.surface,
        borderRadius: BorderRadius.circular(AppTheme.radiusPill),
        border: Border.all(color: theme.colorScheme.outline),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s2),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: IconSize.xs, color: color),
            const SizedBox(width: Space.s2),
            // На крупном шрифте длинная подпись переносится внутри ярлыка, а не вылезает за
            // карточку.
            Flexible(
              child: Text(
                label,
                style: theme.textTheme.labelMedium?.copyWith(color: color),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
