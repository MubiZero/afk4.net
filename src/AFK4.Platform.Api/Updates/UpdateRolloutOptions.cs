namespace AFK4.Platform.Api.Updates;

/// <summary>
/// Автопауза раскатки: волна, на которой ПК массово не обновляются, останавливается сама, не дожидаясь,
/// пока кто-то заметит это в Пульсе. Порог двойной: минимум устройств (один сбойный ПК в маленьком клубе
/// не повод) и доля среди ответивших.
/// </summary>
public sealed class UpdateRolloutOptions
{
    public const string SectionName = "Updates";

    /// <summary>Сколько разных ПК должно сообщить о сбое, прежде чем раскатка встанет. 0 выключает автопаузу.</summary>
    public int AutoPauseMinFailedDevices { get; set; } = 3;

    /// <summary>Доля сбойных ПК среди ответивших, в процентах, с которой раскатка встаёт.</summary>
    public int AutoPauseFailedPercent { get; set; } = 25;
}
