namespace AFK4.Shared.Contracts.Platform.Auth;

/// <summary>Отказы управления сотрудниками платформы и активации их учёток.</summary>
public static class PlatformAdminDirectoryErrorCodeNames
{
    public const string NotFound = "not_found";

    public const string UnknownRole = "unknown_role";

    public const string InvalidInvitationLifetime = "invalid_invitation_lifetime";

    /// <summary>На платформе должен остаться хотя бы один полный администратор.</summary>
    public const string LastFullAdmin = "last_full_admin";

    public const string SelfDemotion = "self_demotion";

    /// <summary>Запись успели изменить параллельно: повторить действие.</summary>
    public const string Conflict = "conflict";

    /// <summary>Данные учётки не прошли проверку. Без подробностей: ответ не должен ничего говорить о коде.</summary>
    public const string InvalidDetails = "invalid_details";
}
