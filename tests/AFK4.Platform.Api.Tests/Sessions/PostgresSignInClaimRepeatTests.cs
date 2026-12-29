using AFK4.Platform.Api.Devices;

namespace AFK4.Platform.Api.Tests.Sessions;

/// <summary>
/// Два одинаковых запроса «впусти меня на ПК» разом: старт с телефона повторяется после обрыва связи, пока
/// первый ещё идёт. Уникальный ключ заявки есть только в настоящей базе.
/// </summary>
public sealed class PostgresSignInClaimRepeatTests
{
    [PostgresSessionFact]
    public async Task TheSameRequestTwice_GetsOneClaim_NotAnError()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var (deviceId, personId) = (Guid.NewGuid(), Guid.NewGuid());

        async Task<Guid> ClaimAsync()
        {
            await using var db = database.CreateDbContext();
            var claims = new PlayerSignInClaimService(db, null!, null!, new FixedTimeProvider(database.Now));
            var claim = await claims.CreateAsync(
                database.OrganizationId, database.BranchId, deviceId, personId, database.PlayerAccountId,
                "start:twin", CancellationToken.None);
            return claim.ClaimId;
        }

        Assert.Equal(await ClaimAsync(), await ClaimAsync());
    }
}
