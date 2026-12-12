using System.Net;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Tips;

public sealed class TipEndpointOrganizationScopeTests
{
    // Смена чужого клуба и несуществующая смена отвечают одинаково (404), а не 403 и 404: иначе
    // по коду ответа сотрудник одного клуба перебирал бы идентификаторы чужих смен.
    [Fact]
    public async Task ShiftOfAnotherOrganization_LooksLikeAMissingOne()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var foreignShiftId = Guid.NewGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            db.Shifts.Add(new ShiftEntity
            {
                ShiftId = foreignShiftId,
                OrganizationId = Guid.NewGuid(),
                BranchId = Guid.NewGuid(),
                OpenedByStaffUserId = Guid.NewGuid(),
                State = "open",
                CurrencyCode = "TJS",
                OpenedAtUtc = DateTimeOffset.Parse("2026-12-01T08:00:00Z")
            });
            await db.SaveChangesAsync();
        }

        foreach (var shiftId in new[] { foreignShiftId, Guid.NewGuid() })
        {
            var tips = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shiftId:D}/tips");
            var reverse = await client.PostAsync(
                $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shiftId:D}/tips/{Guid.NewGuid():D}/reverse", null);
            var payout = await client.PostAsync(
                $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shiftId:D}/tips/payout", null);

            Assert.Equal(HttpStatusCode.NotFound, tips.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, reverse.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, payout.StatusCode);
        }
    }

    [Fact]
    public async Task ShiftRoutes_WithoutStaffToken_AnswerUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var tips = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/shifts/{Guid.NewGuid():D}/tips");

        Assert.Equal(HttpStatusCode.Unauthorized, tips.StatusCode);
    }
}
