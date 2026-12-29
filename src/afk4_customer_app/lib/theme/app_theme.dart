import 'package:flutter/material.dart';

import 'app_palette.dart';
import 'space.dart';
import 'tokens.g.dart';

/// Тема клиентского приложения.
///
/// Приложение игрока — не админка: им пользуются в тёмном зале, между катками, одной рукой.
/// Отсюда собственная палитра, а не перенос `packages/tokens/tokens.css`: у Оператора светлый
/// плотный интерфейс за стойкой, у игрока — тёмная витрина с крупными цифрами. Общим остаётся
/// фирменный emerald: по нему приложение и узнаётся как AFK4.
///
/// Тёмная тема здесь не «ночной режим», а основной вид продукта — как у игровых площадок,
/// рядом с которыми это приложение лежит на телефоне, и она включена, пока игрок не выбрал
/// другое. Светлую (или «как в системе») игрок включает сам, в профиле; проектируется тёмная,
/// а светлая обязана на тех же экранах читаться не хуже.
class AppTheme {
  const AppTheme._();

  /// Фирменный акцент. Совпадает с `--accent` тёмной темы токенов — один продукт.
  static const Color emerald = PlayerTokensDark.accent;
  static const Color emeraldBright = PlayerTokensDark.focusOutline;

  /// Второй свет — им подсвечиваются игровые состояния (идущая сессия, бронь).
  static const Color violet = PlayerTokensDark.accentSecondary;

  // Тёмная сторона: почти чёрный с зелёным уклоном, чтобы акцент не выглядел вклеенным.
  static const Color _darkCanvas = PlayerTokensDark.surfaceCanvas;
  static const Color _darkSurface = PlayerTokensDark.surfaceElevated;
  static const Color _darkCard = PlayerTokensDark.surfaceCard;
  static const Color _darkBorder = PlayerTokensDark.borderDefault;

  /// Рамка поля ввода (`--border-control` токенов). Общая рамка карточек (1,3:1) делила поле с фоном так слабо, что пустое
  /// поле на карточке не читалось полем вовсе; WCAG требует от границы элемента управления 3:1.
  /// Этот цвет держит 3,5:1 даже на карточке с подсветкой поля.
  static const Color _darkControl = PlayerTokensDark.borderControl;
  static const Color _darkText = PlayerTokensDark.textPrimary;
  static const Color _darkTextMuted = PlayerTokensDark.textSecondary;
  static const Color _darkOnAccent = PlayerTokensDark.textOnAccent;
  static const Color _darkDanger = PlayerTokensDark.danger;

  // Светлая сторона: тот же строй форм, дневные поверхности.
  static const Color _lightCanvas = PlayerTokensLight.surfaceCanvas;
  static const Color _lightSurface = PlayerTokensLight.surfaceElevated;
  static const Color _lightCard = PlayerTokensLight.surfaceCard;
  static const Color _lightBorder = PlayerTokensLight.borderDefault;
  static const Color _lightControl = PlayerTokensLight.borderControl;
  static const Color _lightText = PlayerTokensLight.textPrimary;
  static const Color _lightTextMuted = PlayerTokensLight.textSecondary;
  // `--accent-text` токенов, а не `--accent`: акцентом здесь набраны надписи и залиты кнопки
  // с белым текстом, и #0B9E74 на белом давал 3,4:1 — ниже порога для текста.
  static const Color _lightAccent = PlayerTokensLight.accent;
  static const Color _lightOnAccent = PlayerTokensLight.textOnAccent;
  // Темнее `--danger` (#DC2626): тот на подкрашенных подложках карточек опускался до 4,2:1.
  static const Color _lightDanger = PlayerTokensLight.danger;

  /// Минимальная сторона зоны касания: 48 — минимум Material, он же с запасом покрывает 44 у
  /// Apple. Приложение держат одной рукой, между катками, в тёмном зале — прицеливаться там
  /// некогда.
  static const double minTouchTarget = 48;

  /// Высота основной кнопки. Крупнее минимума: главное действие экрана не должно требовать
  /// прицеливания.
  static const double primaryButtonHeight = 54;

  /// Скругления. Одно значение на карточки и листы, второе — на кнопки и поля.
  static const double radiusCard = 24;
  static const double radiusControl = 16;

  /// Лист снизу: круче карточки, потому что поднимается над целым экраном.
  static const double radiusSheet = 28;

  /// Окно с картой или фото внутри экрана.
  static const double radiusMedia = 20;

  /// Плашка поверх карты или фото.
  static const double radiusTile = 12;

