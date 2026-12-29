namespace AFK4.Shared.Contracts.Shifts;

/// <summary>Кто вправе подписать расхождение кассы: не тот, кто смену открыл, и не тот, кто закрывает.</summary>
public sealed record ShiftSignerDto(Guid StaffUserId, string DisplayName);

/// <param name="SelfSigner">Закрывающий, если ему разрешено подписать расхождение самому: он владелец или
/// кроме него подписать некому.</param>
public sealed record ShiftCloseContextDto(
    long ToleranceMinorUnits, IReadOnlyList<ShiftSignerDto> Signers, ShiftSignerDto? SelfSigner = null);
