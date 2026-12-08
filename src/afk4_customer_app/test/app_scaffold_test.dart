import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:afk4_customer_app/dashboard/quick_actions.dart';
import 'package:afk4_customer_app/l10n/localization_setup.dart';
import 'package:afk4_customer_app/shell/app_scaffold.dart';
import 'package:afk4_customer_app/shell/pressable.dart';

Widget wrap(Widget child) => MaterialApp(
  locale: const Locale('ru'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appSupportedLocales,
  home: child,
);

void main() {
  // Крупный заголовок при открытии и компактный на середине списка: шапка отдаёт место
  // содержимому, а не занимает его всегда.
  testWidgets('шапка сжимается при прокрутке', (tester) async {
    await tester.pumpWidget(
      wrap(
        AppScaffold(
          eyebrow: 'С возвращением',
          title: 'Иван',
          slivers: [
            SliverList.list(
              children: [
                for (var i = 0; i < 30; i++) SizedBox(height: 60, child: Text('строка $i')),
              ],
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    final expanded = tester.getSize(find.byType(AppBar)).height;

    await tester.drag(find.byType(CustomScrollView), const Offset(0, -300));
    await tester.pumpAndSettle();

    expect(tester.getSize(find.byType(AppBar)).height, lessThan(expanded));
    // Заголовок раздела не пропадает совсем: свёрнутая шапка продолжает говорить, где мы.
    expect(find.text('Иван'), findsOneWidget);
  });

  testWidgets('без надстрочника шапка ниже — лишней пустоты нет', (tester) async {
    Future<double> heightOf(String? eyebrow) async {
      await tester.pumpWidget(
        wrap(
          AppScaffold(
            eyebrow: eyebrow,
            title: 'Брони',
            slivers: const [SliverToBoxAdapter(child: SizedBox(height: 400))],
          ),
        ),
      );
      await tester.pumpAndSettle();
      return tester.getSize(find.byType(AppBar)).height;
    }

    final withEyebrow = await heightOf('С возвращением');
    final without = await heightOf(null);

    expect(without, lessThan(withEyebrow));
  });

  testWidgets('плитки действий в ряду одной ширины', (tester) async {
    await tester.pumpWidget(
      wrap(
        Scaffold(
          body: QuickActions(
            moreLabel: 'Ещё',
            actions: [
              QuickAction(icon: Icons.event_outlined, label: 'Забронировать', onOpen: () {}),
              QuickAction(icon: Icons.savings_outlined, label: 'Кэшбек', onOpen: () {}),
            ],
          ),
        ),
      ),
    );

    final first = tester.getSize(
      find.ancestor(of: find.text('Забронировать'), matching: find.byType(Pressable)),
    );
    final second = tester.getSize(
      find.ancestor(of: find.text('Кэшбек'), matching: find.byType(Pressable)),
    );

    expect(first.width, second.width);
  });

  // Нечётное последнее действие занимает свою половину: растянутое на весь ряд читается как
  // отдельный, более важный блок.
  testWidgets('третья плитка не растягивается на весь ряд', (tester) async {
    await tester.pumpWidget(
      wrap(
        Scaffold(
          body: QuickActions(
            moreLabel: 'Ещё',
            actions: [
              QuickAction(icon: Icons.event_outlined, label: 'Забронировать', onOpen: () {}),
              QuickAction(icon: Icons.local_cafe_outlined, label: 'Заказать', onOpen: () {}),
              QuickAction(icon: Icons.savings_outlined, label: 'Кэшбек', onOpen: () {}),
            ],
          ),
        ),
      ),
    );

    final row = tester.getSize(find.byType(QuickActions)).width;
    final third = tester.getSize(
      find.ancestor(of: find.text('Кэшбек'), matching: find.byType(Pressable)),
    );

    expect(third.width, lessThan(row / 2 + 1));
  });

  testWidgets('нажатие видно из-под пальца', (tester) async {
    await tester.pumpWidget(
      wrap(
        Scaffold(
          body: Center(
            child: Pressable(onPressed: () {}, child: const Text('плитка')),
          ),
        ),
      ),
    );

    double scale() => tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale;
    expect(scale(), 1);

    final gesture = await tester.startGesture(tester.getCenter(find.text('плитка')));
    await tester.pump();
    expect(scale(), lessThan(1));

    await gesture.up();
    await tester.pumpAndSettle();
    expect(scale(), 1);
  });

  // Обещать отклик там, где ничего не произойдёт, хуже, чем не обещать.
  testWidgets('невключённая плитка не проседает', (tester) async {
    await tester.pumpWidget(
      wrap(
        const Scaffold(
          body: Center(child: Pressable(onPressed: null, child: Text('плитка'))),
        ),
      ),
    );

    final gesture = await tester.startGesture(tester.getCenter(find.text('плитка')));
    await tester.pump();

    expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 1);
    await gesture.up();
  });

  // Логотип клуба владелец задаёт на сеть: он и стоит перед названием заведения.
  testWidgets('логотип клуба виден в шапке', (tester) async {
    await tester.pumpWidget(
      wrap(
        const AppScaffold(
          title: 'Иван',
          place: 'CyberX на Рудаки',
          placeLogoUrl: 'https://example.test/logo.png',
          slivers: [SliverToBoxAdapter(child: SizedBox(height: 400))],
        ),
      ),
    );

    expect(find.byType(Image), findsOneWidget);
    expect(find.text('CyberX на Рудаки'), findsOneWidget);
  });

  // Клуб без логотипа не должен оставлять дырку в строке.
  testWidgets('без логотипа на его месте значок места', (tester) async {
    await tester.pumpWidget(
      wrap(
        const AppScaffold(
          title: 'Иван',
          place: 'CyberX на Рудаки',
          slivers: [SliverToBoxAdapter(child: SizedBox(height: 400))],
        ),
      ),
    );

    expect(find.byType(Image), findsNothing);
    expect(find.byIcon(Icons.place_outlined), findsOneWidget);
  });

  // Восемь плиток одного веса не отвечали на вопрос «что здесь главное»: сверх четырёх на
  // главной остаются первые три и «Ещё», а хвост уходит в лист.
  testWidgets('сверх четырёх плиток остаются три и «Ещё», остальное — в листе', (tester) async {
    final opened = <String>[];
    QuickAction action(String label) =>
        QuickAction(icon: Icons.star_outline, label: label, onOpen: () => opened.add(label));
    await tester.pumpWidget(
      wrap(
        Scaffold(
          body: QuickActions(
            moreLabel: 'Ещё',
            actions: [
              for (final label in ['A', 'B', 'C', 'D', 'E']) action(label),
            ],
          ),
        ),
      ),
    );

    expect(find.byType(Pressable), findsNWidgets(4));
    expect(find.text('D'), findsNothing);

    await tester.tap(find.text('Ещё'));
    await tester.pumpAndSettle();
    expect(find.text('D'), findsOneWidget);
    expect(find.text('E'), findsOneWidget);

    await tester.tap(find.text('E'));
    await tester.pumpAndSettle();
    expect(opened, ['E']);
  });

  // Вложенный экран носит тот же каркас шапки, что и раздел, и тоже говорит, в каком клубе
  // игрок: раньше клуб был виден только на Главной.
  testWidgets('шапка вложенного экрана называет клуб', (tester) async {
    await tester.pumpWidget(
      wrap(
        Builder(
          builder: (context) => Scaffold(
            appBar: nestedAppBar(context, title: 'Заказать еду', place: 'CyberX Рудаки'),
            body: const SizedBox.shrink(),
          ),
        ),
      ),
    );

    expect(find.text('Заказать еду'), findsOneWidget);
    expect(find.text('CyberX Рудаки'), findsOneWidget);
  });
}
