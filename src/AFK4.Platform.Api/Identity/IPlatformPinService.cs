using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Shared.Contracts.Identity;

namespace AFK4.Platform.Api.Identity;

public enum SetPinStatus
{
    Updated,

    /// <summary>Не 4–8 цифр. Единственная причина отказа, о которой человеку говорят прямо.</summary>
    InvalidPin,

    PersonNotFound,

    /// <summary>PIN уже задан, а ни нынешнего PIN, ни кода из SMS нет.</summary>
    CurrentPinRequired,

    /// <summary>Нынешний PIN неверный или заперт; промах засчитан.</summary>
    CurrentPinRefused,

    /// <summary>Код из SMS не подошёл; подробности в <see cref="SetPinResult.Code"/>.</summary>
    CodeRefused,
}

/// <param name="Code">Итог проверки кода; только при <see cref="SetPinStatus.CodeRefused"/>.</param>
public sealed record SetPinResult(SetPinStatus Status, PhoneOtpCheckResult? Code = null);

public enum PinSignInStatus
{
    SignedIn,
    Refused,
}

public sealed record PinSignInResult(PinSignInStatus Status, PlatformPersonSessionResponse? Session)
{
    public static readonly PinSignInResult Refused = new(PinSignInStatus.Refused, null);

    public static PinSignInResult SignedIn(PlatformPersonSessionResponse session) =>
        new(PinSignInStatus.SignedIn, session);
}

public sealed record PinAuthenticationResult(
    PinSignInStatus Status,
    PlatformPersonEntity? Person,
    PlayerAccountEntity? Account)
{
    public static readonly PinAuthenticationResult Refused = new(PinSignInStatus.Refused, null, null);

    public static PinAuthenticationResult Authenticated(PlatformPersonEntity person, PlayerAccountEntity account) =>
        new(PinSignInStatus.SignedIn, person, account);
}
