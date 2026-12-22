namespace AFK4.Shared.Contracts.Platform.Organizations;

/// <param name="Channel">Канал клуба; null или пусто: как при установке ПК (<c>Install:UpdateChannel</c>).</param>
/// <param name="PinnedClientVersion">Версия, выше которой клубу ничего не предлагается; null снимает закрепление.</param>
public sealed record UpdateOrganizationUpdateChannelRequest(
    string? Channel,
    string? PinnedClientVersion);