  /// Полоса-цитата и строка итога: мельче карточки, чтобы не спорить с ней.
  static const double radiusSmall = 8;

  /// Логотип клуба на мелком ярлыке.
  static const double radiusMicro = 4;

  /// Скругление «таблеткой»: бейджи и плашки поверх фото закругляются целиком, какой бы
  /// высоты ни вышел текст.
  static const double radiusPill = 999;

  /// Подложка цветом под значком, бейджем или выбранной строкой: цвет узнаётся, а текст
  /// поверх читается как на обычном фоне.
  static const double softTintAlpha = 0.12;

  /// Подложка неактивного значка и ярлыка места: слабее [softTintAlpha], но ещё видна.
  static const double faintTintAlpha = 0.08;

  /// Рамка-подсказка состояния («пакет действует», «ваш код»): цвет состояния, а не контур карточки.
  static const double highlightOutlineAlpha = 0.5;

  /// Плашка поверх карты: читается как панель, но карта под ней угадывается.
  static const double panelAlpha = 0.86;

  /// Неактивная точка в ряду (страницы галереи).
  static const double dimmedAlpha = 0.38;

  /// Подчёркнутый вес текста: строка «сегодня», непрочитанное, название клуба на фото.
  static const FontWeight emphasisWeight = FontWeight.w600;

  /// Самый плотный вес: буква-заглушка вместо фото.
  static const FontWeight strongWeight = FontWeight.w700;

  /// Отклик наведения: поверхность чуть светлеет, не меняя цвета.
  static const double hoverAlpha = 0.04;

  /// Белый налёт на тёмных контролах: кнопка-контур, сегменты и поле ввода чуть светлее фона,
  /// иначе на почти чёрном они не отличимы от него.
  static final Color _darkControlWash = Colors.white.withValues(alpha: hoverAlpha);
  static final Color _darkFieldWash = Colors.white.withValues(alpha: 0.05);

  /// Свет под акцентными поверхностями — то, чем тёмный интерфейс отличается от чёрного.
  static List<BoxShadow> accentGlow(Color color) => [
    BoxShadow(color: color.withValues(alpha: 0.28), blurRadius: 28, offset: const Offset(0, 12)),
  ];

  /// Цвет клуба из его брендинга. `null` — цвет не задан или записан не цветом: тогда
  /// приложение остаётся фирменно зелёным, а не красится в случайное значение из базы.
  ///
  /// Принимаются `#RGB`, `#RRGGBB` и `#AARRGGBB`; прозрачность отбрасывается — полупрозрачный
  /// акцент дал бы нечитаемый текст на кнопках.
  static Color? parseBrandColor(String? value) {
    final hex = value?.trim().replaceFirst('#', '');
    if (hex == null || hex.isEmpty) return null;

    final normalized = switch (hex.length) {
      3 => hex.split('').map((character) => '$character$character').join(),
      6 => hex,
      8 => hex.substring(2),
      _ => null,
    };
    final parsed = normalized == null ? null : int.tryParse(normalized, radix: 16);
    return parsed == null ? null : Color(parsed).withValues(alpha: 1);
  }

  /// Порог WCAG для текста. Акцентом набраны ссылки, текстовые кнопки и подписи выбранных
  /// чипов, поэтому цвет клуба держит его, а не порог 3:1 для значков.
  static const double _textContrast = 4.5;

  /// Цвет клуба, приведённый к яркости, на которой им можно писать.
  ///
  /// Тёмно-синий логотип на почти чёрном фоне даст кнопку, которую не видно, а бледно-жёлтый
  /// на белом — то же самое в светлой теме. Одной светлоты для этого мало: насыщенный синий
  /// и жёлтый при одинаковой светлоте различаются по яркости в разы, и синий со светлотой 0,5
  /// на тёмном холсте давал 2:1. Поэтому цвет светлеет (в тёмной теме) или темнеет (в
  /// светлой), пока не прочитается на каждом фоне, где им пишут. Оттенок клуба сохраняется,
  /// меняется только светлота: это его цвет, просто читаемый.
  static Color _fitAccent(Color color, Brightness brightness) {
    final dark = brightness == Brightness.dark;
    final sheets = dark ? const [_darkSurface, _darkCard] : const [_lightSurface, _lightCard];
    return _readable(
      HSLColor.fromColor(color),
      lighten: dark,
      // Подсветка выбранного чипа на карточке клуба и строки филиала на листе — тот же акцент
      // на 12 %, и подпись на ней набрана им же, поэтому фон пересчитывается вместе с цветом.
      backgroundsFor: (accent) => [
        dark ? _darkCanvas : _lightCanvas,
        ...sheets,
        for (final sheet in sheets)
          Color.alphaBlend(accent.withValues(alpha: softTintAlpha), sheet),
      ],
    );
  }

