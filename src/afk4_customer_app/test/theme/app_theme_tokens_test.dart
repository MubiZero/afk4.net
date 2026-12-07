import 'dart:io';

import 'package:afk4_customer_app/theme/app_theme.dart';
import 'package:afk4_customer_app/theme/tokens.g.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Цвета темы берутся из `packages/tokens/tokens.css` через генерацию: оболочка на ПК и
/// приложение на телефоне — один продукт, и число, поправленное в одном месте, не должно
/// расходиться с другим.
void main() {
  test('тёмная тема из токенов игрока', () {
    final theme = AppTheme.dark();
    expect(theme.colorScheme.surface, PlayerTokensDark.surfaceElevated);
    expect(theme.colorScheme.surfaceContainerHighest, PlayerTokensDark.surfaceCard);
    expect(theme.colorScheme.outline, PlayerTokensDark.borderDefault);
    expect(theme.colorScheme.onSurface, PlayerTokensDark.textPrimary);
    expect(theme.colorScheme.onSurfaceVariant, PlayerTokensDark.textSecondary);
    expect(theme.colorScheme.primary, PlayerTokensDark.accent);
    expect(theme.colorScheme.onPrimary, PlayerTokensDark.textOnAccent);
    expect(theme.colorScheme.error, PlayerTokensDark.danger);
    expect(AppTheme.emerald, PlayerTokensDark.accent);
  });

  test('светлая тема из токенов игрока', () {
    final theme = AppTheme.light();
    expect(theme.colorScheme.surface, PlayerTokensLight.surfaceElevated);
    expect(theme.colorScheme.outline, PlayerTokensLight.borderDefault);
    expect(theme.colorScheme.onSurface, PlayerTokensLight.textPrimary);
    expect(theme.colorScheme.onSurfaceVariant, PlayerTokensLight.textSecondary);
    expect(theme.colorScheme.primary, PlayerTokensLight.accent);
    expect(theme.colorScheme.error, PlayerTokensLight.danger);
  });

  test('рамка поля ввода из токена, а не своим числом', () {
    Color controlOf(ThemeData theme) =>
        (theme.inputDecorationTheme.enabledBorder! as OutlineInputBorder).borderSide.color;
    expect(controlOf(AppTheme.dark()), PlayerTokensDark.borderControl);
    expect(controlOf(AppTheme.light()), PlayerTokensLight.borderControl);
  });

  // Числа живут в `tokens.css`; в файлах темы и знака они не пишутся даже «временно».
  test('в lib/theme нет цвета, записанного числом (кроме tokens.g.dart)', () {
    final literal = RegExp(r'Color\(\s*0x|Color\.from(ARGB|RGBO)');
    final offenders = <String>[];
    for (final entity in Directory('lib/theme').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      final path = entity.path.replaceAll(r'\', '/');
      if (path.endsWith('/tokens.g.dart')) continue;
      final lines = entity.readAsLinesSync();
      for (var index = 0; index < lines.length; index++) {
        final line = lines[index];
        if (line.trimLeft().startsWith('//')) continue;
        if (literal.hasMatch(line)) offenders.add('$path:${index + 1}: ${line.trim()}');
      }
    }
    expect(offenders, isEmpty, reason: offenders.join('\n'));
  });
}
