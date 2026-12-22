import 'dart:async';

import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../shell/group_header.dart';
import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../shell/load_failure.dart';
import '../theme/brand_mark.dart';
import '../reviews/club_reviews_sheet.dart';
import 'club_card.dart';
import 'club_details_sheet.dart';
import 'club_map.dart';
import 'nearby_location.dart';
import 'organization.dart';
import 'organization_directory.dart';
import '../shell/app_sheet.dart';
import '../theme/space.dart';
import '../shell/actions.dart';
import '../shell/empty_state.dart';
import '../shell/skeleton.dart';

/// Выбор клуба — после входа: у мобильной сборки нет поддомена, из которого веб берёт
/// организацию, а аккаунт один на всю сеть, поэтому клуб называется уже узнанным игроком.
/// Сюда попадает тот, у кого клубов со счётом ноль или несколько; единственный открывается сам.
///
/// Та же витрина открыта и гостю без входа (решение владельца 20.12): цены, места и отзывы он
/// смотрит до регистрации, а вход начинается, когда он выбирает клуб (см. [onSignIn]).
///
/// Это витрина, а не список настроек: клуб выбирают по тому, где он, сколько стоит час и как
/// выглядит зал. Списком удобно сравнивать, картой — понять, что рядом; поэтому и то, и другое.
class ClubPickerScreen extends StatefulWidget {
  const ClubPickerScreen({
    super.key,
    required this.directory,
    required this.onSelected,
    this.myClubs = const [],
    this.selectedOrganizationId,
    this.location = const DeviceNearbyLocation(),
    this.onSignIn,
  });

  final OrganizationDirectory directory;
  final ValueChanged<Organization> onSelected;

  /// Клубы, в которых у игрока уже есть счёт. Они идут первыми и со своими деньгами: аккаунт
  /// один на всю сеть, а кошелёк у каждого клуба свой, и это первое, что надо видеть.
  final List<MyClubDto> myClubs;

  /// Клуб, открытый прямо сейчас. Нужен, чтобы не звать переходить туда, где игрок уже есть.
  final String? selectedOrganizationId;

  /// Откуда берётся «рядом со мной». Спрашивается только по нажатию игрока — см.
  /// [NearbyLocation].
  final NearbyLocation location;

  /// Витрину смотрит гость, который ещё не вошёл. Задан — экран в гостевом виде: наверху кнопка
  /// «Войти», нажатие по клубу открывает подробности, а не выбирает его, и выбор из подробностей
  /// ведёт ко входу ([onSelected] получает клуб, ради которого гость входит).
  final VoidCallback? onSignIn;

  @override
  State<ClubPickerScreen> createState() => _ClubPickerScreenState();
}

sealed class _Load {
  const _Load();
}

class _Loading extends _Load {
  const _Loading();
}

class _Failed extends _Load {
  const _Failed({this.offline = false});

  final bool offline;
}

class _Ready extends _Load {
  const _Ready(this.clubs);

  final List<Organization> clubs;
}

enum _View { list, map }

class _ClubPickerScreenState extends State<ClubPickerScreen> {
  /// Пауза перед запросом: набор «Аре…» иначе шлёт три запроса вместо одного.
  static const Duration _typingPause = Duration(milliseconds: 300);

  _Load _load = const _Loading();
  _View _view = _View.list;
  Timer? _debounce;
  String _query = '';
  int _requestSeq = 0;

  /// Город, по которому сузили витрину. null — все города.
  String? _city;

  /// Где игрок, если он сам попросил показать ближние клубы. Ни на диск, ни на сервер это
  /// не уходит и живёт ровно столько, сколько открыт экран.
  LatLng? _here;
  bool _locating = false;

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _fetch() async {
    // Порядковый номер, а не флаг «идёт загрузка»: медленный ответ на «а» не должен
    // перетереть быстрый ответ на «арена», набранное следом.
    final seq = ++_requestSeq;
    setState(() => _load = const _Loading());
    try {
      final clubs = await widget.directory.search(query: _query);
      if (!mounted || seq != _requestSeq) return;
      setState(() => _load = _Ready(clubs));
    } on OrganizationDirectoryException catch (error) {
      if (!mounted || seq != _requestSeq) return;
      setState(() => _load = _Failed(offline: error.isOffline));
    }
  }

  void _onQueryChanged(String value) {
    _query = value;
    _debounce?.cancel();
    _debounce = Timer(_typingPause, _fetch);
  }

