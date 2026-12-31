using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Security;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Devices;

/// <summary>
/// Входы игрока в лаунчеры, которые ПК снимает после сессии и возвращает в начале следующей
/// (docs/design/2026-12-20-player-shell-journey.md, §3). Здесь вся граница: кому отдать тело и от
/// кого его принять. Тело сервер не разбирает, в журнал и аудит не пишет.
/// </summary>
public static class LauncherSignIns
{
    /// <summary>Почему ПК отказали в снятии входа. Ok — можно сохранять.</summary>
    public enum CaptureDecision
    {
        Ok,

        /// <summary>Сессии нет, или она другого ПК, филиала или клуба.</summary>
        SessionNotOnDevice,

        /// <summary>
        /// Сессия этого ПК, но сохранять нельзя: гость без аккаунта, игрок не согласился, клуб не
        /// помнит этот лаунчер, сессия ещё не началась или кончилась давно.
        /// </summary>
        NotAllowed
    }

    /// <summary>
    /// Что вернуть на ПК в начале сессии. Любое «нельзя» — пустой список, а не ошибка. Шифр
    /// берётся, только когда есть что расшифровать: этот вопрос задаёт каждый ПК в начале каждой
    /// сессии, и клуб без сохранённых входов не должен зависеть от ключа шифрования.
    /// </summary>
    public static async Task<DeviceLauncherSignInsDto> ForDeviceAsync(
        PlatformDbContext dbContext,
        Func<AesGcmSecretProtector> protector,
        Guid deviceId,
        Guid organizationId,
        Guid branchId,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var empty = new DeviceLauncherSignInsDto(sessionId, []);
        var session = await FindSessionAsync(dbContext, deviceId, organizationId, branchId, sessionId, cancellationToken);
        // Только идущая сессия: закончившаяся — уже следующий гость за этим ПК.
        if (session is null || session.EndedAtUtc is not null || !SessionStateNames.Live.Contains(session.State))
        {
            return empty;
        }

        var personId = await ConsentingOwnerAsync(dbContext, session, cancellationToken);
        if (personId is null)
        {
            return empty;
        }

        var allowed = await AllowedLaunchersAsync(dbContext, branchId, cancellationToken);
        if (allowed.Count == 0)
        {
            return empty;
        }

        var ownerId = personId.Value;
        var rows = await dbContext.PlayerLauncherSignIns.AsNoTracking()
            .Where(row => row.PlatformPersonId == ownerId && allowed.Contains(row.Launcher))
            .OrderBy(row => row.Launcher)
            .ToListAsync(cancellationToken);
        if (rows.Count == 0)
        {
            return empty;
        }

        var cipher = protector();
        var items = new List<DeviceLauncherSignInDto>(rows.Count);
        foreach (var row in rows)
        {
            // Конверт не читается (сменили ключ шифрования) — вход просто не возвращается: игрок
            // войдёт заново, и новый вход перезапишет строку.
            if (TryUnprotect(cipher, row.Ciphertext) is { } payload)
            {
                items.Add(new DeviceLauncherSignInDto(row.Launcher, payload, row.CapturedAtUtc));
            }
        }

        return new DeviceLauncherSignInsDto(sessionId, items);
    }

    /// <summary>Можно ли принять входы, снятые ПК после этой сессии, и чьи они.</summary>
    public static async Task<(CaptureDecision Decision, Guid PlatformPersonId)> DecideCaptureAsync(
        PlatformDbContext dbContext,
        Guid deviceId,
        CaptureDeviceLauncherSignInsRequest request,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var session = await FindSessionAsync(
            dbContext, deviceId, request.OrganizationId, request.BranchId, request.SessionId, cancellationToken);
        if (session is null)
        {
            return (CaptureDecision.SessionNotOnDevice, Guid.Empty);
        }

        // Снимают после конца сессии, но агент может прислать и раньше (игрок вышел из Steam сам).
        // Позже окна — нет: за ПК мог сесть следующий, и его вход записался бы на чужой аккаунт.
        var live = session.EndedAtUtc is null && SessionStateNames.Occupying.Contains(session.State);
        var justEnded = session.EndedAtUtc is { } endedAt
            && now - endedAt <= TimeSpan.FromMinutes(LauncherSignInLimits.CaptureWindowMinutes);
        if (!live && !justEnded)
        {
            return (CaptureDecision.NotAllowed, Guid.Empty);
        }

        var personId = await ConsentingOwnerAsync(dbContext, session, cancellationToken);
        if (personId is null)
        {
            return (CaptureDecision.NotAllowed, Guid.Empty);
        }

        var allowed = await AllowedLaunchersAsync(dbContext, request.BranchId, cancellationToken);
        return request.Items.All(item => allowed.Contains(item.Launcher))
            ? (CaptureDecision.Ok, personId.Value)
            : (CaptureDecision.NotAllowed, Guid.Empty);
    }

