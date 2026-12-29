using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Packages;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Billing;

/// <summary>
/// Часы действия пакета: «ночной пакет 5ч» не тратится днём.
///
/// Пакет оплачивает сессию вперёд: на старте и на каждом продлении с него списываются ровно
/// заказанные минуты. Поэтому правило проверяет не момент, а весь оплачиваемый отрезок: пакетом можно
/// оплатить только минуты, которые целиком лежат в одном окне его часов по местному времени
/// филиала. Сейчас не его часы или сессия заходит за конец окна — отказ
/// <see cref="PackageErrorCodeNames.OutsideItsHours"/>, и это время оплачивают тарифом, как будто
/// пакета нет: стойка сажает на пакет до конца окна и продлевает тарифом, либо сразу берёт тариф.
///
/// Этим пакет отличается от тарифа с часами, у которого проверяется только старт (решение владельца
/// 2026-09-23): тариф — это цена, а пакет — уже оплаченные часы, и «ночные» часы, потраченные днём,
/// клуб продал бы дважды дешевле.
///
/// Окно читается так же, как у тарифа: <see cref="TariffSchedule"/>, <see cref="DailyWindow"/> и пояс
/// филиала через <see cref="BranchLocalTime"/>. Без окна пакет действует круглые сутки, как раньше.
/// </summary>
public static class PackageHours
{
    public const string OutsideHoursCode = PackageErrorCodeNames.OutsideItsHours;

    /// <summary>Проверка при записи: та же, что у часов тарифа, без дней недели.</summary>
    public static string? Validate(PackageHoursDto? hours) =>
        hours is null
            ? null
            : TariffSchedule.Validate(
                TariffSchedule.EveryDayMask, hours.AppliesFromMinuteOfDay, hours.AppliesToMinuteOfDay);

    /// <summary>Есть ли у пакета часы вообще; без них он действует круглые сутки.</summary>
    public static bool HasHours(int? fromMinuteOfDay, int? toMinuteOfDay) =>
        fromMinuteOfDay is int from && toMinuteOfDay is int to && from != to;

    /// <summary>
    /// Лежит ли отрезок <c>[fromUtc, untilUtc)</c> целиком в одном окне часов пакета по местному
    /// времени филиала. Окно через полночь (22:00–08:00) — одно окно, его конец наступает наутро.
    /// </summary>
    public static bool Covers(
        int? fromMinuteOfDay,
        int? toMinuteOfDay,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        TimeZoneInfo zone)
    {
        if (fromMinuteOfDay is not int windowStart ||
            toMinuteOfDay is not int windowEnd ||
            windowStart == windowEnd ||
            untilUtc <= fromUtc)
        {
            return true;
        }

        return WindowEndUtc(windowStart, windowEnd, fromUtc, zone) is { } end && untilUtc <= end;
    }

    /// <summary>
    /// Сколько минут из остатка можно оплатить пакетом, начав сейчас: не дальше конца его окна.
    /// Без часов — весь остаток, вне часов — ноль. Тот же расчёт, что отказывает на старте.
    /// </summary>
    public static int UsableMinutes(
        int? fromMinuteOfDay,
        int? toMinuteOfDay,
        DateTimeOffset nowUtc,
        TimeZoneInfo zone,
        int remainingMinutes)
    {
        if (fromMinuteOfDay is not int windowStart ||
            toMinuteOfDay is not int windowEnd ||
            windowStart == windowEnd)
        {
            return remainingMinutes;
        }

        return WindowEndUtc(windowStart, windowEnd, nowUtc, zone) is { } end
            ? Math.Clamp((int)(end - nowUtc).TotalMinutes, 0, remainingMinutes)
            : 0;
    }

