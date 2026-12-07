namespace AFK4.Shared.Contracts.Sessions;

/// <summary>
/// Что сервер велит ПК после сверки сессии. Запереть и отпереть совпадают с типами команд
/// (<c>DeviceCommandTypeNames</c>): сервер тут же отправляет ПК команду того же типа.
/// </summary>
public static class SessionReconciliationActionNames
{
    public const string Lock = "lock";

    public const string Unlock = "unlock";

    /// <summary>ПК прав, менять нечего.</summary>
    public const string Continue = "continue";
}
