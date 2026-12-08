using System.Globalization;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Notifications.Telegram;

/// <summary>
/// Что приходит в Telegram тем, кто подключил «Отчёты в Telegram»: итоги каждой закрытой смены,
/// тревога о расхождении кассы и утренняя сводка за вчера. Получатели — сотрудники этого филиала с
/// правом смотреть отчёты: управляющий одного зала не получает чужую выручку.
/// </summary>
public sealed class TelegramReports(
    PlatformDbContext db,
    INotificationService notifications,
    IReportService reports,
    OrganizationAdminReportService summaries)
{
    /// <summary>С какого часа по времени клуба уходит сводка за вчера: к утру, а не в полночь.</summary>
    public const int DigestLocalHour = 9;

    /// <summary>Сколько ПК называть по имени в сообщении «нет связи»; остальные считаются числом.</summary>
    private const int MaxListedPcs = 8;

    private static readonly string[] ReportRoles =
        new[]
        {
            OrganizationRoleNames.OrganizationOwner, OrganizationRoleNames.BranchManager, OrganizationRoleNames.ShiftSupervisor,
            OrganizationRoleNames.Operator, OrganizationRoleNames.Technician, OrganizationRoleNames.Accountant
        }
        .Where(role => OrganizationPermissionCatalog.GetPermissions([role]).Contains(OrganizationPermissionNames.ViewReports))
        .ToArray();

    public async Task ShiftClosedAsync(ShiftEntity shift, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(shift.OrganizationId, shift.BranchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == shift.BranchId, cancellationToken);
        var revenue = await reports.GetShiftRevenueAsync(shift.OrganizationId, shift.BranchId, shift.ShiftId, cancellationToken);
        if (revenue is null)
        {
            return;
        }

        var closedBy = shift.ClosedByStaffUserId is { } closedById
            ? await db.StaffUsers.AsNoTracking().Where(row => row.StaffUserId == closedById).Select(row => row.DisplayName).SingleOrDefaultAsync(cancellationToken)
            : null;
        var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
        var locale = branch.PreferredLocale;
        var currency = shift.CurrencyCode;

        foreach (var recipient in recipients)
        {
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.ShiftClosed,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, locale),
                Tokens: new Dictionary<string, string>
                {
                    ["branchName"] = branch.Name,
                    ["closedBy"] = closedBy ?? "—",
                    ["period"] = $"{LocalTime(shift.OpenedAtUtc, zone)} – {LocalTime(shift.ClosedAtUtc ?? shift.OpenedAtUtc, zone)}",
                    ["earnedTotal"] = ReportMoney.Format(revenue.Earned.Total.MinorUnits, currency, locale),
                    ["earnedTime"] = ReportMoney.Format(revenue.Earned.Time.MinorUnits, currency, locale),
                    ["earnedGoods"] = ReportMoney.Format(revenue.Earned.Goods.MinorUnits, currency, locale),
                    ["earnedTournaments"] = ReportMoney.Format(revenue.Earned.Tournaments.MinorUnits, currency, locale),
                    ["cashIn"] = ReportMoney.Format(revenue.Inflow.Cash.MinorUnits, currency, locale),
                    ["nonCashIn"] = ReportMoney.Format(revenue.Inflow.NonCash.MinorUnits, currency, locale),
                    ["expectedCash"] = ReportMoney.Format(shift.ExpectedCashMinorUnits, currency, locale),
                    ["countedCash"] = ReportMoney.Format(shift.CountedCashMinorUnits, currency, locale),
                    ["difference"] = ReportMoney.Format(shift.DifferenceMinorUnits, currency, locale, signed: true),
                },
                IdempotencyKey: $"shift-closed:{shift.ShiftId:N}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: shift.OrganizationId,
                BranchId: shift.BranchId), cancellationToken);
        }
    }

    /// <summary>Тревога о расхождении — тем же, кто получает итоги смены, сразу после них.</summary>
    public async Task DiscrepancyAsync(ShiftEntity shift, string organizationName, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(shift.OrganizationId, shift.BranchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == shift.BranchId, cancellationToken);
        var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
        foreach (var recipient in recipients)
        {
            var locale = branch.PreferredLocale;
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.ShiftDiscrepancy,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, locale),
                Tokens: new Dictionary<string, string>
                {
                    ["displayName"] = recipient.DisplayName,
                    ["organizationName"] = organizationName,
                    ["branchName"] = branch.Name,
                    ["difference"] = ReportMoney.Format(shift.DifferenceMinorUnits, shift.CurrencyCode, locale, signed: true),
                    ["countedCash"] = ReportMoney.Format(shift.CountedCashMinorUnits, shift.CurrencyCode, locale),
                    ["expectedCash"] = ReportMoney.Format(shift.ExpectedCashMinorUnits, shift.CurrencyCode, locale),
                    // Суммы уже со знаком валюты: в шаблоне письма валюта стоит отдельным токеном.
                    ["currency"] = string.Empty,
                    ["closedDate"] = LocalTime(shift.ClosedAtUtc ?? shift.OpenedAtUtc, zone),
                },
                IdempotencyKey: $"shift-discrepancy:{shift.ShiftId:N}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: shift.OrganizationId,
                BranchId: shift.BranchId), cancellationToken);
        }
    }

    /// <summary>
    /// Сводка за вчера по каждому филиалу, где кто-то подключил Telegram. Выручка — по тому же правилу,
    /// что «Сводка» в Панели (<see cref="OrganizationAdminReportService"/>): владелец не должен видеть две
    /// разные цифры за один день. Задание тикает раз в час; ключ повтора не даёт отправить дважды.
    /// </summary>
    public async Task<int> DailyDigestAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        var branchIds = await (
            from assignment in db.StaffRoleAssignments
            join staff in db.StaffUsers on assignment.StaffUserId equals staff.StaffUserId
            where staff.IsActive && staff.TelegramChatId != null && ReportRoles.Contains(assignment.RoleName)
            select assignment.BranchId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var sent = 0;
        foreach (var branch in await db.Branches.AsNoTracking().Where(row => branchIds.Contains(row.BranchId)).ToListAsync(cancellationToken))
        {
            var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
            var localNow = BranchLocalTime.At(now, zone);
            if (localNow.Hour < DigestLocalHour)
            {
                continue;
            }

            var day = DateOnly.FromDateTime(localNow.DateTime).AddDays(-1);
            var summary = await summaries.GetSummaryAsync(branch.OrganizationId, branch.BranchId, day, day, cancellationToken);
            var currency = summary.Figures.NetRevenue.CurrencyCode;
            var locale = branch.PreferredLocale;
            foreach (var recipient in await RecipientsAsync(branch.OrganizationId, branch.BranchId, cancellationToken))
            {
                await notifications.SendAsync(new NotificationRequest(
                    TemplateKey: NotificationTemplateKeys.BranchDailySummary,
                    Category: NotificationCategory.Digest,
                    Recipient: Recipient(recipient, locale),
                    Tokens: new Dictionary<string, string>
                    {
                        ["branchName"] = branch.Name,
                        ["date"] = day.ToString("dd.MM.yyyy", CultureInfo.InvariantCulture),
                        ["revenue"] = ReportMoney.Format(summary.Figures.NetRevenue.MinorUnits, currency, locale),
                        ["gameplay"] = ReportMoney.Format(summary.Figures.GameplayRevenue.MinorUnits, currency, locale),
                        ["goods"] = ReportMoney.Format(summary.Figures.PosNetSales.MinorUnits, currency, locale),
                        ["tournaments"] = ReportMoney.Format(summary.Figures.TournamentRevenue.MinorUnits, currency, locale),
                        ["playedHours"] = (summary.Figures.GameplaySeconds / 3600m).ToString("0.#", ReportMoney.Culture(locale)),
                        ["attentionCount"] = summary.AttentionTotalCount.ToString(CultureInfo.InvariantCulture),
                    },
                    IdempotencyKey: $"branch-daily:{branch.BranchId:N}:{day:yyyy-MM-dd}:{recipient.StaffUserId:N}",
                    PreferredChannels: [NotificationChannel.Telegram],
                    OrganizationId: branch.OrganizationId,
                    BranchId: branch.BranchId), cancellationToken);
                sent++;
            }
        }

        return sent;
    }

    /// <summary>
    /// В клубе отключали свет (docs/roadmap/power-outage-resume.md): сколько ПК выключились разом и что время
    /// гостям возвращено. Одно сообщение на отключение — ключ повтора по его началу.
    /// </summary>
    public async Task PowerOutageAsync(Guid organizationId, Guid branchId, DateTimeOffset startedAtUtc, int pcCount, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(organizationId, branchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == branchId, cancellationToken);
        var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
        foreach (var recipient in recipients)
        {
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.PowerOutage,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, branch.PreferredLocale),
                Tokens: new Dictionary<string, string>
                {
                    ["branchName"] = branch.Name,
                    ["time"] = LocalTime(startedAtUtc, zone),
                    ["pcCount"] = pcCount.ToString(CultureInfo.InvariantCulture),
                },
                IdempotencyKey: $"power-outage:{branchId:N}:{startedAtUtc.ToUnixTimeSeconds() / 600}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: organizationId,
                BranchId: branchId), cancellationToken);
        }
    }

    /// <summary>
    /// ПК критично болен (docs/operations/pc-health.md): диск отказывает или видеокарта перегревается. Одно
    /// сообщение на переход в эту беду — ключ повтора по её началу.
    /// </summary>
    public async Task DeviceHealthAsync(DeviceEntity device, string issue, string detail, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(device.OrganizationId, device.BranchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == device.BranchId, cancellationToken);
        var template = issue == DeviceHealthIssueNames.DiskFailing
            ? NotificationTemplateKeys.DeviceDiskFailing
            : NotificationTemplateKeys.DeviceGpuOverheating;
        var pcName = string.IsNullOrWhiteSpace(device.DisplayName) ? device.MachineName : device.DisplayName;
        foreach (var recipient in recipients)
        {
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: template,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, branch.PreferredLocale),
                Tokens: new Dictionary<string, string>
                {
                    ["branchName"] = branch.Name,
                    ["pcName"] = pcName,
                    ["detail"] = detail,
                },
                IdempotencyKey: $"device-health:{device.DeviceId:N}:{issue}:{device.HealthIssueSinceUtc?.ToUnixTimeSeconds()}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: device.OrganizationId,
                BranchId: device.BranchId), cancellationToken);
        }
    }

    /// <summary>
    /// Игровые ПК филиала замолчали (<see cref="Devices.DeviceOfflineAlerts"/>): одно сообщение на всю группу, которая
    /// пропала разом, а не по сообщению на ПК. Ключ повтора — по первому ПК группы и его последнему сердцебиению.
    /// </summary>
    public async Task DevicesOfflineAsync(Guid organizationId, Guid branchId, IReadOnlyList<DeviceEntity> devices, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(organizationId, branchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == branchId, cancellationToken);
        var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
        var names = devices.Select(device => string.IsNullOrWhiteSpace(device.DisplayName) ? device.MachineName : device.DisplayName).ToList();
        var listed = string.Join(", ", names.Take(MaxListedPcs)) + (names.Count > MaxListedPcs ? $" +{names.Count - MaxListedPcs}" : string.Empty);
        var lastSeen = devices.Min(device => device.LastHeartbeatAtUtc!.Value);
        foreach (var recipient in recipients)
        {
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.DeviceOffline,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, branch.PreferredLocale),
                Tokens: new Dictionary<string, string>
                {
                    ["branchName"] = branch.Name,
                    ["pcNames"] = listed,
                    ["pcCount"] = devices.Count.ToString(CultureInfo.InvariantCulture),
                    ["time"] = LocalTime(lastSeen, zone),
                },
                IdempotencyKey: $"device-offline:{devices[0].DeviceId:N}:{devices[0].LastHeartbeatAtUtc!.Value.ToUnixTimeSeconds()}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: organizationId,
                BranchId: branchId), cancellationToken);
        }
    }

    /// <summary>
    /// Офлайн-журнал стойки дослан (<see cref="Sessions.OfflineJournalIngest"/>): сколько посадок, продлений и продаж
    /// принято, сколько денег взято и что сервер отклонил. Ключ повтора — по первой принятой записи: повторная отправка
    /// того же журнала приходит дублями и сообщения не даёт.
    /// </summary>
    public async Task OfflineJournalSyncedAsync(Guid organizationId, Guid branchId, OfflineJournalSummary summary, CancellationToken cancellationToken)
    {
        var recipients = await RecipientsAsync(organizationId, branchId, cancellationToken);
        if (recipients.Count == 0)
        {
            return;
        }

        var branch = await db.Branches.AsNoTracking().SingleAsync(row => row.BranchId == branchId, cancellationToken);
        var zone = BranchLocalTime.ResolveZone(branch.PreferredTimeZone);
        var locale = branch.PreferredLocale;
        foreach (var recipient in recipients)
        {
            await notifications.SendAsync(new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.OfflineJournalSynced,
                Category: NotificationCategory.Operational,
                Recipient: Recipient(recipient, locale),
                Tokens: new Dictionary<string, string>
                {
                    ["branchName"] = branch.Name,
                    ["since"] = LocalTime(summary.FromUtc, zone),
                    ["till"] = LocalTime(summary.ToUtc, zone),
                    ["sessions"] = summary.Sessions.ToString(CultureInfo.InvariantCulture),
                    ["extensions"] = summary.Extensions.ToString(CultureInfo.InvariantCulture),
                    ["sales"] = summary.Sales.ToString(CultureInfo.InvariantCulture),
                    ["cash"] = ReportMoney.Format(summary.CashMinorUnits, summary.CurrencyCode, locale),
                    ["rejected"] = summary.Rejected.ToString(CultureInfo.InvariantCulture),
                    ["rejectedCash"] = ReportMoney.Format(summary.RejectedMinorUnits, summary.CurrencyCode, locale),
                },
                IdempotencyKey: $"offline-journal:{branchId:N}:{summary.FirstRecordId}:{recipient.StaffUserId:N}",
                PreferredChannels: [NotificationChannel.Telegram],
                OrganizationId: organizationId,
                BranchId: branchId), cancellationToken);
        }
    }

    private async Task<IReadOnlyList<StaffUserEntity>> RecipientsAsync(Guid organizationId, Guid branchId, CancellationToken cancellationToken) =>
        await (
            from assignment in db.StaffRoleAssignments
            join staff in db.StaffUsers on assignment.StaffUserId equals staff.StaffUserId
            where assignment.OrganizationId == organizationId
                && assignment.BranchId == branchId
                && ReportRoles.Contains(assignment.RoleName)
                && staff.IsActive
                && staff.TelegramChatId != null
            select staff)
            .Distinct()
            .AsNoTracking()
            .ToListAsync(cancellationToken);

    private static NotificationRecipient Recipient(StaffUserEntity staff, string locale) => new(
        Locale: locale,
        StaffUserId: staff.StaffUserId,
        TelegramChatId: staff.TelegramChatId!.Value.ToString(CultureInfo.InvariantCulture));

    private static string LocalTime(DateTimeOffset instant, TimeZoneInfo zone) =>
        BranchLocalTime.At(instant, zone).ToString("dd.MM HH:mm", CultureInfo.InvariantCulture);
}
