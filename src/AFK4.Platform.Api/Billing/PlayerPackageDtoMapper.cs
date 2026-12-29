using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Packages;

namespace AFK4.Platform.Api.Billing;

public static class PlayerPackageDtoMapper
{
    public static PlayerPackageDto ToDto(
        this PlayerPackageEntity package, PackageRemainingSeconds remaining, PackageHoursDto? hours) => new(
        package.PlayerPackageId,
        package.PackageDefinitionId,
        package.PlayerAccountId,
        package.Name,
        new MoneyDto(package.CurrencyCode, package.PurchasedPriceMinorUnits),
        package.IncludedSeconds,
        package.BonusSeconds,
        remaining.IncludedSeconds,
        remaining.BonusSeconds,
        package.PurchasedAtUtc,
        package.ExpiresAtUtc,
        hours?.AppliesFromMinuteOfDay,
        hours?.AppliesToMinuteOfDay);
}
