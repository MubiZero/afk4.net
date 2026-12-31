using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Localization;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Shell;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Players;

/// <summary>
/// «Мои настройки» игрока (docs/design/2026-12-20-player-shell-journey.md, §2): проверка, чтение и
/// запись. Одно место на оболочку ПК и приложение игрока.
/// </summary>
public static class PlayerShellPreferences
{
    /// <summary>Раскладки, которые хост умеет включить (ShellKeyboardLayoutNames).</summary>
    private static readonly string[] KeyboardLayouts =
    [
        ShellKeyboardLayoutNames.Russian,
        ShellKeyboardLayoutNames.English,
        ShellKeyboardLayoutNames.Tajik
    ];

    /// <summary>Человек ничего не менял: всё «как у клуба», согласия на входы в лаунчеры нет.</summary>
    public static PlayerShellPreferencesDto Empty { get; } =
        new(null, null, null, null, null, null, null, null, [], [], false, null);

    public static PlayerShellPreferencesDto ToDto(PlayerShellPreferencesEntity? entity) =>
        entity is null
            ? Empty
            : new PlayerShellPreferencesDto(
                entity.MouseSpeed,
                entity.MouseAcceleration,
                entity.MouseSwapButtons,
                entity.DoubleClickMs,
                entity.Volume,
                entity.MicMuted,
                entity.KeyboardLayout,
                entity.Locale,
                ReadList(entity.FavoriteGamesJson),
                ReadList(entity.RecentGamesJson),
                entity.RememberLauncherSignIns,
                entity.UpdatedAtUtc);

    /// <summary>
    /// Что не так с запросом, по-английски для журнала; null — всё в порядке. Значение вне
    /// предела не подрезается молча: человек думал бы, что выбрал одно, а хост применил бы другое.
    /// </summary>
    public static string? Validate(UpdatePlayerShellPreferencesRequest request)
    {
        if (request.MouseSpeed is < PlayerShellPreferencesLimits.MinMouseSpeed or > PlayerShellPreferencesLimits.MaxMouseSpeed)
        {
            return $"MouseSpeed is between {PlayerShellPreferencesLimits.MinMouseSpeed} and {PlayerShellPreferencesLimits.MaxMouseSpeed}, or empty.";
        }

        if (request.DoubleClickMs is < PlayerShellPreferencesLimits.MinDoubleClickMs or > PlayerShellPreferencesLimits.MaxDoubleClickMs)
        {
            return $"DoubleClickMs is between {PlayerShellPreferencesLimits.MinDoubleClickMs} and {PlayerShellPreferencesLimits.MaxDoubleClickMs}, or empty.";
        }

        if (request.Volume is < 0 or > PlayerShellPreferencesLimits.MaxVolume)
        {
            return $"Volume is between 0 and {PlayerShellPreferencesLimits.MaxVolume}, or empty.";
        }

        if (Blank(request.KeyboardLayout) is { } layout && !KeyboardLayouts.Contains(layout, StringComparer.Ordinal))
        {
            return $"KeyboardLayout takes only: {string.Join(", ", KeyboardLayouts)}.";
        }

        if (Blank(request.Locale) is { } locale && !SupportedLocales.IsSupported(locale))
        {
            return $"Locale takes only: {string.Join(", ", SupportedLocales.All)}.";
        }

        return ValidateKeys(request.FavoriteGames, PlayerShellPreferencesLimits.MaxFavoriteGames, "FavoriteGames")
            ?? ValidateKeys(request.RecentGames, PlayerShellPreferencesLimits.MaxRecentGames, "RecentGames");
    }

    /// <summary>
    /// Записать настройки целиком (что не прислано — «как у клуба»). Выключенное согласие стирает
    /// сохранённые входы в лаунчеры тем же сохранением: иначе между двумя записями был бы миг, когда
    /// согласия нет, а вход ещё лежит. Сохраняет вызывающий.
    /// </summary>
    public static async Task<PlayerShellPreferencesEntity> ApplyAsync(
        PlatformDbContext dbContext,
        Guid platformPersonId,
        UpdatePlayerShellPreferencesRequest request,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var entity = await dbContext.PlayerShellPreferences
            .SingleOrDefaultAsync(row => row.PlatformPersonId == platformPersonId, cancellationToken);
        if (entity is null)
        {
            entity = new PlayerShellPreferencesEntity { PlatformPersonId = platformPersonId };
            dbContext.PlayerShellPreferences.Add(entity);
        }

        entity.MouseSpeed = request.MouseSpeed;
        entity.MouseAcceleration = request.MouseAcceleration;
        entity.MouseSwapButtons = request.MouseSwapButtons;
        entity.DoubleClickMs = request.DoubleClickMs;
        entity.Volume = request.Volume;
        entity.MicMuted = request.MicMuted;
        entity.KeyboardLayout = Blank(request.KeyboardLayout);
        entity.Locale = Blank(request.Locale);
        entity.FavoriteGamesJson = JsonSerializer.Serialize(TidyKeys(request.FavoriteGames), JsonSerializerOptions.Web);
        entity.RecentGamesJson = JsonSerializer.Serialize(TidyKeys(request.RecentGames), JsonSerializerOptions.Web);
        entity.RememberLauncherSignIns = request.RememberLauncherSignIns;
        entity.UpdatedAtUtc = now;

        if (!request.RememberLauncherSignIns)
        {
            dbContext.PlayerLauncherSignIns.RemoveRange(
                dbContext.PlayerLauncherSignIns.Where(signIn => signIn.PlatformPersonId == platformPersonId));
        }

        return entity;
    }

    private static string? ValidateKeys(IReadOnlyList<string>? keys, int maxCount, string field)
    {
        if (keys is null)
        {
            return null;
        }

        if (keys.Any(key => string.IsNullOrWhiteSpace(key) || key.Trim().Length > PlayerShellPreferencesLimits.MaxGameKeyLength))
        {
            return $"Every {field} key must be non-empty and at most {PlayerShellPreferencesLimits.MaxGameKeyLength} characters.";
        }

        return TidyKeys(keys).Count > maxCount ? $"{field} holds at most {maxCount} games." : null;
    }

    /// <summary>Пробелы по краям и повторы не должны занимать место в списке: порядок — как прислан.</summary>
    private static List<string> TidyKeys(IReadOnlyList<string>? keys) =>
        keys is null ? [] : keys.Select(key => key.Trim()).Distinct(StringComparer.Ordinal).ToList();

    private static List<string> ReadList(string json) =>
        JsonSerializer.Deserialize<List<string>>(json, JsonSerializerOptions.Web) ?? [];

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
