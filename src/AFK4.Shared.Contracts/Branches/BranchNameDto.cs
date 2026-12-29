namespace AFK4.Shared.Contracts.Branches;

/// <summary>Название филиала для шапки Панели: доступно любому сотруднику филиала.</summary>
public sealed record BranchNameDto(Guid BranchId, string Name);
