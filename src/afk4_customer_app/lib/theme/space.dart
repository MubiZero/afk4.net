/// Шкала отступов приложения — шаг 4.
///
/// Раньше отступы стояли литералами от 2 до 32, и соседние экраны расходились на 2–6 точек там,
/// где глаз ждал одинакового: у листа 16 или 20, между кнопками 6, 8 или 12. Шкала оставляет
/// выбор из немногих значений, и одинаковое становится одинаковым само.
abstract final class Space {
  static const double s1 = 4;
  static const double s2 = 8;
  static const double s3 = 12;
  static const double s4 = 16;
  static const double s5 = 20;
  static const double s6 = 24;
  static const double s8 = 32;
  static const double s10 = 40;

  /// Поле экрана по бокам.
  static const double screen = s4;

  /// Поле листа снизу: лист у́же экрана не бывает, и ему нужно больше воздуха по краям, чтобы
  /// не читаться продолжением экрана под ним.
  static const double sheet = s5;
}

/// Размеры значков. Раньше стояли литералами от 14 до 56, и значки одной роли на соседних
/// экранах расходились на пару точек.
abstract final class IconSize {
  /// Значок внутри строки мелкого текста: место на карточке, плашка поверх фото.
  static const double xs = 14;

  /// Рядом с подписью: звезда оценки, адрес, часы.
  static const double sm = 16;

  /// В полосе, заметке и строке с текстом обычного размера.
  static const double md = 18;

  /// В кнопке и в круглой подложке строки списка.
  static const double lg = 20;

  /// Главный значок карточки.
  static const double xl = 28;

  /// Пустой экран и экран ошибки.
  static const double state = 40;

  /// Итог целого экрана: вошли, не вышло.
  static const double hero = 56;
}
