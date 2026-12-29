namespace AFK4.Shared.Contracts.Pos;

/// <summary>
/// Машинные имена отказов по кассе. См. <see cref="Sessions.SessionErrorCodeNames"/> — та же
/// причина: чек мог измениться между тем, что кассир видит на экране, и тем, что уже случилось
/// на сервере.
/// </summary>
public static class PosErrorCodeNames
{
    /// <summary>Аннулировать можно только черновик или ожидающий оплаты чек — этот уже оплачен или аннулирован.</summary>
    public const string NotVoidable = "pos_sale_not_voidable";
    /// <summary>Кассир возвращает не свой или не свежий чек: это делает старший смены.</summary>
    public const string SelfRefundWindowClosed = "pos_sale_self_refund_window_closed";

    /// <summary>Вернуть деньги можно только за оплаченный чек — этот уже возвращён или ещё не оплачен.</summary>
    public const string NotRefundable = "pos_sale_not_refundable";

    /// <summary>Категорию товара скрыли, пока чек уже собирали, — продать его нельзя.</summary>
    public const string CategoryHidden = "product_category_hidden";

    public const string InvalidPaymentSplit = "invalid_payment_split";

    public const string MixedCurrency = "mixed_currency";

    public const string PlayerRequiredForWallet = "player_required_for_wallet";

    public const string OutOfStock = "out_of_stock";

    /// <summary>Внутренний отказ склада; наружу уходит как OutOfStock.</summary>
    public const string InsufficientStock = "insufficient_stock";

    public const string SaleNotPayable = "sale_not_payable";

    public const string SaleNotFound = "sale_not_found";

    public const string ProductUnavailable = "product_unavailable";

    public const string SettlementFailed = "settlement_failed";

    public const string PaymentSnapshotInvalid = "payment_snapshot_invalid";

    public const string SaleSnapshotInvalid = "sale_snapshot_invalid";
}
