namespace AFK4.Shared.Contracts.Identity;

/// <summary>
/// Смена номера аккаунта самим человеком, шаг первый: код уходит на НОВЫЙ номер. Владение им
/// доказывается прежде, чем он станет номером аккаунта.
/// </summary>
public sealed record StartPhoneChangeRequest(string Phone);

/// <summary>
/// Шаг второй: код с нового номера и сетевой PIN. Код доказывает, что новый номер в руках, PIN, что
/// это владелец аккаунта, а не тот, кто подобрал открытое приложение.
/// </summary>
public sealed record ConfirmPhoneChangeRequest(string Phone, string Code, string Pin);

/// <summary>
/// Отказы смены номера сверх общих отказов кода (<see cref="PhoneVerificationErrorCodeNames"/>):
/// неверный код, занятый номер и лимиты отправки приходят теми же кодами, что при входе.
/// </summary>
public static class PhoneChangeErrorCodeNames
{
    /// <summary>Новый номер совпадает с нынешним.</summary>
    public const string SamePhone = "same_phone";

    /// <summary>PIN не задан: подтвердить смену нечем, сначала его задают в профиле.</summary>
    public const string PinNotSet = "pin_not_set";

    /// <summary>
    /// PIN задан или сменён недавно, номер им пока не меняют; <c>retryAfterSeconds</c> говорит,
    /// сколько ждать. Иначе подобравший открытое приложение задал бы свой PIN и сразу увёл номер.
    /// </summary>
    public const string PinTooFresh = "pin_too_fresh";

    /// <summary>PIN неверный или заперт после пяти промахов.</summary>
    public const string PinRefused = "pin_refused";

    /// <summary>Человек сидит за ПК: номер меняют после сессии.</summary>
    public const string ActiveSession = "active_session";

    /// <summary>Одновременно шла другая смена этого номера или аккаунта; повторить.</summary>
    public const string Conflict = "phone_change_conflict";
}
