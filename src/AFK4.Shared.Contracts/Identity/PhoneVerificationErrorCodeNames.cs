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

    /// <summary>Новый код просят слишком рано; рядом в ответе `resendAfterSeconds`.</summary>
    public const string CooldownActive = "cooldown_active";

    /// <summary>Слишком много запросов кода с этого номера.</summary>
    public const string RateLimited = "rate_limited";

    /// <summary>SMS сейчас не уходят.</summary>
    public const string SmsUnavailable = "sms_unavailable";

    /// <summary>Номер уже привязан к другому аккаунту.</summary>
    public const string PhoneAlreadyInUse = "phone_already_in_use";
}
