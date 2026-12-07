namespace AFK4.Shared.Contracts.Platform.Auth;

/// <summary>
/// Отказы шага 2FA сотрудника платформы. Раньше все три были голым 401/429, и экран не мог
/// сказать, начинать ли вход заново или просто ввести код ещё раз.
/// </summary>
public static class PlatformAdminTwoFactorErrorCodeNames
{
    /// <summary>Сессия входа истекла: начать с пароля.</summary>
    public const string ChallengeExpired = "two_factor_challenge_expired";

    public const string CodeInvalid = "two_factor_code_invalid";

    /// <summary>Попытки кончились; рядом в ответе `lockedUntilUtc`.</summary>
    public const string Locked = "two_factor_locked";
}
