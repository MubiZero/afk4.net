namespace AFK4.Shared.Contracts.Shop;

/// <summary>
/// Машинные имена отказов по заказам бара. Английская фраза сервера в интерфейс не попадает: игрок
/// читает текст на своём языке, выбранный по этому коду.
/// </summary>
public static class ShopOrderErrorCodeNames
{
    /// <summary>
    /// Заказ уже не в том состоянии, из которого можно сделать это действие: его принял бар или
    /// отменили раньше. Игрок отменяет только то, что бар ещё не взял в работу.
    /// </summary>
    public const string InvalidTransition = "invalid_transition";

    public const string PlacementContextInvalid = "placement_context_invalid";

    public const string NoActiveSession = "no_active_session";
}
