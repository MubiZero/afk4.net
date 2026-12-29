namespace AFK4.Shared.Contracts.Platform.Organizations;

/// <summary>Состояние клуба на платформе для его Панели: <c>OrganizationStatusNames</c> и причина.</summary>
public sealed record OrganizationClubStatusDto(string Status, string? Reason);