    /// <summary>Записать снятые входы: null — игрок вышел из лаунчера сам, сохранённое стирается. Сохраняет вызывающий.</summary>
    public static async Task StoreAsync(
        PlatformDbContext dbContext,
        AesGcmSecretProtector protector,
        Guid platformPersonId,
        Guid deviceId,
        CaptureDeviceLauncherSignInsRequest request,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        foreach (var item in request.Items)
        {
            var row = await dbContext.PlayerLauncherSignIns.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId && candidate.Launcher == item.Launcher,
                cancellationToken);
            if (item.PayloadBase64 is null)
            {
                if (row is not null)
                {
                    dbContext.PlayerLauncherSignIns.Remove(row);
                }

                continue;
            }

            if (row is null)
            {
                row = new PlayerLauncherSignInEntity { PlatformPersonId = platformPersonId, Launcher = item.Launcher };
                dbContext.PlayerLauncherSignIns.Add(row);
            }

            row.Ciphertext = protector.Protect(item.PayloadBase64);
            row.SizeBytes = DecodedLength(item.PayloadBase64) ?? 0;
            row.CapturedAtUtc = now;
            row.CapturedDeviceId = deviceId;
            row.CapturedOrganizationId = request.OrganizationId;
            row.CapturedBranchId = request.BranchId;
        }
    }

    /// <summary>
    /// Размер тела после base64, байт; null — это не base64. Длина строки проверяется до
    /// раскодирования: огромную строку незачем раскладывать в память, чтобы узнать, что она велика.
    /// </summary>
    public static int? DecodedLength(string payloadBase64)
    {
        if (payloadBase64.Length > MaxEncodedLength)
        {
            return int.MaxValue;
        }

        var buffer = new byte[payloadBase64.Length];
        return Convert.TryFromBase64String(payloadBase64, buffer, out var written) ? written : null;
    }

    private const int MaxEncodedLength = (LauncherSignInLimits.MaxPayloadBytes + 2) / 3 * 4;

    /// <summary>Лаунчеры, входы в которые клуб разрешил помнить (профиль ПК филиала). Пусто — ни один.</summary>
    private static async Task<List<string>> AllowedLaunchersAsync(
        PlatformDbContext dbContext, Guid branchId, CancellationToken cancellationToken)
    {
        var profile = await ProtectionProfiles.ResolveAsync(dbContext, branchId, cancellationToken);
        return profile.KeepLauncherSignIns?.ToList() ?? [];
    }

    private static Task<SessionEntity?> FindSessionAsync(
        PlatformDbContext dbContext,
        Guid deviceId,
        Guid organizationId,
        Guid branchId,
        Guid sessionId,
        CancellationToken cancellationToken) =>
        dbContext.Sessions.AsNoTracking().SingleOrDefaultAsync(
            session => session.SessionId == sessionId
                && session.DeviceId == deviceId
                && session.OrganizationId == organizationId
                && session.BranchId == branchId,
            cancellationToken);

    /// <summary>
    /// Владелец сессии — игрок с аккаунтом AFK4, согласившийся хранить входы. Гость без аккаунта и
    /// игрок без согласия — null: их вход ПК стирает, как раньше.
    /// </summary>
    private static async Task<Guid?> ConsentingOwnerAsync(
        PlatformDbContext dbContext, SessionEntity session, CancellationToken cancellationToken)
    {
        if (session.PlayerAccountId is not { } playerAccountId)
        {
            return null;
        }

        var personId = await dbContext.PlayerAccounts.AsNoTracking()
            .Where(account => account.PlayerAccountId == playerAccountId && account.OrganizationId == session.OrganizationId)
            .Select(account => account.PlatformPersonId)
            .SingleOrDefaultAsync(cancellationToken);
        if (personId is null)
        {
            return null;
        }

        var consented = await dbContext.PlayerShellPreferences.AsNoTracking()
            .AnyAsync(preferences => preferences.PlatformPersonId == personId.Value && preferences.RememberLauncherSignIns, cancellationToken);
        return consented ? personId : null;
    }

    private static string? TryUnprotect(AesGcmSecretProtector protector, string ciphertext)
    {
        try
        {
            return protector.Unprotect(ciphertext);
        }
        catch (Exception exception) when (exception is FormatException or System.Security.Cryptography.CryptographicException)
        {
            return null;
        }
    }
}