  void _openReviews(Organization club) {
    showAppSheet<void>(context, (_) => ClubReviewsSheet(directory: widget.directory, club: club));
  }

  bool get _guest => widget.onSignIn != null;

  void _openDetails(Organization club) {
    showAppSheet<void>(
      context,
      (sheetContext) => ClubDetailsSheet(
        club: club,
        guest: _guest,
        onChoose: () {
          Navigator.of(sheetContext).pop();
          widget.onSelected(club);
        },
      ),
    );
  }

  /// Витрина прокручивается целиком, у верхнего края держится только поиск. Раньше знак,
  /// заголовок, подзаголовок, поиск, города и переключатель вида стояли неподвижной шапкой в
  /// 330 точек — на телефоне поменьше под сами клубы оставалось полэкрана.
  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: SafeArea(
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(Space.screen, Space.s3, Space.screen, 0),
              sliver: SliverList.list(
                children: [
                  Row(
                    children: [
                      const BrandMark(),
                      const Spacer(),
                      if (widget.onSignIn != null)
                        TextButton(onPressed: widget.onSignIn, child: Text(l.commonSignIn)),
                    ],
                  ),
                  const SizedBox(height: Space.s5),
                  Text(l.customerClubPickerTitle, style: theme.textTheme.headlineMedium),
                  const SizedBox(height: Space.s1),
                  Text(
                    _guest ? l.customerClubPickerGuestSubtitle : l.customerClubPickerSubtitle,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                  const SizedBox(height: Space.s4),
                ],
              ),
            ),
            SliverPersistentHeader(
              pinned: true,
              delegate: _PinnedSearch(
                background: theme.canvasColor,
                child: TextField(
                  decoration: InputDecoration(
                    labelText: l.customerClubPickerSearch,
                    prefixIcon: const Icon(Icons.search),
                  ),
                  textInputAction: TextInputAction.search,
                  onChanged: _onQueryChanged,
                ),
              ),
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(Space.screen, Space.s3, Space.screen, 0),
              sliver: SliverList.list(
                children: [
                  ..._cityFilter(l),
                  // Список и карта — два взгляда на один и тот же каталог: поиск сверху
                  // относится к обоим, поэтому переключатель стоит под ним, а не над.
                  SegmentedButton<_View>(
                    segments: [
                      ButtonSegment(
                        value: _View.list,
                        icon: const Icon(Icons.view_agenda_outlined),
                        label: Text(l.customerClubPickerTabList),
                      ),
                      ButtonSegment(
                        value: _View.map,
                        icon: const Icon(Icons.map_outlined),
                        label: Text(l.customerClubPickerTabMap),
                      ),
                    ],
                    selected: {_view},
                    showSelectedIcon: false,
                    onSelectionChanged: (selection) => setState(() => _view = selection.first),
                  ),
                  const SizedBox(height: Space.s3),
                ],
              ),
            ),
            ..._buildBody(l),
          ],
        ),
      ),
    );
  }

  /// Города каталога — как они пришли с сервера, в порядке появления. Их обычно единицы, и
  /// строка чипов честнее выпадающего списка: видно сразу, где вообще есть клубы.
  List<String> get _cities {
    final clubs = switch (_load) {
      _Ready(clubs: final list) => list,
      _ => const <Organization>[],
    };
    final cities = <String>[];
    for (final club in clubs) {
      for (final place in club.places) {
        if (place.city.isNotEmpty && !cities.contains(place.city)) {
          cities.add(place.city);
        }
      }
    }
    return cities;
  }

  /// Есть ли вообще у кого-то координаты: без них «рядом со мной» нечем считать.
  bool get _anyClubHasPoint => switch (_load) {
    _Ready(clubs: final clubs) => clubs.any((club) => club.places.any((place) => place.hasPoint)),
    _ => false,
  };

  /// Спросить местоположение и разложить витрину по близости. Отказ — это ответ игрока, а не
  /// сбой: говорим о нём один раз и возвращаемся к городам.
  Future<void> _findMe(L l) async {
    setState(() => _locating = true);
    final result = await widget.location.current();
    if (!mounted) return;
    setState(() {
      _locating = false;
      _here = result.point;
      if (result.point != null) _city = null;
    });

    if (result.point != null) return;
    showToast(
      context,
      result.outcome == NearbyOutcome.denied
          ? l.customerClubPickerNearbyDenied
          : l.customerClubPickerNearbyUnavailable,
    );
  }

  /// Клубы выбранного города. Сеть считается «в городе», если там есть хотя бы один её зал.
  List<Organization> _inCity(List<Organization> clubs) {
    final city = _city;
    if (city == null) return _byDistance(clubs);
    return clubs.where((club) => club.places.any((place) => place.city == city)).toList();
  }

  /// Ближние первыми — когда игрок сам попросил. Клубы без координат уходят вниз: выдать их за
  /// «рядом» нельзя, а прятать вовсе значит потерять заведения, которые просто не нанесли себя
  /// на карту.
  List<Organization> _byDistance(List<Organization> clubs) {
    final here = _here;
    if (here == null) return clubs;

    final sorted = [...clubs];
    sorted.sort((a, b) {
      final left = _distanceMeters(a);
      final right = _distanceMeters(b);
      if (left == null && right == null) return 0;
      if (left == null) return 1;
      if (right == null) return -1;
      return left.compareTo(right);
    });
    return sorted;
  }

  double? _distanceMeters(Organization club) {
    final here = _here;
    if (here == null) return null;
    return distanceToClubMeters(
      here,
      club.places
          .where((place) => place.hasPoint)
          .map((place) => LatLng(place.latitude!, place.longitude!)),
    );
  }

  /// Первый экран приложения спрашивал «в каком клубе вы играете» и ничем не помогал ответить:
  /// список шёл вперемешку по всей стране. Город — то, что человек знает про себя точно.
  List<Widget> _cityFilter(L l) {
    final cities = _cities;
    if (cities.length < 2 && !_anyClubHasPoint) return const [];

    return [
      SizedBox(
        height: 40,
        child: ListView(
          scrollDirection: Axis.horizontal,
          children: [
            Padding(
              padding: const EdgeInsets.only(right: Space.s2),
              child: ChoiceChip(
                label: Text(l.customerClubPickerAllCities),
                selected: _city == null && _here == null,
                onSelected: (_) => setState(() {
                  _city = null;
                  _here = null;
                }),
              ),
            ),
            // «Рядом со мной» — по нажатию, а не при открытии экрана: доступ к местоположению
            // спрашивают, когда человек сам о нём попросил, и грубый — до района.
            if (_anyClubHasPoint)
              Padding(
                padding: const EdgeInsets.only(right: Space.s2),
                child: ChoiceChip(
                  avatar: _locating
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.near_me_outlined, size: IconSize.md),
                  label: Text(l.customerClubPickerNearby),
                  selected: _here != null,
                  onSelected: _locating ? null : (_) => unawaited(_findMe(l)),
                ),
              ),
            // Города — только там, где их больше одного: единственный город выбирать не из чего.
            if (cities.length > 1)
              for (final city in cities)
                Padding(
                  padding: const EdgeInsets.only(right: Space.s2),
                  child: ChoiceChip(
                    label: Text(city),
                    selected: _city == city,
                    // Город и «рядом со мной» — два ответа на один вопрос: выбранное вручную
                    // главнее вычисленного, иначе список менялся бы дважды от одного нажатия.
                    onSelected: (_) => setState(() {
                      _city = city;
                      _here = null;
                    }),
                  ),
                ),
          ],
        ),
      ),
      const SizedBox(height: Space.s3),
    ];
  }

  /// «Ваши клубы» — свои заведения первыми и с деньгами каждого. Показывается только когда
  /// игрок не ищет: в результатах поиска отдельный список поверх найденного сбивает с толку.
  List<Widget> _myClubsSection(L l, List<Organization> catalogue) {
    if (widget.myClubs.isEmpty || _query.trim().isNotEmpty) return const [];

    final rows = <Widget>[];
    for (final mine in widget.myClubs) {
      final club = catalogue
          .where((candidate) => candidate.organizationId == mine.organizationId)
          .firstOrNull;
      // Клуба нет в каталоге — он закрылся или снялся с витрины. Строка, ведущая в никуда,
      // хуже её отсутствия.
      if (club == null) continue;
      rows.add(
        _MyClubRow(
          club: mine,
          here: mine.organizationId == widget.selectedOrganizationId,
          onOpen: () => widget.onSelected(club),
        ),
      );
    }
    if (rows.isEmpty) return const [];

    return [
      GroupHeader(l.customerClubsMine),
      ...rows,
      const SizedBox(height: Space.s2),
      GroupHeader(l.customerClubsAll),
    ];
  }

  List<Widget> _buildBody(L l) {
    Widget fill(Widget child) => SliverFillRemaining(child: child);
    return switch (_load) {
      _Loading() => [
        SliverToBoxAdapter(
          child: ListSkeleton(rows: 2, rowHeight: 180, label: l.customerCommonLoading),
        ),
      ],
      _Failed(offline: final offline) => [
        fill(LoadFailure(message: l.customerClubPickerError, onRetry: _fetch, isOffline: offline)),
      ],
      // Пустой каталог и пустой поиск — разные ответы: «клубов пока нет» на опечатку в названии
      // звучит так, будто сеть закрылась.
      _Ready(clubs: final clubs) when clubs.isEmpty => [
        fill(
          EmptyState(
            icon: Icons.storefront_outlined,
            title: _query.trim().isEmpty
                ? l.customerClubPickerEmpty
                : l.customerClubPickerNothingFound,
          ),
        ),
      ],
      _Ready(clubs: final clubs) when _inCity(clubs).isEmpty => [
        fill(
          EmptyState(
            icon: Icons.storefront_outlined,
            title: l.customerClubPickerNothingFound,
            action: SecondaryButton(
              action: AppAction(l.customerClubPickerAllCities, () => setState(() => _city = null)),
            ),
          ),
        ),
      ],
      _Ready(clubs: final clubs) => switch (_view) {
        _View.list => [
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(Space.screen, 0, Space.screen, Space.s6),
            sliver: SliverList.list(
              children: [
                ..._myClubsSection(l, clubs),
                for (final club in _inCity(clubs)) ...[
                  ClubCard(
                    club: club,
                    distanceMeters: _distanceMeters(club),
                    // Гость нажатием смотрит клуб, а не выбирает его: выбор у гостя начинается
                    // со входа, и случайное касание не должно уводить на экран телефона и кода.
                    onTap: _guest ? () => _openDetails(club) : () => widget.onSelected(club),
                    onOpenReviews: () => _openReviews(club),
                    onOpenDetails: () => _openDetails(club),
                  ),
                  const SizedBox(height: Space.s4),
                ],
              ],
            ),
          ),
        ],
        // Карта показывает то же, что список: выбранный город сужает оба, иначе переключение
        // вида молча отменяло бы фильтр. Высота — остаток экрана; шапка витрины уезжает
        // вверх, и карта занимает его целиком.
        _View.map => [
          SliverFillRemaining(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.screen, 0, Space.screen, Space.s6),
              child: ClubMap(
                clubs: _inCity(clubs),
                onSelected: _guest ? _openDetails : widget.onSelected,
              ),
            ),
          ),
        ],
      },
    };
  }
}

