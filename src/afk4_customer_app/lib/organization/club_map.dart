import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../l10n/app_localizations.dart';
import '../theme/app_palette.dart';
import '../theme/app_theme.dart';
import 'organization.dart';
import '../theme/space.dart';

/// Поля кадра карты. Снизу больше: там подсказка с авторством карты, и точка под ней не нажимается.
const _fitPadding = EdgeInsets.fromLTRB(48, 48, 48, 88);

/// Карта клубов. Список отвечает «какие клубы есть», карта — «какой из них рядом», и второй
/// вопрос игрок задаёт чаще: до клуба надо доехать.
///
/// Точки ставятся по координатам, которые владелец задаёт в профиле филиала. Клуб без
/// координат из каталога не исчезает — его просто нет на карте, и об этом сказано прямо.
class ClubMap extends StatelessWidget {
  const ClubMap({super.key, required this.clubs, required this.onSelected});

  final List<Organization> clubs;
  final ValueChanged<Organization> onSelected;

  List<(Organization, ClubPlace)> get _points => [
    for (final club in clubs)
      for (final place in club.places)
        if (place.hasPoint) (club, place),
  ];

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final points = _points;

    if (points.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Space.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.map_outlined,
                size: IconSize.state,
                color: theme.colorScheme.onSurfaceVariant,
              ),
              const SizedBox(height: Space.s3),
              Text(
                l.customerClubPickerMapEmpty,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Semantics(
      label: l.a11yClubMap,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppTheme.radiusMedia),
        child: Stack(
          children: [
            FlutterMap(
              options: MapOptions(
                // Подложка под тайлами — цвет приложения: пока тайлы едут, карта не должна
                // светиться серым листом посреди тёмного экрана.
                backgroundColor: theme.colorScheme.surface,
                // Масштаб подбирается под разброс точек, а не задаётся числом: с двумя
                // клубами в разных городах любой фиксированный зум оставляет один из них
                // за кадром — и карта выглядит пустой при полном каталоге.
                initialCameraFit: CameraFit.bounds(
                  bounds: LatLngBounds.fromPoints([
                    for (final (_, place) in points) LatLng(place.latitude!, place.longitude!),
                  ]),
                  // Снизу запас больше: там лежит подсказка с авторством карты, и точка,
                  // попавшая под неё, не нажимается.
                  padding: _fitPadding,
                  maxZoom: 15,
                ),
                interactionOptions: const InteractionOptions(
                  // Вращение выключено: на карте города оно только сбивает, а вернуть север
                  // на место игроку нечем.
                  flags:
                      InteractiveFlag.pinchZoom |
                      InteractiveFlag.drag |
                      InteractiveFlag.doubleTapZoom,
                ),
              ),
              children: [
                TileLayer(
                  urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                  // OpenStreetMap просит указывать приложение в User-Agent и показывать
                  // авторство — оно ниже, в углу карты.
                  userAgentPackageName: 'net.afk4.customer',
                  tileProvider: NetworkTileProvider(),
                ),
                MarkerLayer(
                  markers: [
                    for (final (club, place) in points)
                      Marker(
                        point: LatLng(place.latitude!, place.longitude!),
                        width: AppTheme.minTouchTarget,
                        height: AppTheme.minTouchTarget,
                        child: _Pin(club: club, place: place, onTap: () => onSelected(club)),
                      ),
                  ],
                ),
              ],
            ),
            Positioned(
              left: 12,
              right: 12,
              bottom: 12,
              child: _MapFooter(hint: l.customerClubPickerMapHint),
            ),
          ],
        ),
      ),
    );
  }
}

/// Точка клуба. Подпись рядом с точкой не рисуем: на карте города подписи налезают друг на
/// друга, а название клуба игрок увидит по нажатию.
class _Pin extends StatelessWidget {
  const _Pin({required this.club, required this.place, required this.onTap});

  final Organization club;
  final ClubPlace place;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Tooltip(
      message: place.address == null ? club.name : '${club.name} · ${place.address}',
      // Нажимается вся ячейка, а не только нарисованный кружок: без этого касание у края
      // точки проходило насквозь и двигало карту.
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Center(
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: theme.colorScheme.primary,
              shape: BoxShape.circle,
              // Обводка отделяет точку от любой подложки карты — светлой улицы и тёмного парка.
              border: Border.all(color: AppPalette.of(context).onMedia, width: 2),
              boxShadow: [
                BoxShadow(
                  color: theme.colorScheme.shadow.withValues(alpha: 0.4),
                  blurRadius: 8,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Icon(
              Icons.sports_esports,
              size: IconSize.md,
              color: theme.colorScheme.onPrimary,
            ),
          ),
        ),
      ),
    );
  }
}

class _MapFooter extends StatelessWidget {
  const _MapFooter({required this.hint});

  final String hint;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.colorScheme.surface.withValues(alpha: AppTheme.panelAlpha),
        borderRadius: BorderRadius.circular(AppTheme.radiusTile),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s2),
        child: Row(
          children: [
            Expanded(child: Text(hint, style: theme.textTheme.labelMedium)),
            // Авторство карты. Требование лицензии OpenStreetMap, а не украшение.
            Text(
              '© OpenStreetMap',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
