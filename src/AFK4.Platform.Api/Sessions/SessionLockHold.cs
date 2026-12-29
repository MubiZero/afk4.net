using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Devices;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// ПК, запертый намеренно, — пауза, «Блокировать» из меню ПК, автозащита по времени или лимиту —
/// сердцебиение и сверка не открывают. Раньше планировщик видел «сессия идёт, а локальной нет» и
/// отпирал ПК через несколько секунд: пауза и блокировка оператора жили до следующего сердцебиения,
/// а игрок играл, пока время на сервере стояло.
///
/// Правда здесь одна и живёт в журнале команд: последняя команда lock/unlock ПК решает. Живой lock
/// (в пути, принят или выполнен) держится, пока не придёт unlock — от Панели, продления или
/// возобновления. Любой unlock снимает держание, каким бы ни вышел его статус: платящего игрока
/// лучше отпереть лишний раз, чем оставить запертым из-за чужого сбоя.
/// </summary>
public static class SessionLockHold
{
    /// <summary>Причины lock автозащиты: такую блокировку снимает продление, блокировку людей — нет.</summary>
    public const string TimeUpReason = "auto-time-up";

    public const string CreditLimitReason = "credit-limit";

    // Провалившийся lock ничего не запер. Последние команды смотрим окном, а не всю историю ПК:
    // упавших locks подряд больше окна не бывает, а журнал растёт вечно.
    private const int RecentCommandsWindow = 10;

    private static readonly string[] LiveLockStatuses =
    [
        DeviceCommandStatusNames.Pending,
        DeviceCommandStatusNames.Accepted,
        DeviceCommandStatusNames.Completed
    ];

    public static async Task<bool> IsHeldAsync(
        PlatformDbContext dbContext,
        Guid deviceId,
        Guid sessionId,
        CancellationToken cancellationToken) =>
        (await LiveLocksAsync(dbContext, deviceId, sessionId, cancellationToken)).Count > 0;

    /// <summary>Держат ли ПК люди (блокировка, пауза), а не только автозащита.</summary>
    public static async Task<bool> IsHeldByStaffAsync(
        PlatformDbContext dbContext,
        Guid deviceId,
        Guid sessionId,
        CancellationToken cancellationToken) =>
        (await LiveLocksAsync(dbContext, deviceId, sessionId, cancellationToken))
            .Any(payloadJson => TryReadString(payloadJson, "reason") is not (TimeUpReason or CreditLimitReason));

    // Тела живых lock этой сессии, пришедших после последнего unlock, от новых к старым.
    private static async Task<IReadOnlyList<string>> LiveLocksAsync(
        PlatformDbContext dbContext,
        Guid deviceId,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var recent = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                command.DeviceId == deviceId &&
                (command.Type == DeviceCommandTypeNames.Lock || command.Type == DeviceCommandTypeNames.Unlock))
            .OrderByDescending(command => command.CreatedAtUtc)
            .Take(RecentCommandsWindow)
            .Select(command => new { command.Type, command.Status, command.PayloadJson })
            .ToListAsync(cancellationToken);

        return recent
            .TakeWhile(command => command.Type != DeviceCommandTypeNames.Unlock)
            .Where(command => LiveLockStatuses.Contains(command.Status))
            // У команды оператора sessionId нет — ПК один, сессия на нём одна. Если он есть, то lock
            // чужой сессии (её завершили или перенесли) эту не держит.
            .TakeWhile(command => TryReadSessionId(command.PayloadJson) is not { } locked || locked == sessionId)
            .Select(command => command.PayloadJson)
            .ToList();
    }

    private static Guid? TryReadSessionId(string payloadJson) =>
        Guid.TryParse(TryReadString(payloadJson, "sessionId"), out var sessionId) ? sessionId : null;

    private static string? TryReadString(string payloadJson, string name)
    {
        try
        {
            using var document = JsonDocument.Parse(payloadJson);
            return document.RootElement.TryGetProperty(name, out var element) && element.ValueKind == JsonValueKind.String
                ? element.GetString()
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
