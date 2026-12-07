namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Отказы игроку на старт, продление и расчёт цены.
/// </summary>
public static class PlayerOfferErrorCodeNames
{
    public const string InvalidTariff = "invalid_tariff";

    public const string InvalidDuration = "invalid_duration";

    /// <summary>ПК не привязан к месту.</summary>
    public const string DeviceNotAssigned = "device_not_assigned";
}