  /// Сдвигает светлоту [color], пока он не даст [_textContrast] с каждым из фонов. Дальше
  /// всего сдвиг доводит до белого или чёрного, а они читаются на любом фоне своей темы.
  static Color _readable(
    HSLColor color, {
    required bool lighten,
    required List<Color> Function(Color candidate) backgroundsFor,
  }) {
    var fitted = color;
    bool readable(Color candidate) => backgroundsFor(
      candidate,
    ).every((background) => _contrast(candidate, background) >= _textContrast);
    bool canMove() => lighten ? fitted.lightness < 1 : fitted.lightness > 0;
    while (!readable(fitted.toColor()) && canMove()) {
      fitted = fitted.withLightness((fitted.lightness + (lighten ? 0.01 : -0.01)).clamp(0.0, 1.0));
    }
    return fitted.toColor();
  }

  /// Контраст по WCAG 2: отношение относительных яркостей, каждая с поправкой 0,05.
  static double _contrast(Color a, Color b) {
    final la = a.computeLuminance();
    final lb = b.computeLuminance();
    return la > lb ? (la + 0.05) / (lb + 0.05) : (lb + 0.05) / (la + 0.05);
  }

  /// Что писать на цвете клуба: из тёмной и белой надписи — ту, что контрастнее с ним. Не
  /// «всегда белое»: белые буквы на жёлтом не читаются, а чёрные на тёмно-синем — тем более.
  /// И не порог по яркости: равный контраст у этой пары при яркости около 0,19, и на чистом
  /// красном (0,21) порог 0,42 выбирал белую надпись с 4:1 вместо тёмной с 4,7:1.
  static Color onAccentFor(Color accent) =>
      _contrast(_darkOnAccent, accent) >= _contrast(_lightOnAccent, accent)
      ? _darkOnAccent
      : _lightOnAccent;

  /// [clubColor] — акцент из брендинга клуба; `null` оставляет фирменный emerald.
  static ThemeData dark({Color? clubColor}) {
    final accent = clubColor == null ? emerald : _fitAccent(clubColor, Brightness.dark);
    return _build(
      brightness: Brightness.dark,
      canvas: _darkCanvas,
      surface: _darkSurface,
      card: _darkCard,
      border: _darkBorder,
      control: _darkControl,
      text: _darkText,
      textMuted: _darkTextMuted,
      accent: accent,
      onAccent: clubColor == null ? _darkOnAccent : onAccentFor(accent),
      danger: _darkDanger,
      palette: AppPalette.dark,
    );
  }

  static ThemeData light({Color? clubColor}) {
    final accent = clubColor == null ? _lightAccent : _fitAccent(clubColor, Brightness.light);
    return _build(
      brightness: Brightness.light,
      canvas: _lightCanvas,
      surface: _lightSurface,
      card: _lightCard,
      border: _lightBorder,
      control: _lightControl,
      text: _lightText,
      textMuted: _lightTextMuted,
      accent: accent,
      onAccent: clubColor == null ? _lightOnAccent : onAccentFor(accent),
      danger: _lightDanger,
      palette: AppPalette.light,
    );
  }