/// Поиск, прилипший к верху витрины. Своя подложка обязательна: без неё сквозь поле
/// просвечивают уезжающие под него карточки.
class _PinnedSearch extends SliverPersistentHeaderDelegate {
  _PinnedSearch({required this.child, required this.background});

  final Widget child;
  final Color background;

  static const double _height = 72;

  @override
  double get minExtent => _height;

  @override
  double get maxExtent => _height;

  @override
  Widget build(BuildContext context, double shrinkOffset, bool overlapsContent) => ColoredBox(
    color: background,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: Space.screen, vertical: Space.s2),
      child: Align(alignment: Alignment.center, child: child),
    ),
  );

  @override
  bool shouldRebuild(_PinnedSearch oldDelegate) =>
      oldDelegate.child != child || oldDelegate.background != background;
}

/// Свой клуб строкой: название, остаток кошелька и переход. Придержанное показывается
/// отдельно — иначе игрок не поймёт, почему остаток меньше, чем он помнит.
class _MyClubRow extends StatelessWidget {
  const _MyClubRow({required this.club, required this.here, required this.onOpen});

  final MyClubDto club;
  final bool here;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    return Card(
      margin: const EdgeInsets.only(bottom: Space.s3),
      child: ListTile(
        title: Text(club.organizationName),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(formatMoney(club.walletBalanceMinorUnits, club.currencyCode, locale: locale)),
            if (club.heldMinorUnits > 0)
              Text(
                '${l.customerWalletHeld}: '
                '${formatMoney(club.heldMinorUnits, club.currencyCode, locale: locale)}',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
          ],
        ),
        trailing: here
            ? Text(
                l.customerClubsHere,
                style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.primary),
              )
            : TextButton(onPressed: onOpen, child: Text(l.customerClubsOpen)),
        // Нажимается и текущий клуб — это и есть дорога назад для того, кто передумал
        // переходить.
        onTap: onOpen,
      ),
    );
  }
}
