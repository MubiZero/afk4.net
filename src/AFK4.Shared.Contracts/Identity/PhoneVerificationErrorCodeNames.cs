namespace AFK4.Shared.Contracts.Identity;

/// <summary>
/// Причины отказа при проверке телефона кодом из SMS: вход, регистрация, сброс пароля, приглашение
/// сотрудника. Клиенты подбирают по ним слова на своём языке; раньше каждый сравнивал строки сам.
/// </summary>
public static class PhoneVerificationErrorCodeNames
{
    /// <summary>Номер не похож на телефон.</summary>
    public const string InvalidPhone = "invalid_phone";

    /// <summary>Код неверный; рядом в ответе приходит `remainingAttempts`.</summary>
    public const string InvalidCode = "invalid_code";

    /// <summary>Код истёк или не запрашивался: нужен новый.</summary>
    public const string CodeExpired = "code_expired";

    /// <summary>Попытки кончились: нужен новый код.</summary>
    public const string TooManyAttempts = "too_many_attempts";

    /// <summary>Активного кода нет: его не запрашивали или он уже использован.</summary>
    public const string NoActiveCode = "no_active_code";
}
