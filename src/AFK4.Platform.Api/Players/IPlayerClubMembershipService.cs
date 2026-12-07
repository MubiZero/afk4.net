using AFK4.Platform.Api.Data;

namespace AFK4.Platform.Api.Players;

public sealed record PlayerClubMembershipResult(PlayerAccountEntity? Account, bool Created, string? Error)
{
    public bool Succeeded => Account is not null;

    public static PlayerClubMembershipResult Opened(PlayerAccountEntity account) => new(account, true, null);

    public static PlayerClubMembershipResult Existing(PlayerAccountEntity account) => new(account, false, null);

    public static PlayerClubMembershipResult Refused(string error) => new(null, false, error);
}
