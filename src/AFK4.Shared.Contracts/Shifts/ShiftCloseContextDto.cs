namespace AFK4.Shared.Contracts.Shifts;

/// <summary>Кто может подтвердить расхождение кассы.</summary>
public sealed record ShiftSignerDto(Guid StaffUserId, string DisplayName);

/// <param name="Signers">Другие сотрудники, чья подпись с ПИН тоже принимается: ими пользуются прежние Панели.</param>
/// <param name="SelfSigner">Закрывающий: подтверждает расхождение сам, с причиной.</param>
public sealed record ShiftCloseContextDto(
    long ToleranceMinorUnits, IReadOnlyList<ShiftSignerDto> Signers, ShiftSignerDto? SelfSigner = null);
