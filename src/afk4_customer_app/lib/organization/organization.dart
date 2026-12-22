import '../api/contracts.dart';
import 'opening_hours.dart';

/// Клуб, каким его видит игрок в выборе: достаточно, чтобы выбрать, и ничего о делах бизнеса.
/// Зеркало `OrganizationDirectoryEntryDto` с сервера.
class Organization {
  const Organization({
    required this.organizationId,
    required this.slug,
    required this.name,
    this.logoUrl,
    this.accentColor,
    this.places = const [],
    this.pricePerHourFromMinorUnits,
    this.currencyCode,
    this.seatCount = 0,
    this.rating,
    this.reviewCount = 0,
  });

  final String organizationId;
  final String slug;
  final String name;
  final String? logoUrl;
  final String? accentColor;

  /// Залы сети: то, что показывает карточка, и то, что карта ставит точками.
  final List<ClubPlace> places;

  /// Цена часа «от» — по действующим тарифам сети.
  final int? pricePerHourFromMinorUnits;
  final String? currencyCode;
  final int seatCount;

  /// Средняя оценка по отзывам игроков; null — оценок пока нет (это не ноль звёзд).
  final double? rating;
  final int reviewCount;

  /// Места залов, открытых прямо сейчас: всего и сколько из них свободно.
  ///
  /// Закрытый зал в счёт не идёт: ночью в нём свободны все места, и «свободно 40 из 40»
  /// позвало бы игрока к запертой двери. null — открытых залов с местами нет, и тогда
  /// карточка говорит про места то же, что говорила всегда.
  ({int total, int free})? seatsOpenNow(DateTime now) {
    var total = 0;
    var free = 0;
    for (final place in places) {
      if (place.seatCount == 0 || !place.isOpenAt(now)) continue;
      // Про занятость хотя бы одного открытого зала не знаем — значит, не знаем и про сеть.
      if (place.freeSeatCount == null) return null;
      total += place.seatCount;
      free += place.freeSeatCount!;
    }
    return total == 0 ? null : (total: total, free: free);
  }

  /// Город, в котором клуб. Сеть может быть в нескольких — тогда показываем первый и считаем
  /// остальные: «Душанбе +2» честнее, чем один город, выданный за всю сеть.
  String? get city => places.isEmpty ? null : places.first.city;

  /// Фото для карточки — из первого зала сети, который их прислал. Смешивать фотографии
  /// разных залов в одну ленту нельзя: игрок пролистал бы чужой зал, думая, что смотрит этот.
  List<String> get photoUrls {
    for (final place in places) {
      if (place.photoUrls.isNotEmpty) return place.photoUrls;
      if (place.coverImageUrl != null && place.coverImageUrl!.isNotEmpty) {
        return [place.coverImageUrl!];
      }
    }
    return const [];
  }

  /// Разбор и запись идут через сгенерированный контракт: ключи JSON живут в одном месте.
  /// Этот класс добавляет к нему то, чего у контракта нет: пустые списки и нули вместо null,
  /// равенство по тому, что видно на экране, и ответы на вопросы карточки.
  factory Organization.fromJson(Map<String, dynamic> json) =>
      Organization.fromDto(OrganizationDirectoryEntryDto.fromJson(json));

  factory Organization.fromDto(OrganizationDirectoryEntryDto dto) => Organization(
    organizationId: dto.organizationId,
    slug: dto.slug,
    name: dto.name,
    logoUrl: dto.logoUrl,
    accentColor: dto.accentColor,
    places: [for (final place in dto.places ?? const <ClubPlaceDto>[]) ClubPlace.fromDto(place)],
    pricePerHourFromMinorUnits: dto.pricePerHourFromMinorUnits,
    currencyCode: dto.currencyCode,
    seatCount: dto.seatCount ?? 0,
    rating: dto.rating,
    reviewCount: dto.reviewCount ?? 0,
  );

  Map<String, dynamic> toJson() => OrganizationDirectoryEntryDto(
    organizationId: organizationId,
    slug: slug,
    name: name,
    logoUrl: logoUrl,
    accentColor: accentColor,
    places: [for (final place in places) place.toDto()],
    pricePerHourFromMinorUnits: pricePerHourFromMinorUnits,
    currencyCode: currencyCode,
    seatCount: seatCount,
    rating: rating,
    reviewCount: reviewCount,
  ).toJson();

  @override
  bool operator ==(Object other) =>
      other is Organization &&
      other.organizationId == organizationId &&
      other.slug == slug &&
      other.name == name &&
      other.logoUrl == logoUrl &&
      other.accentColor == accentColor;

