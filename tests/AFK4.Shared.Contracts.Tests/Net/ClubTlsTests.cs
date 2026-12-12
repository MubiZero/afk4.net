using AFK4.Shared.Contracts.Net;

namespace AFK4.Shared.Contracts.Tests.Net;

public sealed class ClubTlsTests
{
    // Без явного срока HttpClient ждёт сто секунд: экран мастера и оболочки висит, пока сеть клуба «подвисла».
    [Fact]
    public void CreateClient_UsesTheGivenRequestTimeout_NotTheHundredSecondDefault()
    {
        using var client = ClubTls.CreateClient(TimeSpan.FromSeconds(7));

        Assert.Equal(TimeSpan.FromSeconds(7), client.Timeout);
    }
}
