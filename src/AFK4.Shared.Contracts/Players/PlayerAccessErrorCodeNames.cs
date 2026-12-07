namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Отказы входа игрока в клуб: запрос не дошёл до ручки.
/// </summary>
public static class PlayerAccessErrorCodeNames
{
    /// <summary>У игрока нет карточки в этом клубе.</summary>
    public const string ClubNotSelected = "club_not_selected";

    /// <summary>Сеть клубов закрыла игроку вход.</summary>
    public const string NetworkBanned = "network_banned";
}
