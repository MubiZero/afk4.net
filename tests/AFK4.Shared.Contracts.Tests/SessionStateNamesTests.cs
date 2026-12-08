using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Shared.Contracts.Tests;

public sealed class SessionStateNamesTests
{
    [Fact]
    public void Occupying_IsEverythingThatHoldsTheSeat()
    {
        Assert.Equal(
            [SessionStateNames.Active, SessionStateNames.Paused, SessionStateNames.Ending],
            SessionStateNames.Occupying);
    }

    [Fact]
    public void Live_IsRunningOrPausedButNotEnding()
    {
        Assert.Equal([SessionStateNames.Active, SessionStateNames.Paused], SessionStateNames.Live);
    }

    [Fact]
    public void Open_AddsTheRequestedStateToOccupying()
    {
        Assert.Equal([SessionStateNames.Requested, .. SessionStateNames.Occupying], SessionStateNames.Open);
    }
}
