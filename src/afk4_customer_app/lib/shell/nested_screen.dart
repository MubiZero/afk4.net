import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import 'app_scaffold.dart';
import 'load_failure.dart';
import 'skeleton.dart';

/// Вложенный экран с загрузкой: шапка, потянуть вниз и три состояния — скелет, сбой, готово.
///
/// Шесть экранов (друзья, кешбэк, приглашения, пакеты, события, магазин) собирали это каркас руками
/// и расходились в мелочах: у одного скелет другой высоты, у другого сбой не отличал «нет связи».
/// [body] равен `null`, пока данных нет: тогда показывается сбой, если он был ([failure]), иначе
/// скелет. [failure] — пойманная ошибка: плашка сама отличает потерю связи от поломки.
class NestedScreen extends StatelessWidget {
  const NestedScreen({
    super.key,
    required this.title,
    this.place,
    this.placeLogoUrl,
    required this.loadError,
    required this.onRetry,
    this.failure,
    this.onRefresh,
    this.skeleton,
    this.body,
    this.bottomNavigationBar,
  });

  final String title;

  /// Клуб, в котором игрок сейчас, — строкой над заголовком.
  final String? place;
  final String? placeLogoUrl;

  /// Что сказать, когда загрузка не удалась по вине сервера; про потерю связи плашка скажет сама.
  final String loadError;

  /// Повторить загрузку: кнопка в плашке сбоя.
  final VoidCallback onRetry;

  /// Ошибка загрузки, пока данных нет. `null` — загрузка идёт или уже удалась.
  final Object? failure;

  /// Потянуть вниз. `null` — экран не обновляется жестом.
  final Future<void> Function()? onRefresh;

  /// Свой скелет, если строки у экрана выше или ниже обычных.
  final Widget? skeleton;
  final Widget? body;
  final Widget? bottomNavigationBar;

  @override
  Widget build(BuildContext context) {
    final content = body ?? _placeholder(context);
    return Scaffold(
      appBar: nestedAppBar(context, title: title, place: place, placeLogoUrl: placeLogoUrl),
      body: onRefresh == null ? content : RefreshIndicator(onRefresh: onRefresh!, child: content),
      bottomNavigationBar: bottomNavigationBar,
    );
  }

  Widget _placeholder(BuildContext context) => failure == null
      ? skeleton ?? ListSkeleton(label: L.of(context).customerCommonLoading)
      : LoadFailure.fromError(failure, message: loadError, onRetry: onRetry);
}