    /// <summary>Конец того окна, в котором лежит <paramref name="atUtc"/>; null — момент вне окна.</summary>
    private static DateTimeOffset? WindowEndUtc(int windowStart, int windowEnd, DateTimeOffset atUtc, TimeZoneInfo zone)
    {
        var local = BranchLocalTime.At(atUtc, zone);
        var minuteOfDay = BranchLocalTime.MinuteOfDay(local);
        if (!DailyWindow.Contains(windowStart, windowEnd, minuteOfDay))
        {
            return null;
        }

        // Столько местных минут до конца окна, через полночь, если окно ночное. Момент переводится
        // в UTC тем же способом, что и начало окна у тарифа (TariffSchedule.NextStartUtc).
        var minutesToWindowEnd = DailyWindow.MinutesSince(minuteOfDay, windowEnd);
        var localWindowEnd = DateTime.SpecifyKind(
            local.Date.AddMinutes(minuteOfDay + minutesToWindowEnd), DateTimeKind.Unspecified);
        return new DateTimeOffset(localWindowEnd, zone.GetUtcOffset(localWindowEnd));
    }

    /// <summary>Часы описаний пакетов — чтобы показать их там, где показывают купленный пакет.</summary>
    internal static async Task<Dictionary<Guid, PackageHoursDto>> ByDefinitionAsync(
        PlatformDbContext dbContext,
        IReadOnlyCollection<Guid> packageDefinitionIds,
        CancellationToken cancellationToken) =>
        await dbContext.PackageDefinitions
            .AsNoTracking()
            .Where(definition => packageDefinitionIds.Contains(definition.PackageDefinitionId))
            .ToDictionaryAsync(
                definition => definition.PackageDefinitionId,
                definition => new PackageHoursDto(definition.AppliesFromMinuteOfDay, definition.AppliesToMinuteOfDay),
                cancellationToken);

    /// <summary>
    /// Дописывает купленным пакетам часы из прайса и то, действуют ли они сейчас: стойка должна видеть
    /// это до нажатия «Посадить», а не из отказа.
    /// </summary>
    internal static async Task<IReadOnlyList<PlayerPackageDto>> DescribeAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid branchId,
        IReadOnlyList<PlayerPackageDto> packages,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var definitionIds = packages.Select(package => package.PackageDefinitionId).Distinct().ToList();
        var hours = await dbContext.PackageDefinitions
            .AsNoTracking()
            .Where(definition =>
                definition.OrganizationId == organizationId &&
                definition.BranchId == branchId &&
                definitionIds.Contains(definition.PackageDefinitionId))
            .ToDictionaryAsync(definition => definition.PackageDefinitionId, cancellationToken);
        var zone = BranchLocalTime.ResolveZone(await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId && branch.BranchId == branchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken));

        return packages
            .Select(package =>
                hours.TryGetValue(package.PackageDefinitionId, out var definition) &&
                HasHours(definition.AppliesFromMinuteOfDay, definition.AppliesToMinuteOfDay)
                    ? package with
                    {
                        AppliesFromMinuteOfDay = definition.AppliesFromMinuteOfDay,
                        AppliesToMinuteOfDay = definition.AppliesToMinuteOfDay,
                        AppliesNow = Covers(
                            definition.AppliesFromMinuteOfDay, definition.AppliesToMinuteOfDay,
                            now, now.AddSeconds(1), zone)
                    }
                    : package)
            .ToList();
    }

    /// <summary>
    /// Можно ли оплатить купленным пакетом отрезок <c>[fromUtc, untilUtc)</c>. Часы читаются из
    /// описания пакета в прайсе клуба. Неизвестный пакет — не наш вопрос: его отсутствие назовёт
    /// проверка, которая идёт рядом.
    /// </summary>
    internal static async Task<bool> CoversAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid branchId,
        Guid packageDefinitionId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        CancellationToken cancellationToken)
    {
        var hours = await dbContext.PackageDefinitions
            .AsNoTracking()
            .Where(definition =>
                definition.OrganizationId == organizationId &&
                definition.BranchId == branchId &&
                definition.PackageDefinitionId == packageDefinitionId)
            .Select(definition => new { definition.AppliesFromMinuteOfDay, definition.AppliesToMinuteOfDay })
            .SingleOrDefaultAsync(cancellationToken);

        if (hours is null || !HasHours(hours.AppliesFromMinuteOfDay, hours.AppliesToMinuteOfDay))
        {
            return true;
        }

        var timeZoneId = await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId && branch.BranchId == branchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken);

        return Covers(
            hours.AppliesFromMinuteOfDay,
            hours.AppliesToMinuteOfDay,
            fromUtc,
            untilUtc,
            BranchLocalTime.ResolveZone(timeZoneId));
    }
}
