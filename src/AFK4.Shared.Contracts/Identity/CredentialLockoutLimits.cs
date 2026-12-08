namespace AFK4.Shared.Contracts.Identity;

/// <summary>
/// Блокировка после неверных попыток: пароль сотрудника и администратора платформы, PIN игрока,
/// второй фактор. Одно правило, чтобы подсказка «попробуйте через 15 минут» была верна везде.
/// Порог не про подбор, а про человека, промахнувшегося раскладкой: исправиться он успевает.
/// </summary>
public static class CredentialLockoutLimits
{
    /// <summary>Сколько неверных попыток подряд до блокировки.</summary>
    public const int MaxFailedAttempts = 5;

    /// <summary>На сколько минут вход закрывается после последней неверной попытки.</summary>
    public const int LockoutMinutes = 15;

    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(LockoutMinutes);
}
