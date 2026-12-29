using System.Runtime.InteropServices;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Player.Shell.Workstation;

/// <summary>Как было у клуба до «Моих настроек» игрока: только то, что хост успел поменять.</summary>
public sealed record PreferenceBaseline(
    int? MouseSpeed = null,
    MouseAcceleration? MouseAcceleration = null,
    bool? MouseSwapButtons = null,
    int? DoubleClickMs = null,
    int? Volume = null,
    bool? MicMuted = null,
    string? KeyboardLayout = null)
{
    public static PreferenceBaseline Empty { get; } = new();

    /// <summary>Возврат трогает звук или раскладку: странице надо сказать system.changed.</summary>
    public bool TouchesSystem => Volume is not null || MicMuted is not null || KeyboardLayout is not null;
}

/// <param name="SystemChanged">Поменялись звук или раскладка: странице надо сказать system.changed.</param>
/// <param name="Layout">Раскладка, о которой просили: Windows меняет её сообщением, и чтение сразу вернёт старую.</param>
public sealed record PreferencesApplied(bool SystemChanged, string? Layout);

/// <summary>
/// «Мои настройки» игрока на ПК клуба (docs/design/2026-12-20-player-shell-journey.md, §2). Перед
/// первым изменением каждого значения хост запоминает, как было у клуба, и возвращает это сам: игрок
/// вышел, сессия кончилась или хост закрывается. Страница об этом не просит — зависшая страница
/// оставила бы следующему гостю чужую мышь. Меняется только то, что можно вернуть: значение, которое
/// Windows не дала прочитать, не трогается вовсе.
/// </summary>
public sealed class PlayerPreferences(ISystemControls? system, IMouseSettings? mouse, Action<string, Exception>? log = null)
{
    private readonly object gate = new();
    private PreferenceBaseline baseline = PreferenceBaseline.Empty;
    private Guid? sessionSeen;

    /// <summary>Что сейчас помнится от клуба. Пусто — возвращать нечего.</summary>
    public PreferenceBaseline Baseline { get { lock (gate) { return baseline; } } }

    /// <param name="allowedGroups">Что разрешил клуб (PlayerSettingNames); null — всё.</param>
    public PreferencesApplied Apply(ShellApplyPreferencesDto preferences, IReadOnlyList<string>? allowedGroups)
    {
        var allowed = allowedGroups ?? PlayerSettingNames.All;
        lock (gate)
        {
            if (mouse is not null && allowed.Contains(PlayerSettingNames.Mouse))
            {
                ApplyMouse(mouse, preferences);
            }

            var systemChanged = false;
            if (system is not null && allowed.Contains(PlayerSettingNames.Sound))
            {
                systemChanged |= ApplySound(system, preferences);
            }

            var layout = system is not null && allowed.Contains(PlayerSettingNames.Keyboard)
                ? ApplyLayout(system, preferences.KeyboardLayout)
                : null;
            return new PreferencesApplied(systemChanged || layout is not null, layout);
        }
    }

    /// <summary>Вернуть всё, что помнится от клуба. true — вернулись звук или раскладка.</summary>
    public bool Restore()
    {
        PreferenceBaseline restoring;
        lock (gate)
        {
            restoring = baseline;
            baseline = PreferenceBaseline.Empty;
            if (restoring == PreferenceBaseline.Empty)
            {
                return false;
            }

            if (mouse is not null)
            {
                if (restoring.MouseSpeed is { } speed)
                {
                    Try("mouse speed", () => mouse.SetSpeed(speed));
                }

                if (restoring.MouseAcceleration is { } curve)
                {
                    Try("mouse acceleration", () => mouse.SetAcceleration(curve));
                }

                if (restoring.MouseSwapButtons is { } swapped)
                {
                    Try("mouse buttons", () => mouse.SetSwapButtons(swapped));
                }

                if (restoring.DoubleClickMs is { } doubleClick)
                {
                    Try("double click", () => mouse.SetDoubleClickMs(doubleClick));
                }
            }

            if (system is not null)
            {
                if (restoring.Volume is { } volume)
                {
                    Try("volume", () => system.SetVolume(volume));
                }

                if (restoring.MicMuted is { } muted)
                {
                    Try("microphone", () => system.SetMicMuted(muted));
                }

                if (restoring.KeyboardLayout is { } layout)
                {
                    Try("keyboard layout", () => system.SetLayout(layout));
                }
            }
        }

        return restoring.TouchesSystem;
    }