  static ThemeData _build({
    required Brightness brightness,
    required Color canvas,
    required Color surface,
    required Color card,
    required Color border,
    required Color control,
    required Color text,
    required Color textMuted,
    required Color accent,
    required Color onAccent,
    required Color danger,
    required AppPalette palette,
  }) {
    final dark = brightness == Brightness.dark;
    // Material красит этим всё «второстепенное подсвеченное»: тональные кнопки, выбранные
    // чипы, подложки подсказок. Без явного значения он выводит его из secondary и заливает
    // экран фиолетовым — чужим на фирменном зелёном. Задаётся здесь, а не в каждом виджете:
    // иначе фиолетовый вылезает в следующем же месте, где Material решит его применить.
    final secondaryContainer = Color.alphaBlend(
      accent.withValues(alpha: dark ? 0.20 : 0.22),
      dark ? _darkCard : _lightSurface,
    );
    // Текст полосы уведомления и приглашения к отзыву. Светлота 0,26 на светлой подложке
    // давала 3,8:1 даже фирменному зелёному, а жёлтому клубу — 3,4:1, поэтому она только
    // отправная точка, а дальше цвет темнеет (светлеет), пока не прочитается.
    final onSecondaryContainer = _readable(
      HSLColor.fromColor(accent).withLightness(dark ? 0.72 : 0.26),
      lighten: dark,
      backgroundsFor: (_) => [secondaryContainer],
    );

    final scheme = ColorScheme(
      brightness: brightness,
      primary: accent,
      onPrimary: onAccent,
      secondary: violet,
      onSecondary: _lightOnAccent,
      secondaryContainer: secondaryContainer,
      onSecondaryContainer: onSecondaryContainer,
      error: danger,
      onError: brightness == Brightness.dark ? _darkOnAccent : _lightOnAccent,
      surface: surface,
      onSurface: text,
      onSurfaceVariant: textMuted,
      surfaceContainerHighest: card,
      outline: border,
      outlineVariant: border,
    );

    final seed = ThemeData(useMaterial3: true, brightness: brightness, colorScheme: scheme);
    final typography = _typography(seed.textTheme).apply(bodyColor: text, displayColor: text);

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: scheme,
      // Фон экрана прозрачен намеренно: его красит `AmbientBackground` под навигатором, иначе
      // свет зала перекрывался бы каждым Scaffold и появлялся бы шов при переходах.
      scaffoldBackgroundColor: Colors.transparent,
      canvasColor: canvas,
      extensions: [palette],
      splashFactory: InkSparkle.splashFactory,
      textTheme: typography,
      appBarTheme: AppBarTheme(
        // Шапка растворяется в фоне: свет зала за ней должен быть виден целиком.
        backgroundColor: Colors.transparent,
        surfaceTintColor: Colors.transparent,
        foregroundColor: text,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        // Размер задан числом, а не ссылкой на `headlineSmall`: размеры в текстовой теме
        // проставляются только при построении MaterialApp, а поля вроде `titleTextStyle`
        // их не получают — стиль без размера молча падает на дефолтные 14 пунктов.
        titleTextStyle: TextStyle(
          color: text,
          fontSize: 22,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.5,
        ),
      ),
      cardTheme: CardThemeData(
        color: card,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          side: BorderSide(color: border),
          borderRadius: BorderRadius.circular(radiusCard),
        ),
      ),
      dividerTheme: DividerThemeData(color: border, space: 1, thickness: 1),
      // Выбранный чип по умолчанию красится фиолетовым secondaryContainer из палитры Material —
      // на фирменном тёмно-зелёном экране это чужой цвет. Выбор — такое же утверждение, как
      // нажатая кнопка, поэтому он тоже фирменный.
      chipTheme: ChipThemeData(
        backgroundColor: card,
        selectedColor: accent,
        checkmarkColor: onAccent,
        side: BorderSide(color: border),
        labelStyle: TextStyle(color: text, fontSize: 14, fontWeight: FontWeight.w600),
        secondaryLabelStyle: TextStyle(color: onAccent, fontSize: 14, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
        padding: const EdgeInsets.symmetric(horizontal: Space.s3, vertical: Space.s3),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, primaryButtonHeight),
          backgroundColor: accent,
          foregroundColor: onAccent,
          disabledBackgroundColor: accent.withValues(alpha: 0.35),
          textStyle: const TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            letterSpacing: -0.1,
          ),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(0, minTouchTarget),
          foregroundColor: text,
          backgroundColor: brightness == Brightness.dark ? _darkControlWash : Colors.transparent,
          side: BorderSide(color: border),
          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(0, minTouchTarget),
          foregroundColor: accent,
          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: accent,
        foregroundColor: onAccent,
        elevation: 0,
        focusElevation: 0,
        hoverElevation: 0,
        highlightElevation: 0,
        extendedTextStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: brightness == Brightness.dark ? _darkFieldWash : surface,
        constraints: const BoxConstraints(minHeight: primaryButtonHeight),
        contentPadding: const EdgeInsets.symmetric(horizontal: Space.s4, vertical: Space.s4),
        labelStyle: TextStyle(color: textMuted),
        floatingLabelStyle: TextStyle(color: accent),
        // Причина отказа и подсказка под полем читаются целиком, а не до многоточия.
        errorMaxLines: 3,
        helperMaxLines: 3,
        // Рамка по умолчанию не рисуется: поле — заливка, а не коробка. Обводка появляется
        // там, где она несёт смысл, — на фокусе и на ошибке.
        border: OutlineInputBorder(
          borderSide: BorderSide.none,
          borderRadius: BorderRadius.circular(radiusControl),
        ),
        enabledBorder: OutlineInputBorder(
          borderSide: BorderSide(color: control),
          borderRadius: BorderRadius.circular(radiusControl),
        ),
        focusedBorder: OutlineInputBorder(
          borderSide: BorderSide(color: accent, width: 2),
          borderRadius: BorderRadius.circular(radiusControl),
        ),
        errorBorder: OutlineInputBorder(
          borderSide: BorderSide(color: danger),
          borderRadius: BorderRadius.circular(radiusControl),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: brightness == Brightness.dark
            ? PlayerTokensDark.surfaceNav.withValues(alpha: 0.92)
            : surface,
        indicatorColor: accent.withValues(alpha: 0.22),
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 68,
        // Подпись вкладки — не мельче 12: 11 с приглушённым цветом на крупном шрифте системы
        // оставалась самым мелким текстом экрана. Выбранная отличается не одной подложкой
        // значка: жирнее и цветом текста, а не приглушённым.
        labelTextStyle: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: text)
              : TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: textMuted),
        ),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: brightness == Brightness.dark ? _darkSurface : surface,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(radiusSheet)),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: brightness == Brightness.dark ? _darkSurface : surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusCard)),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: brightness == Brightness.dark ? PlayerTokensDark.surfaceToast : _lightText,
        contentTextStyle: const TextStyle(color: _darkText, fontWeight: FontWeight.w500),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: SegmentedButton.styleFrom(
          backgroundColor: brightness == Brightness.dark ? _darkControlWash : surface,
          selectedBackgroundColor: accent,
          selectedForegroundColor: onAccent,
          foregroundColor: textMuted,
          side: BorderSide(color: border),
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusControl)),
        ),
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: text,
        unselectedLabelColor: textMuted,
        indicatorColor: accent,
        dividerColor: Colors.transparent,
        labelStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: accent,
        linearTrackColor: border,
        circularTrackColor: Colors.transparent,
      ),
    );
  }

  /// Крупные заголовки с плотным трекингом и цифры фиксированной ширины во всех стилях.
  ///
  /// Ровные цифры стояли только у крупных стилей, и суммы в строках списков, цены в меню и
  /// «Осталось 12 мин» набирались пляшущими цифрами: столбец денег не выравнивался, а время
  /// дёргалось при каждом обновлении. Цифры одной ширины нужны везде, где стоит число.
  static TextTheme _typography(TextTheme base) {
    final shaped = base.copyWith(
      displaySmall: base.displaySmall?.copyWith(fontWeight: FontWeight.w700, letterSpacing: -1.4),
      headlineLarge: base.headlineLarge?.copyWith(fontWeight: FontWeight.w700, letterSpacing: -1),
      headlineMedium: base.headlineMedium?.copyWith(
        fontWeight: FontWeight.w700,
        letterSpacing: -0.8,
      ),
      headlineSmall: base.headlineSmall?.copyWith(fontWeight: FontWeight.w700, letterSpacing: -0.5),
      titleLarge: base.titleLarge?.copyWith(fontWeight: FontWeight.w700, letterSpacing: -0.4),
      titleMedium: base.titleMedium?.copyWith(fontWeight: FontWeight.w600, letterSpacing: -0.2),
      titleSmall: base.titleSmall?.copyWith(fontWeight: FontWeight.w600),
      bodyLarge: base.bodyLarge?.copyWith(letterSpacing: -0.1),
      bodyMedium: base.bodyMedium?.copyWith(letterSpacing: -0.1),
      labelLarge: base.labelLarge?.copyWith(fontWeight: FontWeight.w600),
      labelMedium: base.labelMedium?.copyWith(fontWeight: FontWeight.w600),
    );
    TextStyle? even(TextStyle? style) =>
        style?.copyWith(fontFeatures: const [FontFeature.tabularFigures()]);
    return TextTheme(
      displayLarge: even(shaped.displayLarge),
      displayMedium: even(shaped.displayMedium),
      displaySmall: even(shaped.displaySmall),
      headlineLarge: even(shaped.headlineLarge),
      headlineMedium: even(shaped.headlineMedium),
      headlineSmall: even(shaped.headlineSmall),
      titleLarge: even(shaped.titleLarge),
      titleMedium: even(shaped.titleMedium),
      titleSmall: even(shaped.titleSmall),
      bodyLarge: even(shaped.bodyLarge),
      bodyMedium: even(shaped.bodyMedium),
      bodySmall: even(shaped.bodySmall),
      labelLarge: even(shaped.labelLarge),
      labelMedium: even(shaped.labelMedium),
      labelSmall: even(shaped.labelSmall),
    );
  }
}
