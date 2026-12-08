namespace AFK4.Shared.Contracts.Players;

/// <summary>Отказы правки карточки гостя на стойке.</summary>
public static class PlayerCardErrorCodeNames
{
    /// <summary>
    /// Карточка подшита к аккаунту AFK4, и её номер принадлежит человеку: он доказан SMS, а клуб
    /// его сменить не может. Сменить номер может только сам человек.
    /// </summary>
    public const string PhoneOwnedByPerson = "phone_owned_by_person";
}
