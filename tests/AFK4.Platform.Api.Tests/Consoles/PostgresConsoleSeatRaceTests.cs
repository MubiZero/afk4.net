using System.Net;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Tests.Devices;
using AFK4.Platform.Api.Tests.Sessions;
using AFK4.Shared.Contracts.Consoles;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AFK4.Platform.Api.Tests.Consoles;

public sealed class PostgresConsoleSeatRaceTests
{
    // Двойное нажатие «Добавить консоль»: раньше на одном месте оказывалось столько консолей, сколько нажатий.
    [PostgresSessionFact]
    public async Task ParallelCreate_PutsOneConsoleOnTheSeat()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await using var fixture = DevicePlayerFixture.Create(services =>
        {
            services.RemoveAll<DbContextOptions<PlatformDbContext>>();
            services.RemoveAll<IDbContextOptionsConfiguration<PlatformDbContext>>();
            services.AddDbContext<PlatformDbContext>(options => options.UseNpgsql(database.ConnectionString));
        });
        await fixture.SeedAsync();
        var seatId = await fixture.AddSeatAsync("PS5 · 1");
        var route = $"/api/organizations/{fixture.Device.OrganizationId:D}/branches/{fixture.Device.BranchId:D}/consoles";

        var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => fixture.Client.PostAsJsonAsync(
            route, new CreateConsoleSeatRequest(fixture.Device.OrganizationId, seatId, "PS5 · 1"))));

        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
        Assert.All(responses, response => Assert.True(
            response.StatusCode is HttpStatusCode.OK or HttpStatusCode.Conflict, $"{(int)response.StatusCode}"));
        await using var db = database.CreateDbContext();
        Assert.Equal(1, await db.DeviceSeatAssignments.CountAsync(assignment => assignment.SeatId == seatId));
    }
}
