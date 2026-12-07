using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Loyalty;

/// <summary>
/// За что начислен кешбэк. Причина записи журнала (CashbackEntryDto.Reason) собирается как
/// `cashback:{источник}` или `cashback:{источник}:{id}`: первая часть — LedgerEntryTypeNames.Cashback,
/// вторая — одно из этих значений. Приложение по нему подписывает начисление.
/// </summary>
public static class CashbackSourceNames
{
    /// <summary>За пополнение кошелька.</summary>
    public const string TopUp = "topup";

    /// <summary>За заказ в баре.</summary>
    public const string Shop = "shop";

    /// <summary>За оплаченное время сессии.</summary>
    public const string Session = "session";

    /// <summary>Причина записи журнала: `cashback:topup`, `cashback:shop:{id}`.</summary>
    public static string Reason(string source, Guid? subjectId = null) =>
        subjectId is { } id
            ? $"{LedgerEntryTypeNames.Cashback}:{source}:{id:D}"
            : $"{LedgerEntryTypeNames.Cashback}:{source}";
}
