using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Shared.Contracts.Tests;

public sealed class DeviceCommandTypeNamesTests
{
    [Fact]
    public void SessionCommandNames_AreStableTransportStrings()
    {
        Assert.Equal("lock", DeviceCommandTypeNames.Lock);
        Assert.Equal("unlock", DeviceCommandTypeNames.Unlock);
        Assert.Equal("refresh-session-lease", DeviceCommandTypeNames.RefreshSessionLease);
    }

    // Сверка отправляет ПК команду того же типа, что и ответ: разойдись значения, ПК получил бы
    // команду, которой не знает.
    [Fact]
    public void ReconciliationLockAndUnlock_AreTheDeviceCommandTypes()
    {
        Assert.Equal(DeviceCommandTypeNames.Lock, SessionReconciliationActionNames.Lock);
        Assert.Equal(DeviceCommandTypeNames.Unlock, SessionReconciliationActionNames.Unlock);
    }
}
