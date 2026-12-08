namespace AFK4.Shared.Contracts.Notifications;

/// <summary>
/// The closed registry of notification template keys. Callers reference these constants rather
/// than literal strings so a typo is a compile error, and the server's EmbeddedTemplateProvider
/// validates <see cref="All"/> at startup so a template missing from locales/*.json (keys notify.*) is a startup error rather
/// than a silent runtime drop. Trigger integrations (§7 of the spec) add their keys here.
/// Лежит в контрактах, потому что ключ ходит по сети: приложение игрока по
/// PlayerNotificationDto.TemplateKey и по пушу выбирает значок и экран.
/// </summary>
public static class NotificationTemplateKeys
{
    /// <summary>Trivial end-to-end probe template shipped with the core backbone (Stage 1).</summary>
    public const string Test = "notification.test";

    /// <summary>Self-service password reset for a staff/owner account (Stage 3).</summary>
    public const string StaffPasswordReset = "staff.password_reset";

    /// <summary>SMS phone verification code for staff registration (Phase B).</summary>
    public const string StaffPhoneVerification = "staff.phone_verification";

    /// <summary>SMS phone verification code for a player confirming their own number.</summary>
    public const string PlayerPhoneVerification = "player.phone_verification";

    /// <summary>SMS sign-in code for a player entering without a PIN.</summary>
    public const string PlayerSignInCode = "player.sign_in_code";

    /// <summary>SMS на прежний номер: номер аккаунта сменили. Если это не владелец, он узнает сразу.</summary>
    public const string PlayerPhoneChanged = "player.phone_changed";

    /// <summary>SMS password-reset code for a staff/owner account (Phase D).</summary>
    public const string StaffPasswordResetSms = "staff.password_reset_sms";

    /// <summary>Owner invite email carrying the invite code/link (Stage 3).</summary>
    public const string OrganizationOwnerInvite = "owner.invite";

    /// <summary>Staff invite email carrying the invite code; invitee sets their own password on accept (Stage 3, additive).</summary>
    public const string StaffInvite = "staff.invite";

    /// <summary>Приглашение сотрудника коротким кодом. Основной путь: почта есть не у каждого.</summary>
    public const string StaffInviteSms = "staff.invite_sms";

    /// <summary>Invoice issued to the organization owner (Stage 4 billing trigger).</summary>
    public const string InvoiceIssued = "invoice.issued";

    /// <summary>Invoice payment receipt to the organization owner (Stage 4 billing trigger).</summary>
    public const string InvoicePaid = "invoice.paid";

    /// <summary>Invoice overdue dunning notice to the organization owner (Stage 4 billing trigger).</summary>
    public const string InvoiceOverdue = "invoice.overdue";

    /// <summary>Pre-due reminder sent ahead of the invoice due date (Stage 4 billing trigger).</summary>
    public const string InvoiceDueSoon = "invoice.due_soon";

    /// <summary>Shift cash-variance alert to the organization owner (Stage 5 operational trigger).</summary>
    public const string ShiftDiscrepancy = "shift.discrepancy";

    /// <summary>Low-stock alert to the organization owner when stock-on-hand reaches the reorder threshold (Stage 5 operational trigger).</summary>
    public const string LowStock = "inventory.low_stock";

    /// <summary>Daily owner summary digest — revenue, shifts and cash discrepancies for the prior day (Stage 5 digest trigger).</summary>
    public const string OwnerDailySummary = "owner.daily_summary";

    /// <summary>Ответы бота AFK4.NET в Telegram: чат привязан, отвязан, ссылка не подошла.</summary>
    public const string TelegramLinked = "telegram.linked";

    public const string TelegramUnlinked = "telegram.unlinked";

    public const string TelegramLinkExpired = "telegram.link_expired";

    /// <summary>Итоги закрытой смены и сводка филиала за вчера — в Telegram тем, кто подключил отчёты.</summary>
    public const string ShiftClosed = "shift.closed";

    public const string BranchDailySummary = "branch.daily_summary";

    /// <summary>В клубе отключали свет: ПК выключились разом, гостям вернули время (Telegram).</summary>
    public const string PowerOutage = "branch.power_outage";

    /// <summary>ПК критично болен (docs/operations/pc-health.md): диск отказывает или видеокарта перегревается.</summary>
    public const string DeviceDiskFailing = "device.disk_failing";

    public const string DeviceGpuOverheating = "device.gpu_overheating";

    /// <summary>Игровые ПК филиала замолчали (Telegram): не по команде и не из-за отключения света.</summary>
    public const string DeviceOffline = "device.offline";

    /// <summary>Офлайн-журнал стойки дослан на сервер: что принято и что отклонено (Telegram).</summary>
    public const string OfflineJournalSynced = "branch.offline_journal_synced";

    /// <summary>Platform announcement (severity warning or above) delivered to the organization owner (Wave D §3).</summary>
    public const string PlatformAnnouncement = "platform.announcement";

    /// <summary>Scheduled report digest — a recurring CSV report delivered to the owner as an attachment (Stage 5 digest trigger).</summary>
    public const string ScheduledReport = "report.scheduled";

    /// <summary>Пуш игроку: до конца оплаченного времени осталось немного, ещё можно продлить.</summary>
    public const string PlayerSessionEnding = "player.session_ending";

    /// <summary>Пуш игроку: до брони остался час.</summary>
    public const string PlayerReservationSoon = "player.reservation_soon";

    /// <summary>Пуш игроку: заявку на пополнение подтвердили, деньги на балансе.</summary>
    public const string PlayerBalanceToppedUp = "player.balance_topped_up";

    /// <summary>Пуш игроку: заказ из бара собран и его несут за место.</summary>
    public const string PlayerOrderReady = "player.order_ready";

    /// <summary>Пуш игроку: клуб подтвердил заявку на бронь.</summary>
    public const string PlayerReservationConfirmed = "player.reservation_confirmed";

    /// <summary>Пуш игроку: клуб отказал в брони, деньги разморожены.</summary>
    public const string PlayerReservationRejected = "player.reservation_rejected";

    /// <summary>Пуш игроку: клуб подарил деньги на день рождения.</summary>
    public const string PlayerBirthdayGift = "player.birthday_gift";

    /// <summary>Пуш игроку: клуб впервые ответил на его отзыв.</summary>
    public const string PlayerReviewReplied = "player.review_replied";

    public static readonly IReadOnlyList<string> All =
        [Test, StaffPasswordReset, StaffPhoneVerification, PlayerPhoneVerification, PlayerSignInCode, PlayerPhoneChanged, StaffPasswordResetSms, OrganizationOwnerInvite, StaffInvite, StaffInviteSms, InvoiceIssued, InvoicePaid, InvoiceOverdue, InvoiceDueSoon, ShiftDiscrepancy, LowStock, OwnerDailySummary, ScheduledReport, PlatformAnnouncement, PlayerSessionEnding, PlayerReservationSoon, PlayerBalanceToppedUp, PlayerOrderReady, PlayerReservationConfirmed, PlayerReservationRejected, PlayerBirthdayGift, PlayerReviewReplied, TelegramLinked, TelegramUnlinked, TelegramLinkExpired, ShiftClosed, BranchDailySummary, PowerOutage, DeviceDiskFailing, DeviceGpuOverheating, DeviceOffline, OfflineJournalSynced];
}
