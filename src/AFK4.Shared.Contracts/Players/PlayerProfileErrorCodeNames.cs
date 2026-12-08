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

    /// <summary>PIN уже задан: сменить его можно нынешним PIN или кодом из SMS на номер аккаунта.</summary>
    public const string CurrentPinRequired = "current_pin_required";

    /// <summary>Нынешний PIN неверный или заперт после пяти промахов.</summary>
    public const string CurrentPinRefused = "current_pin_refused";
}
