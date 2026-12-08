import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// Карточка с рамкой: подложка, скругление и контур берутся из `cardTheme`, а не пишутся заново.
///
/// Тринадцать мест рисовали ту же рамку вручную (цвет, `radiusCard`, контур `outline`) и по-разному
/// ошибались в мелочах: где-то забывали обрезать картинку по углам, где-то брали другое скругление.
/// Правка темы теперь меняет все карточки разом. Отклонения от темы названы, а не вписаны
/// числами: [compact] — скругление мелких плиток, [color] и [borderColor] — подсветка состояния.
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.padding = EdgeInsets.zero,
    this.compact = false,
    this.color,
    this.borderColor,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;

  /// Скругление мелких плиток (`radiusControl`), а не больших карточек (`radiusCard`).
  final bool compact;

  /// Подложка вместо цвета карточки из темы; `Colors.transparent` — карточка-рамка без заливки.
  final Color? color;

  /// Контур вместо `outline`: рамка-подсказка («пакет действует», «ваш код»).
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final themed = theme.cardTheme.shape;
    final base = themed is RoundedRectangleBorder
        ? themed
        : RoundedRectangleBorder(
            side: BorderSide(color: theme.colorScheme.outline),
            borderRadius: BorderRadius.circular(AppTheme.radiusCard),
          );

    return Card(
      color: color,
      shape: compact || borderColor != null
          ? RoundedRectangleBorder(
              side: borderColor == null ? base.side : base.side.copyWith(color: borderColor),
              borderRadius: compact
                  ? BorderRadius.circular(AppTheme.radiusControl)
                  : base.borderRadius,
            )
          : base,
      child: Padding(padding: padding, child: child),
    );
  }
}
