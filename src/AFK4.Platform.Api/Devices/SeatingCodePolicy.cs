using AFK4.Shared.Contracts.Devices;

namespace AFK4.Platform.Api.Devices;

/// <summary>Сколько живёт код посадки. Как он выглядит — в <see cref="SeatingCodeFormat"/>.</summary>
public static class SeatingCodePolicy
{
    /// <summary>
    /// Две минуты. Достаточно, чтобы перевести взгляд с монитора на телефон и набрать; мало,
    /// чтобы сфотографированный код пригодился кому-то из дома.
    /// </summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(2);
}
