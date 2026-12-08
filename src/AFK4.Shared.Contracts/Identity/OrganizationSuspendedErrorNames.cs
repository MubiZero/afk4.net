namespace AFK4.Shared.Contracts.Identity;

/// <summary>
/// Ответ 403 для приостановленной организации: <c>{ error, status, reason }</c>. Панель, агент и мастер
/// установки узнают отказ по этому имени, поэтому оно живёт здесь, а не строкой в трёх местах сервера.
/// </summary>
public static class OrganizationSuspendedErrorNames
{
    public const string Error = "OrganizationSuspended";
}
