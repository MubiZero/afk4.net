using System.Runtime.InteropServices;

namespace AFK4.Player.Shell.Workstation;

/// <summary>
/// Мышь игрока через user32 — то же, что ползунки панели управления, в его сессии Windows. В профиль
/// ничего не записывается (без SPIF_UPDATEINIFILE): если хост упадёт, не вернув настройки клуба,
/// чужая мышь живёт только до выхода из Windows, а не навсегда.
/// </summary>
public sealed unsafe partial class WindowsMouseSettings : IMouseSettings
{
    private const uint SpiGetMouse = 0x0003;
    private const uint SpiSetMouse = 0x0004;
    private const uint SpiGetMouseSpeed = 0x0070;
    private const uint SpiSetMouseSpeed = 0x0071;
    private const uint DoNotPersist = 0;
    private const int SmSwapButton = 23;

    public MouseSettingsState Read()
    {
        int speed;
        var hasSpeed = SystemParametersInfo(SpiGetMouseSpeed, 0, &speed, DoNotPersist) != 0;
        int* curve = stackalloc int[3];
        var hasCurve = SystemParametersInfo(SpiGetMouse, 0, curve, DoNotPersist) != 0;
        var doubleClick = GetDoubleClickTime();
        return new MouseSettingsState(
            hasSpeed ? speed : null,
            hasCurve ? new MouseAcceleration(curve[0], curve[1], curve[2]) : null,
            GetSystemMetrics(SmSwapButton) != 0,
            doubleClick == 0 ? null : (int)doubleClick);
    }

    public void SetSpeed(int speed)
    {
        // Значение — сам параметр, а не указатель на него: так устроен SPI_SETMOUSESPEED.
        Check(SystemParametersInfo(SpiSetMouseSpeed, 0, (void*)(nint)Math.Clamp(speed, 1, 20), DoNotPersist));
    }

    public void SetAcceleration(MouseAcceleration acceleration)
    {
        int* curve = stackalloc int[3];
        curve[0] = acceleration.Threshold1;
        curve[1] = acceleration.Threshold2;
        curve[2] = acceleration.Level;
        Check(SystemParametersInfo(SpiSetMouse, 0, curve, DoNotPersist));
    }

    // SwapMouseButton отвечает прежним состоянием, а не успехом: проверять нечего.
    public void SetSwapButtons(bool swapped) => SwapMouseButton(swapped ? 1 : 0);

    public void SetDoubleClickMs(int milliseconds) => Check(SetDoubleClickTime((uint)milliseconds));

    private static void Check(int result)
    {
        if (result == 0)
        {
            throw new InvalidOperationException($"Windows did not accept the mouse setting (error {Marshal.GetLastPInvokeError()}).");
        }
    }

    [LibraryImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)]
    private static partial int SystemParametersInfo(uint action, uint parameter, void* value, uint winIni);

    [LibraryImport("user32.dll")]
    private static partial int GetSystemMetrics(int index);

    [LibraryImport("user32.dll")]
    private static partial int SwapMouseButton(int swap);

    [LibraryImport("user32.dll")]
    private static partial uint GetDoubleClickTime();

    [LibraryImport("user32.dll", SetLastError = true)]
    private static partial int SetDoubleClickTime(uint milliseconds);
}