  @override
  int get hashCode => Object.hash(organizationId, slug, name, logoUrl, accentColor);
}

/// Один зал сети: адрес, фото и точка на карте.
class ClubPlace {
  const ClubPlace({
    required this.branchId,
    required this.name,
    required this.city,
    this.address,
    this.description,
    this.coverImageUrl,
    this.photoUrls = const [],
    this.latitude,
    this.longitude,
    this.workingHours = const [],
    this.zones = const [],
    this.seatCount = 0,
    this.freeSeatCount,
    this.tariffs,
    this.packages,
  });

  final String branchId;
  final String name;
  final String city;
  final String? address;
  final String? description;
  final String? coverImageUrl;

  /// Фото зала по порядку: обложка первой, дальше галерея — так их выстроил владелец.
  final List<String> photoUrls;

  /// Координат может не быть: владелец их ещё не поставил. Такой клуб остаётся в списке —
  /// просто на карте его нет.
  final double? latitude;
  final double? longitude;

  /// Расписание клуба. Пусто — расписание не задано, и врать «открыто» об этом нельзя.
  final List<BranchWorkingHoursDayDto> workingHours;

  /// Залы этого клуба: сколько мест и на чём играют.
  final List<ClubZoneDto> zones;

  /// Всего мест в зале и сколько из них не занято прямо сейчас. Сервер считает занятость
  /// по сессиям и чужим броням, но про часы работы не спрашивает: закрытый зал свободен
  /// целиком, и решать, показывать ли это число, тому, кто знает — открыт ли зал.
  ///
  /// null — сервер про занятость не сказал (старая сборка на той стороне). Ноль свободных и
  /// «неизвестно» — разные вещи: показать «мест нет» вместо «не знаю» значит выдумать отказ.
  final int seatCount;
  final int? freeSeatCount;

  /// Цены зала: действующие тарифы и пакеты часов, дешёвые первыми. Гость видит их до входа.
  ///
  /// null — сервер о ценах не сказал (старая сборка на той стороне), и экран молчит о них, а не
  /// пишет «цены клуб не указал». Пустой список — клуб и правда ничего не завёл.
  final List<ClubTariffDto>? tariffs;
  final List<ClubPackageDto>? packages;

  bool get hasPoint => latitude != null && longitude != null;

  /// Открыт ли зал в этот момент. Тот же расчёт, что и у строки «Открыто до 23:00»:
  /// два ответа на один вопрос на одном экране игрок читал бы как сбой.
  bool isOpenAt(DateTime now) {
    final kind = openingStatusAt(workingHours, now).kind;
    return kind == OpeningStatusKind.openUntil || kind == OpeningStatusKind.openAllDay;
  }

  /// Как зал зовут на экране. Пустое имя бывает у клуба, который его не задал: тогда за
  /// название работает город, а безымянной строки на экране не остаётся.
  String get displayName => name.isNotEmpty ? name : city;

  /// Адрес зала целиком — вместе с городом. Так его читают там, где имя зала не показано.
  String get fullAddress => [city, address ?? ''].where((part) => part.isNotEmpty).join(', ');

  /// Адрес под названием зала. Город не повторяется, когда он и есть название.
  String get addressUnderName => name.isNotEmpty ? fullAddress : (address ?? '');

  factory ClubPlace.fromDto(ClubPlaceDto dto) => ClubPlace(
    branchId: dto.branchId,
    name: dto.name,
    city: dto.city,
    address: dto.address,
    description: dto.description,
    coverImageUrl: dto.coverImageUrl,
    photoUrls: dto.photoUrls ?? const [],
    latitude: dto.latitude,
    longitude: dto.longitude,
    workingHours: dto.workingHours ?? const [],
    zones: dto.zones ?? const [],
    seatCount: dto.seatCount ?? 0,
    freeSeatCount: dto.freeSeatCount,
    tariffs: dto.tariffs,
    packages: dto.packages,
  );

  ClubPlaceDto toDto() => ClubPlaceDto(
    branchId: branchId,
    name: name,
    city: city,
    address: address,
    description: description,
    coverImageUrl: coverImageUrl,
    photoUrls: photoUrls,
    latitude: latitude,
    longitude: longitude,
    workingHours: workingHours,
    zones: zones,
    seatCount: seatCount,
    freeSeatCount: freeSeatCount,
    tariffs: tariffs,
    packages: packages,
  );
}
