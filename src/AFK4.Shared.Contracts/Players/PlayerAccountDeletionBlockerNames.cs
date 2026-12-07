namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Почему игрок пока не может удалить аккаунт.
/// </summary>
public static class PlayerAccountDeletionBlockerNames
{
    public const string ActiveSession = "active_session";

    public const string OutstandingDebt = "outstanding_debt";

    public const string RemainingBalance = "remaining_balance";
}
