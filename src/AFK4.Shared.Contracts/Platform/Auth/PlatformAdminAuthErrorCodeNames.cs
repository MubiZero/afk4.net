namespace AFK4.Shared.Contracts.Platform.Auth;

/// <summary>
/// Отказы входа и учётки сотрудника платформы.
/// </summary>
public static class PlatformAdminAuthErrorCodeNames
{
    public const string TwoFactorChallengeExpired = "two_factor_challenge_expired";

    public const string TwoFactorCodeInvalid = "two_factor_code_invalid";

    public const string TwoFactorLocked = "two_factor_locked";

    /// <summary>Данные учётки не прошли проверку. Без подробностей: ответ не должен ничего говорить о коде.</summary>
    public const string InvalidDetails = "invalid_details";
}
