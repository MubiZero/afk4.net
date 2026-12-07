namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Отказы правки профиля игрока.
/// </summary>
public static class PlayerProfileErrorCodeNames
{
    public const string InvalidDisplayName = "invalid_display_name";

    public const string UnsupportedLocale = "unsupported_locale";

    public const string InvalidBirthDate = "invalid_birth_date";

    public const string InvalidPin = "invalid_pin";
}
