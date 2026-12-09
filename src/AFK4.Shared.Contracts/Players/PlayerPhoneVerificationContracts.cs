namespace AFK4.Shared.Contracts.Players;

public sealed record PlayerPhoneVerificationStartedResponse(int ExpiresInSeconds, int ResendAfterSeconds);

/// <summary>
/// Ответ на просьбу прислать код: сколько он живёт и когда можно просить следующий. Общий для
/// входа-регистрации и для подтверждения номера в профиле.
/// </summary>
public sealed record PlayerCodeSignInStartedResponse(int ExpiresInSeconds, int ResendAfterSeconds);
