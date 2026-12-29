namespace AFK4.Shared.Contracts.Shifts;

/// <summary>Причины подписи, которые пишет не человек: экраны и выгрузки переводят их сами.</summary>
public static class ShiftSignOffReasonNames
{
    /// <summary>Смену сдали без связи сверх допуска: подписать было некому.</summary>
    public const string OfflineUnsigned = "offline: closed without connection, no manager sign-off";
}
