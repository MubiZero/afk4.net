using AFK4.Shared.Contracts.Branches;

namespace AFK4.Shared.Contracts.Branding;

/// A club as it appears in the public picker: enough to choose it, nothing about how the
/// business is doing. The mobile app has no hostname to derive a club from, so the player picks
/// one from this list before signing in.
///
/// The showcase fields below (places, price, seats) are what turns a list of names into a
/// shop window: a player picks a club by where it is and what an hour costs, and a name alone
/// answers neither question. They are optional so a club that filled nothing in still appears.
public sealed record OrganizationDirectoryEntryDto(
    Guid OrganizationId,
    string Slug,
    string Name,
    string? LogoUrl,
    string? AccentColor,
    IReadOnlyList<ClubPlaceDto>? Places = null,
    long? PricePerHourFromMinorUnits = null,
    string? CurrencyCode = null,
    int SeatCount = 0,
    double? Rating = null,
    int ReviewCount = 0);

/// A physical club of the network: what the card shows and where the map puts its pin.
public sealed record ClubPlaceDto(
    Guid BranchId,
    string Name,
    string City,
    string? Address,
    string? Description,
    string? CoverImageUrl,
    double? Latitude,
    double? Longitude,
    /// Расписание клуба: игрок хочет знать не только где клуб, но и открыт ли он сейчас.
    /// Пустой список — расписание не задано.
    IReadOnlyList<BranchWorkingHoursDayDto>? WorkingHours = null,
    /// Залы этого клуба: сколько мест и на чём играют. По железу клубы и сравнивают.
    IReadOnlyList<ClubZoneDto>? Zones = null,
    /// Фото зала по порядку: обложка первой, дальше галерея. Пусто — клуб фото не прислал.
    IReadOnlyList<string>? PhotoUrls = null,
    /// Всего мест в зале — сумма по его зонам.
    int SeatCount = 0,
    /// Сколько из них не занято прямо сейчас: ни сессии, ни чужой брони на ближайший час.
    /// Считается независимо от расписания — «открыт ли зал» решает тот, кто показывает число.
    int FreeSeatCount = 0,
    /// Действующие тарифы филиала, дешёвые первыми. Гость видит цены до входа (решение
    /// владельца 20.12): «от 6 сомони» не отвечает, сколько стоит ночь. Пусто — тарифов нет.
    IReadOnlyList<ClubTariffDto>? Tariffs = null,
    /// Пакеты часов, которые филиал продаёт сейчас, дешёвые первыми. Пусто — пакетов нет.
    IReadOnlyList<ClubPackageDto>? Packages = null);

/// Зал клуба в витрине: название, сколько в нём мест, чем оснащён и сколько мест свободно.
public sealed record ClubZoneDto(
    string Name, int SeatCount, string? HardwareSummary, int FreeSeatCount = 0);

/// Тариф филиала в витрине: название, цена часа и когда действует. Только то, что видно у кассы:
/// минимальное время и шаг округления считает биллинг при оплате.
///
/// Расписание как у тарифа в Панели: <c>AppliesOnDaysMask</c> — биты с понедельника (1) по
/// воскресенье (64), <c>0</c> — каждый день; часы — минуты от полуночи по времени филиала, оба
/// <c>null</c> — круглые сутки, начало больше конца — окно через полночь.
public sealed record ClubTariffDto(
    string Name,
    string CurrencyCode,
    long PricePerHourMinorUnits,
    int AppliesOnDaysMask = 0,
    int? AppliesFromMinuteOfDay = null,
    int? AppliesToMinuteOfDay = null);

/// Пакет часов в витрине: название, цена и сколько времени в нём, бонус отдельно.
public sealed record ClubPackageDto(
    string Name,
    string CurrencyCode,
    long PriceMinorUnits,
    int IncludedSeconds,
    int BonusSeconds = 0,
    int ExpiresAfterDays = 0,
    // Часы действия по времени клуба, минуты от полуночи. Оба пусты — круглые сутки, начало
    // больше конца — переход через полночь.
    int? AppliesFromMinuteOfDay = null,
    int? AppliesToMinuteOfDay = null);
