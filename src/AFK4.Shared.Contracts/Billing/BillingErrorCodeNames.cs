namespace AFK4.Shared.Contracts.Billing;

/// <summary>
/// Машинные имена отказов по деньгам игрока (возврат, ручная коррекция, гашение долга). См.
/// <see cref="Tariffs.TariffErrorCodeNames"/> — та же причина: касса и приложение игрока работают
/// на трёх языках, а английская фраза сервера в интерфейс попадать не должна.
/// </summary>
public static class BillingErrorCodeNames
{
    /// <summary>Уже вернули часть или всё — запрошенный возврат больше того, что осталось.</summary>
    public const string RefundExceedsRemaining = "refund_exceeds_remaining";

    /// <summary>Пакетом уже играли: деньги за него не возвращаются.</summary>
    public const string PackageAlreadyUsed = "package_already_used";

    /// <summary>Пакет возвращают только всей суммой сразу.</summary>
    public const string PackageRefundWholeOnly = "package_refund_whole_only";

    /// <summary>Сумма выше лимита сотрудника на операцию или на смену: одобрение тут не поможет.</summary>
    public const string MoneyCapExceeded = "money_cap_exceeded";

    /// <summary>Свою заявку одобрить нельзя: это делает другой сотрудник или владелец клуба.</summary>
    public const string SelfApprovalForbidden = "self_approval_forbidden";

    /// <summary>Причина поправки вручную короче восьми символов — её потом никто не прочитает.</summary>
    public const string CorrectionReasonTooShort = "correction_reason_too_short";

    /// <summary>Долг уже меньше суммы платежа — кто-то погасил его первым.</summary>
    public const string DebtPaymentExceedsBalance = "debt_payment_exceeds_balance";

    /// <summary>На кошельке не хватает денег: заказ в баре, пакет, бронь, расчёт и гашение долга.</summary>
    public const string InsufficientFunds = "insufficient_funds";

    /// <summary>
    /// То же «не хватает денег», но так отвечают старт и продление сессии из приложения игрока и
    /// оболочки. Имя другое по давней привычке клиентов; одно из двух придётся выбрать отдельно.
    /// </summary>
    public const string InsufficientBalance = "insufficient_balance";

    /// <summary>В пакете игрока осталось меньше минут, чем нужно для сессии.</summary>
    public const string InsufficientPackageTime = "insufficient_package_time";
}
