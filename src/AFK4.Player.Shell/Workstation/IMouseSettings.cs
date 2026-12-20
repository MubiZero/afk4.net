namespace AFK4.Player.Shell.Workstation;

/// <summary>
/// «Повышенная точность установки указателя» — это три числа Windows (SPI_GETMOUSE): два порога и
/// множитель. Флажок в панели управления ставит 6, 10, 1 и снимает 0, 0, 0.
/// </summary>
public readonly record struct MouseAcceleration(int Threshold1, int Threshold2, int Level)
{
    public static readonly MouseAcceleration On = new(6, 10, 1);

    public static readonly MouseAcceleration Off = new(0, 0, 0);

    public bool Enabled => Level != 0;
}

/// <summary>Мышь на ПК сейчас. Поле пусто — Windows не ответила.</summary>
public sealed record MouseSettingsState(int? Speed, MouseAcceleration? Acceleration, bool? SwapButtons, int? DoubleClickMs);

/// <summary>Мышь из «Моих настроек»: скорость, точность, кнопки, двойной щелчок.</summary>
public interface IMouseSettings
{
    MouseSettingsState Read();

    /// <summary>Скорость указателя 1–20, как ползунок Windows (10 — середина).</summary>
    void SetSpeed(int speed);

    void SetAcceleration(MouseAcceleration acceleration);

    /// <summary>true — основная кнопка правая (левша).</summary>
    void SetSwapButtons(bool swapped);

    void SetDoubleClickMs(int milliseconds);
}
