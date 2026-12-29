using System.Globalization;
using System.Text.Json;
using AFK4.Shared.Contracts.Branches;

namespace AFK4.Platform.Api.Branches;

/// <summary>Сериализация/валидация расписания клуба (7 дней). Хранится одной JSON-колонкой
/// branches.WorkingHoursJson; читается всегда нормализованно к дням 1..7.</summary>
public static class BranchWorkingHours
{
    private const string DefaultOpen = "10:00";
    private const string DefaultClose = "22:00";

    public static IReadOnlyList<BranchWorkingHoursDayDto> Default() =>
        Enumerable.Range(1, 7)
            .Select(day => new BranchWorkingHoursDayDto(day, false, DefaultOpen, DefaultClose))
            .ToList();

    public static string Serialize(IReadOnlyList<BranchWorkingHoursDayDto> days) =>
        JsonSerializer.Serialize(days);

    public static IReadOnlyList<BranchWorkingHoursDayDto> Deserialize(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return Default();
        }

        List<BranchWorkingHoursDayDto>? parsed;
        try
        {
            parsed = JsonSerializer.Deserialize<List<BranchWorkingHoursDayDto>>(json);
        }
        catch (JsonException)
        {
            return Default();
        }

        if (parsed is null || parsed.Count == 0)
        {
            return Default();
        }

        // Нормализуем к 7 дням 1..7: берём известные дни, недостающие добираем дефолтом.
        var byDay = parsed
            .Where(d => d.DayOfWeek is >= 1 and <= 7)
            .GroupBy(d => d.DayOfWeek)
            .ToDictionary(g => g.Key, g => g.First());

        return Enumerable.Range(1, 7)
            .Select(day => byDay.TryGetValue(day, out var found)
                ? found
                : new BranchWorkingHoursDayDto(day, false, DefaultOpen, DefaultClose))
            .ToList();
    }

    /// <summary>Часы, которые клуб сам заполнил. Пусто, пока не заполнял: дефолт 10:00–22:00 нельзя
    /// ни объявлять гостю, ни подставлять в форму Панели, где он сохранился бы как выбор клуба.</summary>
    public static IReadOnlyList<BranchWorkingHoursDayDto> Filled(string? json)
    {
        try
        {
            return string.IsNullOrWhiteSpace(json)
                || JsonSerializer.Deserialize<List<BranchWorkingHoursDayDto>>(json) is not { Count: > 0 }
                ? []
                : Deserialize(json);
        }
        catch (JsonException)
        {
            return [];
        }
    }

    /// <summary>
    /// Лежит ли отрезок по местным часам клуба целиком в часах работы. Ночная смена («22:00–06:00»)
    /// кончается наутро, «00:00–23:59» — это до полуночи, и соседние окна склеиваются: круглосуточный клуб
    /// принимает бронь и через полночь. Незаполненные часы ничего не запрещают.
    /// </summary>
    public static bool Covers(IReadOnlyList<BranchWorkingHoursDayDto> days, DateTime localStart, DateTime localEnd)
    {
        if (days.Count == 0)
        {
            return true;
        }

        var windows = new List<(DateTime From, DateTime To)>();
        for (var date = localStart.Date.AddDays(-1); date <= localEnd.Date; date = date.AddDays(1))
        {
            var dayOfWeek = date.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)date.DayOfWeek;
            var day = days.FirstOrDefault(candidate => candidate.DayOfWeek == dayOfWeek);
            if (day is null || day.IsClosed
                || !TryParseTime(day.OpenTime, out var open) || !TryParseTime(day.CloseTime, out var close))
            {
                continue;
            }

            var from = date + open.ToTimeSpan();
            var to = close == new TimeOnly(23, 59) ? date.AddDays(1) : date + close.ToTimeSpan();
            if (to <= from)
            {
                to = to.AddDays(1);
            }

            if (windows.Count > 0 && from <= windows[^1].To)
            {
                windows[^1] = (windows[^1].From, to > windows[^1].To ? to : windows[^1].To);
            }
            else
            {
                windows.Add((from, to));
            }
        }

        return windows.Any(window => localStart >= window.From && localEnd <= window.To);
    }

    public static string? Validate(IReadOnlyList<BranchWorkingHoursDayDto> days)
    {
        if (days.Count == 0)
        {
            return null;
        }

        if (days.Count != 7)
        {
            return "Working hours must contain exactly 7 days.";
        }

        if (days.Select(d => d.DayOfWeek).OrderBy(x => x).SequenceEqual(Enumerable.Range(1, 7)) == false)
        {
            return "Working hours must cover days 1..7 exactly once.";
        }

        foreach (var day in days)
        {
            if (day.IsClosed)
            {
                continue;
            }

            if (!TryParseTime(day.OpenTime, out var open) || !TryParseTime(day.CloseTime, out var close))
            {
                return "Open/close time must be in HH:mm format for non-closed days.";
            }

            // Закрытие раньше открытия — это ночная смена: «22:00–06:00» работает до утра
            // следующего дня. Компьютерный клуб живёт именно так, и запрет на такую пару
            // заставлял бы владельца врать расписанием. Совпадение времён смысла не имеет:
            // это либо круглые сутки, либо ноль часов, и какие именно — из пары не следует.
            if (open == close)
            {
                return "Open and close time must differ; use «closed» for a day off.";
            }
        }

        return null;
    }

    private static bool TryParseTime(string? value, out TimeOnly time)
    {
        if (!string.IsNullOrWhiteSpace(value)
            && TimeOnly.TryParseExact(value, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out time))
        {
            return true;
        }

        time = default;
        return false;
    }
}