    /// <summary>
    /// Новое состояние от агента. Сессия кончилась или на ПК уже другая — настройки клуба
    /// возвращаются, даже если выхода игрока страница так и не прислала. true — вернулись звук или
    /// раскладка.
    /// </summary>
    public bool ObserveSession(Guid? sessionId)
    {
        bool ended;
        lock (gate)
        {
            ended = sessionSeen is { } seen && seen != sessionId;
            sessionSeen = sessionId;
        }

        return ended && Restore();
    }

    private void ApplyMouse(IMouseSettings controls, ShellApplyPreferencesDto preferences)
    {
        var club = controls.Read();
        if (preferences.MouseSpeed is { } speed && club.Speed is { } clubSpeed)
        {
            var wanted = Math.Clamp(speed, PlayerShellPreferencesLimits.MinMouseSpeed, PlayerShellPreferencesLimits.MaxMouseSpeed);
            if (wanted != clubSpeed)
            {
                Try("mouse speed", () =>
                {
                    baseline = baseline with { MouseSpeed = baseline.MouseSpeed ?? clubSpeed };
                    controls.SetSpeed(wanted);
                });
            }
        }

        if (preferences.MouseAcceleration is { } accelerate && club.Acceleration is { } clubCurve && clubCurve.Enabled != accelerate)
        {
            Try("mouse acceleration", () =>
            {
                baseline = baseline with { MouseAcceleration = baseline.MouseAcceleration ?? clubCurve };
                controls.SetAcceleration(accelerate ? MouseAcceleration.On : MouseAcceleration.Off);
            });
        }

        if (preferences.MouseSwapButtons is { } swap && club.SwapButtons is { } clubSwap && clubSwap != swap)
        {
            Try("mouse buttons", () =>
            {
                baseline = baseline with { MouseSwapButtons = baseline.MouseSwapButtons ?? clubSwap };
                controls.SetSwapButtons(swap);
            });
        }

        if (preferences.DoubleClickMs is { } doubleClick && club.DoubleClickMs is { } clubDoubleClick)
        {
            var wanted = Math.Clamp(doubleClick, PlayerShellPreferencesLimits.MinDoubleClickMs, PlayerShellPreferencesLimits.MaxDoubleClickMs);
            if (wanted != clubDoubleClick)
            {
                Try("double click", () =>
                {
                    baseline = baseline with { DoubleClickMs = baseline.DoubleClickMs ?? clubDoubleClick };
                    controls.SetDoubleClickMs(wanted);
                });
            }
        }
    }

    private bool ApplySound(ISystemControls controls, ShellApplyPreferencesDto preferences)
    {
        var club = controls.Read();
        var changed = false;
        if (preferences.Volume is { } volume && club.Volume is { } clubVolume)
        {
            var wanted = Math.Clamp(volume, 0, PlayerShellPreferencesLimits.MaxVolume);
            changed |= wanted != clubVolume && Try("volume", () =>
            {
                baseline = baseline with { Volume = baseline.Volume ?? clubVolume };
                controls.SetVolume(wanted);
            });
        }

        if (preferences.MicMuted is { } muted && club.MicMuted is { } clubMuted && clubMuted != muted)
        {
            changed |= Try("microphone", () =>
            {
                baseline = baseline with { MicMuted = baseline.MicMuted ?? clubMuted };
                controls.SetMicMuted(muted);
            });
        }

        return changed;
    }

    /// <returns>Раскладка, которую поставили; null — не меняли.</returns>
    private string? ApplyLayout(ISystemControls controls, string? wanted)
    {
        if (wanted is null || KeyboardLayouts.KlidFor(wanted) is null || controls.Read().Layout is not { } clubLayout || clubLayout == wanted)
        {
            return null;
        }

        string target = wanted;
        return Try("keyboard layout", () =>
        {
            baseline = baseline with { KeyboardLayout = baseline.KeyboardLayout ?? clubLayout };
            controls.SetLayout(target);
        })
            ? target
            : null;
    }

    // Отказ Windows по одному значению не мешает остальным: нет микрофона — мышь всё равно игрока.
    private bool Try(string what, Action change)
    {
        try
        {
            change();
            return true;
        }
        catch (Exception exception) when (exception is COMException or InvalidOperationException or InvalidCastException or ArgumentException)
        {
            var message = $"Player preferences: {what} could not be changed.";
            if (log is not null)
            {
                log(message, exception);
            }
            else
            {
                PlayerShellStartupLog.Write(message, exception);
            }

            return false;
        }
    }
}
