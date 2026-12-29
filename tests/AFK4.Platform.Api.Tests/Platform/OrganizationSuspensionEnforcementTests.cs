using AFK4.Shared.Contracts.Shifts;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Billing;
using AFK4.Platform.Api.Tests.Players;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Tests.Devices;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Platform.Organizations;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Updates;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Platform;

public sealed class OrganizationSuspensionEnforcementTests
{
    [Fact]
    public async Task StaffMutation_OnSuspendedOrganization_Returns403OrganizationSuspended()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Unpaid invoice");

        var response = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var document = await response.Content.ReadFromJsonAsync<JsonDocument>();
        Assert.NotNull(document);
        Assert.Equal("OrganizationSuspended", document.RootElement.GetProperty("error").GetString());
        Assert.Equal(OrganizationStatusNames.Suspended, document.RootElement.GetProperty("status").GetString());
        Assert.Equal("Unpaid invoice", document.RootElement.GetProperty("reason").GetString());
    }

    [Fact]
    public async Task StaffRead_OnSuspendedOrganization_StillReturns200()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Holding");

        var response = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/floor-map");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task StaffSignIn_OnSuspendedOrganization_StillReturnsTokens()
    {
        await using var factory = new PlatformApiFactory();
        using (var seedClient = factory.CreateClient())
        {
            await StaffAuthTestHelper.AuthorizeAsAsync(factory, seedClient, OrganizationRoleNames.OrganizationOwner);
        }

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Holding");

        using var freshClient = factory.CreateClient();
        var signInResponse = await freshClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "tech@afk4.test", "246813"));

        Assert.Equal(HttpStatusCode.OK, signInResponse.StatusCode);
    }

    [Fact]
    public async Task StaffMutation_OnDeletionPendingOrganization_AlsoReturns403()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.DeletionPending, "Organization offboarding");

        var response = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var document = await response.Content.ReadFromJsonAsync<JsonDocument>();
        Assert.NotNull(document);
        Assert.Equal(OrganizationStatusNames.DeletionPending, document.RootElement.GetProperty("status").GetString());
    }

    [Fact]
    public async Task StaffMutation_OnActiveOrganization_StillSucceeds()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);

        var response = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task PlatformAdminPatch_OnSuspendedOrganization_StillAllowed()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(factory, client);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.Organizations.Add(new OrganizationEntity
            {
                OrganizationId = TestIds.OrganizationId,
                Slug = "demo-org",
                Name = "Demo Org",
                Status = OrganizationStatusNames.Suspended,
                StatusReason = "Frozen for payment",
                StatusChangedAtUtc = DateTimeOffset.UtcNow,
                CreatedAtUtc = DateTimeOffset.UtcNow,
                UpdatedAtUtc = DateTimeOffset.UtcNow
            });
            await dbContext.SaveChangesAsync();
        }

        var response = await client.PatchAsJsonAsync(
            $"/api/platform/organizations/{TestIds.OrganizationId:D}/status",
            new UpdateOrganizationStatusRequest(OrganizationStatusNames.Active, ""));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task StaffMutation_AfterReactivation_SucceedsAgain()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Pause");

        var blocked = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Active, null);

        var allowed = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
    }

    [Fact]
    public async Task DeviceHeartbeat_OnSuspendedOrganization_KeepsThePcOnlineButOffersNoNewSessions()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Unpaid invoice");

        using var message = BuildHeartbeatRequest(enrollment);
        // Агент ходит со своим ключом, без токена сотрудника.
        var response = await factory.CreateClient().SendAsync(message);

        // Связь принята — на карте ПК не «нет связи», а кода посадки и ключей офлайн-аренды нет.
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var beat = await response.Content.ReadFromJsonAsync<DeviceHeartbeatResponse>();
        Assert.Null(beat!.SeatingCode);
        Assert.Empty(beat.OfflineLeaseKeys ?? []);
    }

    [Fact]
    public async Task DeviceHeartbeat_OnDeletionPendingOrganization_AlsoReturns403()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.DeletionPending, "Offboarding");

        using var message = BuildHeartbeatRequest(enrollment);
        var response = await client.SendAsync(message);

        await AssertOrganizationSuspendedAsync(response, OrganizationStatusNames.DeletionPending, "Offboarding");
    }

    [Fact]
    public async Task DeviceHeartbeat_OnActiveOrganization_StillSucceeds()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        using var message = BuildHeartbeatRequest(enrollment);
        var response = await client.SendAsync(message);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task DeviceSessionReconciliation_OnSuspendedOrganization_IsAccepted()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Suspended");

        var request = new DeviceSessionSnapshotRequest(
            OrganizationId: TestIds.OrganizationId,
            BranchId: TestIds.BranchId,
            DeviceId: enrollment.DeviceId,
            ActiveSessionId: null,
            ActiveLease: null,
            IsLocked: true,
            PendingLocalEventCount: 0,
            ObservedAtUtc: DateTimeOffset.UtcNow);

        using var message = new HttpRequestMessage(HttpMethod.Post, $"/api/devices/{enrollment.DeviceId}/session-reconciliation")
        {
            Content = JsonContent.Create(request)
        };
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, enrollment.CredentialSecret);
        // Агент ходит со своим ключом, без токена сотрудника.
        var response = await factory.CreateClient().SendAsync(message);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // Тихая установка по коду не проходит через OrganizationSuspensionMiddleware (нет сотрудника —
    // это анонимный маршрут), поэтому раньше EfInstallService проверял приостановку сам и отвечал
    // обычным BadRequest 400 с общей фразой без кода — единственный маршрут ПК с другим форматом
    // отказа. Теперь EnrollResolvedAsync переиспользует EfOrganizationStatusGuard и отдаёт тот же
    // контракт 403 OrganizationSuspended со статусом и причиной, что и остальные device-эндпойнты.
    [Fact]
    public async Task DeviceEnrollment_OnSuspendedOrganization_Returns403WithTheSharedContract()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);

        // Код выдаём, пока организация ещё активна, — приостановку проверяем отдельно от «кода нет».
        var codeResponse = await client.PostAsJsonAsync(
            InstallCodeRoutes.Branch(TestIds.OrganizationId, TestIds.BranchId),
            new CreateInstallCodeRequest(LifetimeHours: 24, MaxDevices: 10));
        var code = await codeResponse.Content.ReadFromJsonAsync<InstallCodeDto>();
        Assert.NotNull(code);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Frozen");

        // Настоящий ПК ставится анонимно, без токена сотрудника — тем самым клиентом проверяем и
        // здесь, а не тем, что уже несёт Bearer техника: с ним отказ пришёл бы от общего
        // OrganizationSuspensionMiddleware (он ловит любую мутацию авторизованного сотрудника), а
        // не от самой тихой установки.
        using var deviceClient = factory.CreateClient();
        var enrollResponse = await deviceClient.PostAsJsonAsync(
            InstallRoutes.CodeEnroll,
            new InstallCodeEnrollRequest(
                code!.Code!,
                SeatName: null,
                DisplayName: null,
                MachineName: "PC-suspended",
                DevicePublicKey: $"test-key-{Guid.NewGuid():N}"));

        await AssertOrganizationSuspendedAsync(enrollResponse, OrganizationStatusNames.Suspended, "Frozen");
    }

    [Fact]
    public async Task DeviceUpdatesCheck_OnSuspendedOrganization_Returns403OrganizationSuspended()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Paused");

        var request = new DeviceUpdateCheckRequest(
            OrganizationId: TestIds.OrganizationId,
            BranchId: TestIds.BranchId,
            DeviceId: enrollment.DeviceId,
            Channel: "internal",
            CheckedAtUtc: DateTimeOffset.UtcNow,
            InstalledComponents: Array.Empty<DeviceComponentVersionDto>());

        using var message = new HttpRequestMessage(HttpMethod.Post, $"/api/devices/{enrollment.DeviceId}/updates/check")
        {
            Content = JsonContent.Create(request)
        };
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, enrollment.CredentialSecret);
        var response = await client.SendAsync(message);

        await AssertOrganizationSuspendedAsync(response, OrganizationStatusNames.Suspended, "Paused");
    }

    [Fact]
    public async Task DeviceUpdatesStatus_OnSuspendedOrganization_Returns403OrganizationSuspended()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        var enrollment = await EnrollDeviceAsync(client);

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Paused");

        var request = new DeviceUpdateStatusReportRequest(
            OrganizationId: TestIds.OrganizationId,
            BranchId: TestIds.BranchId,
            DeviceId: enrollment.DeviceId,
            UpdateRolloutId: Guid.NewGuid(),
            UpdatePackageId: Guid.NewGuid(),
            Component: "agent-service",
            InstalledVersion: "0.1.0",
            TargetVersion: "0.2.0",
            Status: "installing",
            Message: "",
            ObservedAtUtc: DateTimeOffset.UtcNow);

        using var message = new HttpRequestMessage(HttpMethod.Post, $"/api/devices/{enrollment.DeviceId}/updates/status")
        {
            Content = JsonContent.Create(request)
        };
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, enrollment.CredentialSecret);
        var response = await client.SendAsync(message);

        await AssertOrganizationSuspendedAsync(response, OrganizationStatusNames.Suspended, "Paused");
    }

    private static HttpRequestMessage BuildHeartbeatRequest(InstallEnrollResponse enrollment)
    {
        var request = new DeviceHeartbeatRequest(
            OrganizationId: TestIds.OrganizationId,
            BranchId: TestIds.BranchId,
            DeviceId: enrollment.DeviceId,
            MachineName: "PC-suspended",
            AgentVersion: "0.1.0",
            ShellVersion: "0.1.0",
            ObservedAtUtc: DateTimeOffset.UtcNow,
            IsLocked: true,
            ActiveSessionId: null,
            ActiveSessionLeaseExpiresAtUtc: null,
            ActiveSessionLeaseSequence: null);

        var message = new HttpRequestMessage(HttpMethod.Post, $"/api/devices/{enrollment.DeviceId}/heartbeat")
        {
            Content = JsonContent.Create(request)
        };
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, enrollment.CredentialSecret);
        return message;
    }

    private static Task<InstallEnrollResponse> EnrollDeviceAsync(HttpClient client) =>
        TestDeviceEnrollment.EnrollDeviceAsync(client, TestIds.OrganizationId, TestIds.BranchId);

    private static async Task AssertOrganizationSuspendedAsync(HttpResponseMessage response, string expectedStatus, string expectedReason)
    {
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var document = await response.Content.ReadFromJsonAsync<JsonDocument>();
        Assert.NotNull(document);
        Assert.Equal("OrganizationSuspended", document.RootElement.GetProperty("error").GetString());
        Assert.Equal(expectedStatus, document.RootElement.GetProperty("status").GetString());
        Assert.Equal(expectedReason, document.RootElement.GetProperty("reason").GetString());
    }

    // Приостановка посреди смены: гости уже сидят и платят наличными, их надо рассчитать, а смену закрыть.
    [Fact]
    public async Task RunningSessionAndOpenShift_OnSuspendedOrganization_CanStillBeFinished()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var api = $"/api/organizations/{TestIds.OrganizationId:D}";
        var opened = await client.PostAsJsonAsync(
            $"{api}/branches/{TestIds.BranchId:D}/shifts/open",
            new OpenShiftRequest(TestIds.OrganizationId, new MoneyDto("TJS", 0), "open", "susp-open"));
        Assert.Equal(HttpStatusCode.OK, opened.StatusCode);
        var shift = (await opened.Content.ReadFromJsonAsync<ShiftDto>())!;

        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Unpaid invoice");

        // Маршрут пропущен стражем: чужой идентификатор доходит до обработчика и честно не находится.
        foreach (var path in new[] { "checkout", "end" })
        {
            var finish = await client.PostAsJsonAsync(
                $"{api}/sessions/{Guid.NewGuid():D}/{path}",
                new EndSessionRequest("done", $"susp-{path}"));
            Assert.NotEqual(HttpStatusCode.Forbidden, finish.StatusCode);
        }

        foreach (var path in new[] { "pause", "resume", "extend", "transfer" })
        {
            var more = await client.PostAsJsonAsync(
                $"{api}/sessions/{Guid.NewGuid():D}/{path}",
                new EndSessionRequest("more", $"susp-{path}"));
            await AssertOrganizationSuspendedAsync(more, OrganizationStatusNames.Suspended, "Unpaid invoice");
        }

        var closed = await client.PostAsJsonAsync(
            $"{api}/shifts/{shift.ShiftId:D}/close",
            new CloseShiftRequest(TestIds.OrganizationId, new MoneyDto("TJS", 0), "close", "susp-close"));
        Assert.Equal(HttpStatusCode.OK, closed.StatusCode);

        var status = await client.GetFromJsonAsync<OrganizationClubStatusDto>($"{api}/club-status");
        Assert.Equal(OrganizationStatusNames.Suspended, status!.Status);
        Assert.Equal("Unpaid invoice", status.Reason);
    }

    // Смену сдали, а гости ещё сидят: без новой смены наличные за них принять некуда.
    [Fact]
    public async Task OpenShift_OnSuspendedOrganization_OnlyToSettleRunningSessions()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Unpaid invoice");
        var path = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/shifts/open";
        var request = new OpenShiftRequest(TestIds.OrganizationId, new MoneyDto("TJS", 0), "open", "susp-reopen");

        await AssertOrganizationSuspendedAsync(
            await client.PostAsJsonAsync(path, request), OrganizationStatusNames.Suspended, "Unpaid invoice");

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            db.Sessions.Add(new SessionEntity
            {
                SessionId = Guid.NewGuid(), OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
                SeatId = Guid.NewGuid(), DeviceId = Guid.NewGuid(), State = SessionStateNames.Active,
                RequestedAtUtc = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(path, request)).StatusCode);
    }

    // Уже случившееся и уже оплаченное доводят: журнал кассы без связи и заказы из бара.
    [Fact]
    public async Task OfflineJournalAndPaidShopOrders_OnSuspendedOrganization_AreNotRefusedForSuspension()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        await SetOrganizationStatusAsync(factory, OrganizationStatusNames.Suspended, "Unpaid invoice");
        var branch = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}";

        var journal = await client.PostAsJsonAsync($"{branch}/offline-journal", new OfflineJournalUploadRequest([]));
        Assert.Equal(HttpStatusCode.BadRequest, journal.StatusCode);
        foreach (var verb in new[] { "accept", "deliver", "cancel" })
        {
            var order = await client.PostAsJsonAsync($"{branch}/shop/orders/{Guid.NewGuid():D}/{verb}", new { expectedVersion = 1 });
            Assert.Equal(HttpStatusCode.NotFound, order.StatusCode);
        }
    }

    // Игрок приостановленного клуба читает и отменяет, но не бронирует и не пополняет.
    [Fact]
    public async Task Player_OfSuspendedOrganization_CannotBookOrTopUpButCanCancel()
    {
        await using var factory = new PlatformApiFactory();
        var player = await NetworkBanTests.SeedPlayerAsync(factory);
        var seatId = await NetworkBanTests.SeedSeatAsync(factory, player.OrgId, player.BranchId);
        using var client = factory.CreateClient();
        await NetworkBanTests.AuthenticateAsync(client, player);
        var startsAt = DateTimeOffset.UtcNow.AddHours(2);
        var booked = await client.PostAsJsonAsync(
            "/api/me/reservations", new CreatePlayerReservationRequest(seatId, startsAt, startsAt.AddHours(1), null));
        Assert.Equal(HttpStatusCode.OK, booked.StatusCode);
        var reservation = (await booked.Content.ReadFromJsonAsync<PlayerReservationDto>())!;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var organization = await db.Organizations.SingleAsync(row => row.OrganizationId == player.OrgId);
            organization.Status = OrganizationStatusNames.Suspended;
            organization.StatusReason = "Unpaid invoice";
            await db.SaveChangesAsync();
        }

        var topUp = await client.PostAsJsonAsync(
            "/api/me/wallet/top-up-intent", new PlayerTopUpIntentRequest(5_000, "TJS", "counter"));
        await AssertOrganizationSuspendedAsync(topUp, OrganizationStatusNames.Suspended, "Unpaid invoice");
        var again = await client.PostAsJsonAsync(
            "/api/me/reservations",
            new CreatePlayerReservationRequest(seatId, startsAt.AddHours(3), startsAt.AddHours(4), null));
        await AssertOrganizationSuspendedAsync(again, OrganizationStatusNames.Suspended, "Unpaid invoice");

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/me/reservations")).StatusCode);
        var cancelled = await client.DeleteAsync($"/api/me/reservations/{reservation.ReservationId:D}");
        Assert.Equal(HttpStatusCode.OK, cancelled.StatusCode);
    }

    private static async Task SetOrganizationStatusAsync(
        PlatformApiFactory factory,
        string status,
        string? reason)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var organization = await dbContext.Organizations.SingleAsync(org => org.OrganizationId == TestIds.OrganizationId);
        organization.Status = status;
        organization.StatusReason = reason;
        organization.StatusChangedAtUtc = DateTimeOffset.UtcNow;
        organization.UpdatedAtUtc = DateTimeOffset.UtcNow;
        await dbContext.SaveChangesAsync();
    }
}
