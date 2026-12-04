import '../api/contracts.dart';

/// Выдуманный клуб для учебного режима: сеть «Орбита» из двух залов в Душанбе. Цифры
/// правдоподобные для РТ (час игры 8–12 сомони), чтобы экраны смотрелись как в жизни.
abstract final class DemoData {
  static const String organizationId = '0d0e0a00-0000-4000-8000-000000000001';
  static const String rudakiBranchId = '0d0e0a00-0000-4000-8000-0000000000b1';
  static const String somoniBranchId = '0d0e0a00-0000-4000-8000-0000000000b2';
  static const String playerAccountId = '0d0e0a00-0000-4000-8000-0000000000a1';
  static const String platformPersonId = '0d0e0a00-0000-4000-8000-0000000000f1';
  static const String nightPackageId = '0d0e0a00-0000-4000-8000-0000000000c3';
  static const String currency = 'TJS';
  static const String clubName = 'Орбита';
  static const String playerName = 'Фаридун';
  static const String phone = '+992930000000';

  static MoneyDto money(int minorUnits) => MoneyDto(currencyCode: currency, minorUnits: minorUnits);

  static Map<String, dynamic> get organization => {
        'organizationId': organizationId,
        'slug': 'orbita',
        'name': clubName,
        'currencyCode': currency,
        'pricePerHourFromMinorUnits': 800,
        'seatCount': 48,
        'rating': 4.7,
        'reviewCount': 126,
        'places': [
          {
            'branchId': rudakiBranchId,
            'name': 'Орбита на Рудаки',
            'city': 'Душанбе',
            'address': 'проспект Рудаки, 84',
            'description': 'Общий зал и VIP, RTX 4060, мониторы 240 Гц.',
            'latitude': 38.5737,
            'longitude': 68.7863,
          },
          {
            'branchId': somoniBranchId,
            'name': 'Орбита на Сомони',
            'city': 'Душанбе',
            'address': 'улица Сомони, 40',
            'description': 'Тихий зал, буткемп на 5 мест.',
            'latitude': 38.5598,
            'longitude': 68.7739,
          },
        ],
      };

  static List<TariffOptionDto> tariffs(DateTime now) => [
        _tariff('t1', 'Общий зал', 14, now),
        _tariff('t2', 'VIP', 20, now),
        _tariff('t3', 'Ночь', 10, now, featured: false),
      ];

  static TariffOptionDto _tariff(String id, String name, int perMinute, DateTime now, {bool featured = true}) =>
      TariffOptionDto(
        tariffId: 'tariff-$id',
        tariffVersionId: 'tv-$id',
        name: name,
        tariffRuleVersionId: 'trv-$id',
        versionNumber: 1,
        currencyCode: currency,
        pricePerMinuteMinorUnits: perMinute,
        minimumBillableMinutes: 30,
        roundingIncrementMinutes: 5,
        effectiveFromUtc: now.subtract(const Duration(days: 30)),
        appliesNow: true,
        featuredOnPcs: featured,
      );

  static const List<PackageOptionDto> packages = [
    PackageOptionDto(
        packageDefinitionId: '0d0e0a00-0000-4000-8000-0000000000c1',
        name: '3 часа',
        currencyCode: currency,
        priceMinorUnits: 2500,
        includedSeconds: 3 * 3600,
        bonusSeconds: 0,
        expiresAfterDays: 14),
    PackageOptionDto(
        packageDefinitionId: '0d0e0a00-0000-4000-8000-0000000000c2',
        name: '10 часов + 1 в подарок',
        currencyCode: currency,
        priceMinorUnits: 7500,
        includedSeconds: 10 * 3600,
        bonusSeconds: 3600,
        expiresAfterDays: 30),
    PackageOptionDto(
        packageDefinitionId: nightPackageId,
        name: 'Ночь 22:00–08:00',
        currencyCode: currency,
        priceMinorUnits: 9000,
        includedSeconds: 10 * 3600,
        bonusSeconds: 0,
        expiresAfterDays: 1),
  ];

  static List<PlayerSeatDto> seats(String branchId) => [
        for (var i = 1; i <= 24; i++)
          PlayerSeatDto(
            seatId: '$branchId-seat-$i',
            seatName: 'ПК ${i.toString().padLeft(2, '0')}',
            zoneName: i > 18 ? 'VIP' : 'Общий зал',
            isAvailable: i % 3 != 0,
            unavailableReason: i % 3 == 0 ? 'occupied' : null,
          ),
      ];

  static List<PlayerVisitDto> visits(DateTime now) => [
        for (final (days, hours, bar) in const [(1, 3, 1800), (4, 2, 0), (9, 5, 3200)])
          PlayerVisitDto(
            sessionId: 'visit-$days',
            seatId: '$rudakiBranchId-seat-7',
            seatName: 'ПК 07',
            startedAtUtc: now.subtract(Duration(days: days, hours: hours)),
            endedAtUtc: now.subtract(Duration(days: days)),
            timeChargeMinorUnits: hours * 840,
            posTotalMinorUnits: bar,
            grandTotalMinorUnits: hours * 840 + bar,
            currencyCode: currency,
            hasReceipt: true,
          ),
      ];

  static const List<ShopCatalogItemDto> shop = [
    ShopCatalogItemDto(productId: 'shop-1', name: 'Coca-Cola 0,5', sku: 'COLA05', price: MoneyDto(currencyCode: currency, minorUnits: 800), stockOnHand: 40),
    ShopCatalogItemDto(productId: 'shop-2', name: 'Энергетик Gorilla', sku: 'GOR', price: MoneyDto(currencyCode: currency, minorUnits: 1400), stockOnHand: 25),
    ShopCatalogItemDto(productId: 'shop-3', name: 'Самбуса', sku: 'SAMB', price: MoneyDto(currencyCode: currency, minorUnits: 600), stockOnHand: 12),
    ShopCatalogItemDto(productId: 'shop-4', name: 'Чипсы Lay\'s', sku: 'LAYS', price: MoneyDto(currencyCode: currency, minorUnits: 1000), stockOnHand: 30),
  ];

  static List<PlayerNewsItemDto> news(DateTime now) => [
        PlayerNewsItemDto(
            id: 'news-1',
            title: 'Ночь CS2 в пятницу',
            body: 'С 22:00 до утра турнир на пять команд, призы от клуба и пицца в перерывах.',
            publishedAtUtc: now.subtract(const Duration(days: 1))),
        PlayerNewsItemDto(
            id: 'news-2',
            title: 'Новые мониторы в VIP',
            body: 'Поставили 27 дюймов на 240 Гц. Цена VIP не изменилась.',
            publishedAtUtc: now.subtract(const Duration(days: 6))),
      ];
}
