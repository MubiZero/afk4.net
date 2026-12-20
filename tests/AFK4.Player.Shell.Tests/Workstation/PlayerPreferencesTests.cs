using AFK4.Player.Shell.Workstation;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Player.Shell.Tests.Workstation;

/// <summary>
/// «Мои настройки» на ПК клуба: хост помнит, как было у клуба, и возвращает сам — следующий гость
/// не получает чужую мышь, даже если страница зависла.
/// </summary>
public sealed class PlayerPreferencesTests
{
    private static readonly ShellApplyPreferencesDto Everything = new(
        MouseSpeed: 15, MouseAcceleration: false, MouseSwapButtons: true, DoubleClickMs: 300,
        Volume: 30, MicMuted: true, KeyboardLayout: ShellKeyboardLayoutNames.English);

    [Fact]
    public void ThePlayersSettings_AreApplied_AndTheClubsComeBack()
    {
        var system = new FakeSystem();
        var mouse = new FakeMouse();
        var preferences = new PlayerPreferences(system, mouse, Quiet);

        var applied = preferences.Apply(Everything, allowedGroups: null);

        Assert.True(applied.SystemChanged);
        Assert.Equal(ShellKeyboardLayoutNames.English, applied.Layout);
        Assert.Equal(new MouseSettingsState(15, MouseAcceleration.Off, true, 300), mouse.State);
        Assert.Equal(new ShellSystemStateDto(30, true, ShellKeyboardLayoutNames.English), system.State);

        Assert.True(preferences.Restore());

        Assert.Equal(FakeMouse.Club, mouse.State);
        Assert.Equal(FakeSystem.Club, system.State);
        Assert.Equal(PreferenceBaseline.Empty, preferences.Baseline);
    }

    // Второе применение за вход не переписывает память о клубе значением игрока.
    [Fact]
    public void ApplyingTwice_StillRemembersTheClub()
    {
        var mouse = new FakeMouse();
        var preferences = new PlayerPreferences(null, mouse, Quiet);

        preferences.Apply(Everything with { MouseSpeed = 15 }, null);
        preferences.Apply(Everything with { MouseSpeed = 4 }, null);
        preferences.Restore();

        Assert.Equal(FakeMouse.Club.Speed, mouse.State.Speed);
    }

    [Fact]
    public void OnlyTheGroupsTheClubAllows_AreTouched()
    {
        var system = new FakeSystem();
        var mouse = new FakeMouse();
        var preferences = new PlayerPreferences(system, mouse, Quiet);

        preferences.Apply(Everything, [PlayerSettingNames.Mouse]);

        Assert.Equal(15, mouse.State.Speed);
        Assert.Equal(FakeSystem.Club, system.State);
        Assert.Null(preferences.Baseline.Volume);
        Assert.Null(preferences.Baseline.KeyboardLayout);
    }

    // Чего Windows не дала прочитать, того не меняем: вернуть было бы нечего.
    [Fact]
    public void AValueWindowsWouldNotRead_IsLeftAlone()
    {
        var mouse = new FakeMouse { State = FakeMouse.Club with { Speed = null } };
        var system = new FakeSystem { State = FakeSystem.Club with { MicMuted = null } };
        var preferences = new PlayerPreferences(system, mouse, Quiet);

        preferences.Apply(Everything, null);

        Assert.Null(mouse.State.Speed);
        Assert.Null(system.State.MicMuted);
        Assert.Null(preferences.Baseline.MouseSpeed);
    }

    // Нет микрофона — Windows отказала в одном значении; мышь всё равно игрока.
    [Fact]
    public void ARefusedValue_DoesNotStopTheOthers()
    {
        var system = new FakeSystem { RefuseMic = true };
        var mouse = new FakeMouse();
        var logged = new List<string>();
        var preferences = new PlayerPreferences(system, mouse, (message, _) => logged.Add(message));

        preferences.Apply(Everything, null);

        Assert.Equal(15, mouse.State.Speed);
        Assert.Equal(30, system.State.Volume);
        Assert.Single(logged);
    }

    // Страница не прислала выход, а сессия кончилась: настройки клуба возвращаются по состоянию агента.
    [Fact]
    public void WhenTheSessionEnds_TheClubsSettingsComeBack()
    {
        var mouse = new FakeMouse();
        var preferences = new PlayerPreferences(null, mouse, Quiet);
        var session = Guid.NewGuid();

        Assert.False(preferences.ObserveSession(null));
        Assert.False(preferences.ObserveSession(session));
        preferences.Apply(Everything, null);
        Assert.False(preferences.ObserveSession(session));
        Assert.Equal(15, mouse.State.Speed);

        preferences.ObserveSession(null);

        Assert.Equal(FakeMouse.Club, mouse.State);
    }

    [Fact]
    public void NothingApplied_NothingToRestore()
    {
        var mouse = new FakeMouse();

        Assert.False(new PlayerPreferences(new FakeSystem(), mouse, Quiet).Restore());
        Assert.Empty(mouse.Calls);
    }

    [Fact]
    public void OutOfRangeValues_AreClamped()
    {
        var mouse = new FakeMouse();

        new PlayerPreferences(null, mouse, Quiet).Apply(Everything with { MouseSpeed = 99, DoubleClickMs = 50 }, null);

        Assert.Equal(20, mouse.State.Speed);
        Assert.Equal(200, mouse.State.DoubleClickMs);
    }

    private static void Quiet(string message, Exception exception)
    {
    }

    internal sealed class FakeMouse : IMouseSettings
    {
        public static readonly MouseSettingsState Club = new(10, MouseAcceleration.On, false, 500);

        public MouseSettingsState State { get; set; } = Club;

        public List<string> Calls { get; } = [];

        public MouseSettingsState Read() => State;

        public void SetSpeed(int speed)
        {
            Calls.Add("speed");
            State = State with { Speed = speed };
        }

        public void SetAcceleration(MouseAcceleration acceleration)
        {
            Calls.Add("acceleration");
            State = State with { Acceleration = acceleration };
        }

        public void SetSwapButtons(bool swapped)
        {
            Calls.Add("swap");
            State = State with { SwapButtons = swapped };
        }

        public void SetDoubleClickMs(int milliseconds)
        {
            Calls.Add("doubleClick");
            State = State with { DoubleClickMs = milliseconds };
        }
    }

    internal sealed class FakeSystem : ISystemControls
    {
        public static readonly ShellSystemStateDto Club = new(60, false, ShellKeyboardLayoutNames.Russian);

        public ShellSystemStateDto State { get; set; } = Club;

        public bool RefuseMic { get; init; }

        public ShellSystemStateDto Read() => State;

        public void SetVolume(int percent) => State = State with { Volume = percent };

        public void SetMicMuted(bool muted) =>
            State = RefuseMic ? throw new InvalidOperationException("no microphone") : State with { MicMuted = muted };

        public void SetLayout(string label) => State = State with { Layout = label };
    }
}
