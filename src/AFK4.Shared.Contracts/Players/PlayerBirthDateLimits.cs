namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Возраст по дню рождения, который сервер принимает. Младше — это ошибка ввода, а не игрок клуба;
/// старше — тоже. Календарь в приложении не даёт выбрать то, что сервер отвергнет как
/// PlayerProfileErrorCodeNames.InvalidBirthDate.
/// </summary>
public static class PlayerBirthDateLimits
{
    public const int MinAge = 5;

    public const int MaxAge = 110;
}
