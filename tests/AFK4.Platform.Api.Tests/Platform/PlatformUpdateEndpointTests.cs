using System.Net;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Platform.Auth;
using AFK4.Shared.Contracts.Platform.Updates;
using AFK4.Shared.Contracts.Updates;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Platform;

public sealed class PlatformUpdateEndpointTests
{
    [Fact]
    public async Task ReleaseLifecycle_RequiresValidationAndPersistsPlatformActorAndTargets()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        var admin = await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);
        var packageResponse = await client.PostAsJsonAsync(
            "/api/platform/updates/packages",
            PackageRequest());
        var package = await packageResponse.Content.ReadFromJsonAsync<PlatformUpdatePackageDto>();

        Assert.Equal(HttpStatusCode.OK, packageResponse.StatusCode);
        Assert.NotNull(package);
        Assert.Equal(UpdatePackageStateNames.Registered, package.State);
        Assert.Equal(admin.PlatformAdminId, package.CreatedByPlatformAdminUserId);

        var registeredRollout = await client.PostAsJsonAsync(
            "/api/platform/updates/rollouts",
            RolloutRequest(package.UpdatePackageId));
        Assert.Equal(HttpStatusCode.BadRequest, registeredRollout.StatusCode);

        var validationResponse = await client.PostAsJsonAsync(
            $"/api/platform/updates/packages/{package.UpdatePackageId:D}/state",
            new ChangePlatformUpdatePackageStateRequest(UpdatePackageStateNames.Validated, "Signature verified."));
        var validated = await validationResponse.Content.ReadFromJsonAsync<PlatformUpdatePackageDto>();
        Assert.Equal(HttpStatusCode.OK, validationResponse.StatusCode);
        Assert.NotNull(validated);
        Assert.Equal(admin.PlatformAdminId, validated.ValidatedByPlatformAdminUserId);
        Assert.NotNull(validated.ValidatedAtUtc);

        var rolloutResponse = await client.PostAsJsonAsync(
            "/api/platform/updates/rollouts",
            RolloutRequest(package.UpdatePackageId));
        var rollout = await rolloutResponse.Content.ReadFromJsonAsync<PlatformUpdateRolloutDto>();
        Assert.Equal(HttpStatusCode.OK, rolloutResponse.StatusCode);
        Assert.NotNull(rollout);
        Assert.Equal([TestIds.OrganizationId], rollout.OrganizationIds);
        Assert.Equal(10, rollout.BatchPercent);
        Assert.Equal(admin.PlatformAdminId, rollout.CreatedByPlatformAdminUserId);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var target = await db.UpdateRolloutTargets.SingleAsync();
        Assert.Equal(TestIds.OrganizationId, target.OrganizationId);
        Assert.Null(target.BranchId);
        Assert.Null(target.DeviceId);
    }

    [Fact]
    public async Task PackageMutation_WithoutPlatformAuthentication_ReturnsUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest());

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task PackageMutation_WithPlatformSupportRole_ReturnsForbiddenAndDoesNotPersist()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(
            factory,
            client,
            roles: [PlatformAdminRoleNames.PlatformSupport]);

        var response = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest());

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Empty(await db.UpdatePackages.ToListAsync());
    }

    [Fact]
    public async Task ReleaseLists_ReturnCreatedPackageAndRollout()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);
        var packageResponse = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest());
        var package = Assert.IsType<PlatformUpdatePackageDto>(
            await packageResponse.Content.ReadFromJsonAsync<PlatformUpdatePackageDto>());
        await client.PostAsJsonAsync(
            $"/api/platform/updates/packages/{package.UpdatePackageId:D}/state",
            new ChangePlatformUpdatePackageStateRequest(UpdatePackageStateNames.Validated, "Signature verified."));
        var rolloutResponse = await client.PostAsJsonAsync(
            "/api/platform/updates/rollouts",
            RolloutRequest(package.UpdatePackageId));
        var rollout = Assert.IsType<PlatformUpdateRolloutDto>(
            await rolloutResponse.Content.ReadFromJsonAsync<PlatformUpdateRolloutDto>());

        var packages = await client.GetFromJsonAsync<IReadOnlyList<PlatformUpdatePackageDto>>(
            "/api/platform/updates/packages");
        var rollouts = await client.GetFromJsonAsync<IReadOnlyList<PlatformUpdateRolloutDto>>(
            "/api/platform/updates/rollouts");

        Assert.Equal(package.UpdatePackageId, Assert.Single(packages!).UpdatePackageId);
        Assert.Equal(rollout.UpdateRolloutId, Assert.Single(rollouts!).UpdateRolloutId);
    }

    [Fact]
    public async Task PackageRegistration_WithManifest_ReturnsItInTheResponseAndTheList()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        var manifest = new UpdateManifestDto(
            "https://updates.afk4.net/organization-admin/stable/1.4.0/manifest.json",
            new string('c', 64),
            4_096,
            "manifest-signature",
            UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363);

        var response = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest() with { Manifest = manifest });
        var package = Assert.IsType<PlatformUpdatePackageDto>(await response.Content.ReadFromJsonAsync<PlatformUpdatePackageDto>());

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(manifest, package.Manifest);
        var listed = Assert.Single(await client.GetFromJsonAsync<IReadOnlyList<PlatformUpdatePackageDto>>("/api/platform/updates/packages") ?? []);
        Assert.Equal(manifest, listed.Manifest);
    }

    [Fact]
    public async Task PackageRegistration_WithoutManifest_HasNone()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);

        var response = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest());
        var package = Assert.IsType<PlatformUpdatePackageDto>(await response.Content.ReadFromJsonAsync<PlatformUpdatePackageDto>());

        Assert.Null(package.Manifest);
    }

    [Theory]
    [InlineData("http://updates.afk4.net/m.json", 64, "sig", UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363, 10)]
    [InlineData("https://updates.afk4.net/m.json", 63, "sig", UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363, 10)]
    [InlineData("https://updates.afk4.net/m.json", 64, " ", UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363, 10)]
    [InlineData("https://updates.afk4.net/m.json", 64, "sig", "RSA", 10)]
    [InlineData("https://updates.afk4.net/m.json", 64, "sig", UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363, 0)]
    public async Task PackageRegistration_WithAMalformedManifest_IsRejectedAndNothingIsStored(
        string uri, int shaLength, string signature, string algorithm, long size)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        var manifest = new UpdateManifestDto(uri, new string('d', shaLength), size, signature, algorithm);

        var response = await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest() with { Manifest = manifest });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<PlatformDbContext>().UpdatePackages.ToListAsync());
    }

    // Волна только растёт: 10% → 50% оставляет в ней всех, кто уже был, и добавляет новых.
    [Fact]
    public async Task RolloutBatch_GrowsButNeverShrinks()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);
        var rollout = await CreateValidatedRolloutAsync(client, RolloutRequest);

        var widened = await client.PostAsJsonAsync(
            $"/api/platform/updates/rollouts/{rollout.UpdateRolloutId:D}/batch",
            new ChangePlatformUpdateRolloutBatchRequest(50, "Первая волна прошла чисто"));
        var narrowed = await client.PostAsJsonAsync(
            $"/api/platform/updates/rollouts/{rollout.UpdateRolloutId:D}/batch",
            new ChangePlatformUpdateRolloutBatchRequest(20, "Передумали"));

        Assert.Equal(HttpStatusCode.OK, widened.StatusCode);
        Assert.Equal(50, (await widened.Content.ReadFromJsonAsync<PlatformUpdateRolloutDto>())!.BatchPercent);
        Assert.Equal(HttpStatusCode.BadRequest, narrowed.StatusCode);
    }

    // Пометку к откату назад в раздачу не возвращают: исправление выходит новой раскаткой.
    [Fact]
    public async Task RollbackRequestedRollout_CannotBeReactivated()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);
        var rollout = await CreateValidatedRolloutAsync(client, RolloutRequest);
        var statePath = $"/api/platform/updates/rollouts/{rollout.UpdateRolloutId:D}/state";
        await client.PostAsJsonAsync(statePath,
            new ChangePlatformUpdateRolloutStateRequest(UpdateRolloutStateNames.RollbackRequested, "Ломает кассу"));

        var reactivated = await client.PostAsJsonAsync(statePath,
            new ChangePlatformUpdateRolloutStateRequest(UpdateRolloutStateNames.Active, "Передумали"));

        Assert.Equal(HttpStatusCode.BadRequest, reactivated.StatusCode);
    }

    // «Все клубы» не требует списка и не хранит целей: клуб, заведённый позже, его тоже получит.
    [Fact]
    public async Task AllClubsRollout_IsCreatedWithoutTargets_AndRefusesExplicitOnes()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);

        var rollout = await CreateValidatedRolloutAsync(client, packageId => RolloutRequest(packageId) with
        {
            TargetKind = PlatformUpdateTargetKindNames.All,
            OrganizationIds = []
        });
        var withTargets = await client.PostAsJsonAsync("/api/platform/updates/rollouts", RolloutRequest(rollout.UpdatePackageId) with
        {
            TargetKind = PlatformUpdateTargetKindNames.All
        });

        Assert.Equal(PlatformUpdateTargetKindNames.All, rollout.TargetKind);
        Assert.Empty(rollout.OrganizationIds);
        Assert.Equal(HttpStatusCode.BadRequest, withTargets.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<PlatformDbContext>().UpdateRolloutTargets.ToListAsync());
    }

    // Ход раскатки: подходящие ПК, попавшие в волну, ответившие и сбойные.
    [Fact]
    public async Task RolloutProgress_CountsTargetsBatchAndReports()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);
        await SeedOrganizationAsync(factory);
        var rollout = await CreateValidatedRolloutAsync(client, packageId => RolloutRequest(packageId) with { BatchPercent = 100 });
        var workstation = Guid.Parse("77777777-7777-4777-8777-777777777771");
        var gamingPc = Guid.Parse("77777777-7777-4777-8777-777777777772");
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            foreach (var (deviceId, role) in new[] { (workstation, DeviceRoleNames.ManagerWorkstation), (gamingPc, DeviceRoleNames.GamingPc) })
            {
                db.Devices.Add(new DeviceEntity
                {
                    DeviceId = deviceId,
                    OrganizationId = TestIds.OrganizationId,
                    BranchId = TestIds.BranchId,
                    MachineName = deviceId.ToString("N"),
                    DisplayName = "PC",
                    DevicePublicKey = "key",
                    Role = role,
                    EnrolledAtUtc = DateTimeOffset.Parse("2026-07-29T10:00:00Z")
                });
            }
            db.DeviceUpdateStatuses.Add(new DeviceUpdateStatusEntity
            {
                DeviceUpdateStatusId = Guid.NewGuid(),
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                DeviceId = workstation,
                UpdateRolloutId = rollout.UpdateRolloutId,
                UpdatePackageId = rollout.UpdatePackageId,
                Component = UpdateComponentNames.OrganizationAdmin,
                InstalledVersion = "1.3.0",
                TargetVersion = "1.4.0",
                Status = UpdateStatusNames.Failed,
                Message = "msiexec 1603",
                FirstReportedAtUtc = DateTimeOffset.Parse("2026-07-29T12:05:00Z"),
                UpdatedAtUtc = DateTimeOffset.Parse("2026-07-29T12:05:00Z")
            });
            await db.SaveChangesAsync();
        }

        var progress = (await client.GetFromJsonAsync<PlatformUpdateRolloutProgressDto>(
            $"/api/platform/updates/rollouts/{rollout.UpdateRolloutId:D}/progress"))!;

        // Пакет для Панели: игровой ПК в знаменатель не идёт.
        Assert.Equal(1, progress.TargetDeviceCount);
        Assert.Equal(1, progress.InBatchDeviceCount);
        Assert.Equal(1, progress.ReportedDeviceCount);
        Assert.Equal(0, progress.NotReportedDeviceCount);
        Assert.Equal(UpdateStatusNames.Failed, Assert.Single(progress.Statuses).Status);
        Assert.Equal("msiexec 1603", Assert.Single(progress.ProblemDevices).Message);
    }

    private static async Task<PlatformUpdateRolloutDto> CreateValidatedRolloutAsync(
        HttpClient client,
        Func<Guid, CreatePlatformUpdateRolloutRequest> request)
    {
        var package = (await (await client.PostAsJsonAsync("/api/platform/updates/packages", PackageRequest()))
            .Content.ReadFromJsonAsync<PlatformUpdatePackageDto>())!;
        await client.PostAsJsonAsync(
            $"/api/platform/updates/packages/{package.UpdatePackageId:D}/state",
            new ChangePlatformUpdatePackageStateRequest(UpdatePackageStateNames.Validated, "Signature verified."));
        var response = await client.PostAsJsonAsync("/api/platform/updates/rollouts", request(package.UpdatePackageId));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<PlatformUpdateRolloutDto>())!;
    }

    private static CreatePlatformUpdatePackageRequest PackageRequest() => new(
        UpdateComponentNames.OrganizationAdmin,
        "1.4.0",
        UpdateChannelNames.Stable,
        "https://updates.afk4.net/organization-admin/stable/1.4.0/admin.msi",
        new string('a', 64),
        "signature",
        UpdatePackageSignatureAlgorithmNames.EcdsaP256Sha256IeeeP1363,
        1_613_824,
        "Safe release.");

    private static async Task SeedOrganizationAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = TestIds.OrganizationId,
            Slug = "update-target",
            Name = "Update Target",
            CreatedAtUtc = DateTimeOffset.Parse("2026-07-29T10:00:00Z"),
            UpdatedAtUtc = DateTimeOffset.Parse("2026-07-29T10:00:00Z")
        });
        await db.SaveChangesAsync();
    }

    private static CreatePlatformUpdateRolloutRequest RolloutRequest(Guid packageId) => new(
        packageId,
        UpdateChannelNames.Stable,
        PlatformUpdateTargetKindNames.Organization,
        [TestIds.OrganizationId],
        [],
        [],
        10,
        DateTimeOffset.Parse("2026-07-29T12:00:00Z"),
        "Canary rollout.");
}
