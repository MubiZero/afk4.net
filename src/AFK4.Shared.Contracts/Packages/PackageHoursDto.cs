namespace AFK4.Shared.Contracts.Packages;

/// <summary>
/// Часы действия пакета: окно местного времени филиала, минуты от полуночи. Оба <c>null</c> —
/// круглые сутки, начало больше конца — окно через полночь («ночной» пакет с 22:00 до 08:00).
/// Проверка та же, что у часов тарифа (<see cref="Tariffs.TariffScheduleDto"/>), только без дней недели.
///
/// Отдельным объектом по той же причине, что расписание тарифа: в запросе на изменение пропущенный
/// объект значит «не трогать», и вызывающий, не знающий про часы, их не сотрёт.
/// </summary>
public sealed record PackageHoursDto(
    int? AppliesFromMinuteOfDay = null,
    int? AppliesToMinuteOfDay = null);
