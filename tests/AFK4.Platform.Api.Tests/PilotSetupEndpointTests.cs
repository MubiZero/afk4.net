using System.Net;
using System.Net.Http.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Branches;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Layout;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests;

public sealed class PilotSetupEndpointTests
{
    // Staff are onboarded via the invite flow (see StaffInviteEndpointTests); these tests exercise the
    // staff *management* endpoints (profile/roles/state/password-reset), so they seed an existing
    // branch staff member directly rather than going through onboarding.
    private static async Task<Guid> SeedBranchStaffAsync(
        PlatformApiFactory factory,
        string userName,
        string displayName,
        string password,
        IReadOnlyList<string> roleNames)
    {
        var staffUserId = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var staffUser = new StaffUserEntity
        {
            StaffUserId = staffUserId,
            OrganizationId = TestIds.OrganizationId,
            UserName = userName,
            NormalizedUserName = userName.ToUpperInvariant(),
            DisplayName = displayName,
            IsActive = true,
            CreatedAtUtc = DateTimeOffset.Parse("2026-05-01T00:00:00Z"),
        };
        staffUser.PasswordHash = new PasswordHasher<StaffUserEntity>().HashPassword(staffUser, password);
        dbContext.StaffUsers.Add(staffUser);
        foreach (var roleName in roleNames)
        {
            dbContext.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
            {
                StaffRoleAssignmentId = Guid.NewGuid(),
                StaffUserId = staffUserId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                RoleName = roleName,
            });
        }

        await dbContext.SaveChangesAsync();
        return staffUserId;
    }

    [Fact]
    public async Task BranchProfile_WithBranchManagerRole_ReadsAndUpdatesProfile()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);

        var readResponse = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/profile");
        var readProfile = await readResponse.Content.ReadFromJsonAsync<BranchProfileDto>();

        Assert.Equal(HttpStatusCode.OK, readResponse.StatusCode);
        Assert.NotNull(readProfile);
        Assert.Equal("Demo Branch", readProfile.Name);

        var updateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/profile",
            new UpdateBranchProfileRequest(
                TestIds.OrganizationId,
                "AFK4 Pilot",
                "Dushanbe",
                Description: null,
                Address: null,
                Phone: null,
                Telegram: null,
                Website: null,
                Instagram: null,
                LogoUrl: null,
                LogoMediaId: null,
                TimeZone: "Asia/Dushanbe",
                Locale: "ru",
                WorkingHours: Enumerable.Range(1, 7)
                    .Select(d => new BranchWorkingHoursDayDto(d, false, "10:00", "22:00"))
                    .ToList()));
        var updatedProfile = await updateResponse.Content.ReadFromJsonAsync<BranchProfileDto>();

        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        Assert.NotNull(updatedProfile);
        Assert.Equal("AFK4 Pilot", updatedProfile.Name);
        Assert.Equal("Dushanbe", updatedProfile.City);
    }

    [Fact]
    public async Task BranchProfile_WithCashierRole_ReturnsForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);

        var response = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/profile",
            new UpdateBranchProfileRequest(
                TestIds.OrganizationId,
                "Blocked",
                "Dushanbe",
                Description: null,
                Address: null,
                Phone: null,
                Telegram: null,
                Website: null,
                Instagram: null,
                LogoUrl: null,
                LogoMediaId: null,
                TimeZone: "Asia/Dushanbe",
                Locale: "ru",
                WorkingHours: Enumerable.Range(1, 7)
                    .Select(d => new BranchWorkingHoursDayDto(d, false, "10:00", "22:00"))
                    .ToList()));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task UpdateStaffProfile_WithBranchManagerRole_UpdatesLoginDisplayNameAndWritesAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "profile.one@afk4.test", "Profile One", "102030", [OrganizationRoleNames.Operator]);

        var updateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/profile",
            new UpdateStaffUserProfileRequest(
                TestIds.OrganizationId,
                "profile.renamed@afk4.test",
                "Profile Renamed"));
        var updatedStaffUser = await updateResponse.Content.ReadFromJsonAsync<StaffUserDto>();

        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        Assert.NotNull(updatedStaffUser);
        Assert.Equal(staffUserId, updatedStaffUser.StaffUserId);
        Assert.Equal("profile.renamed@afk4.test", updatedStaffUser.UserName);
        Assert.Equal("Profile Renamed", updatedStaffUser.DisplayName);
        Assert.Contains(OrganizationRoleNames.Operator, updatedStaffUser.RoleNames);

        using var signInClient = factory.CreateClient();
        var oldLoginResponse = await signInClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "profile.one@afk4.test", "102030"));
        var newLoginResponse = await signInClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "profile.renamed@afk4.test", "102030"));

        Assert.Equal(HttpStatusCode.Unauthorized, oldLoginResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, newLoginResponse.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var persistedUser = await dbContext.StaffUsers.SingleAsync(staffUser => staffUser.StaffUserId == staffUserId);
        Assert.Equal("PROFILE.RENAMED@AFK4.TEST", persistedUser.NormalizedUserName);
        Assert.Contains(await dbContext.AuditRecords.ToListAsync(), audit =>
            audit.Action == AuditActionNames.UpdateStaffProfile &&
            audit.TargetId == staffUserId.ToString("D") &&
            audit.Outcome == AuditOutcome.Succeeded);
    }

    [Fact]
    public async Task UpdateStaffProfile_WithDuplicateLogin_ReturnsConflict()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "profile.duplicate@afk4.test", "Profile Duplicate", "102030", [OrganizationRoleNames.Operator]);

        var updateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/profile",
            new UpdateStaffUserProfileRequest(
                TestIds.OrganizationId,
                "tech@afk4.test",
                "Duplicate Login"));

        Assert.Equal(HttpStatusCode.Conflict, updateResponse.StatusCode);
    }

    [Fact]
    public async Task UpdateStaffProfile_WithCashierRole_ReturnsForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);

        var response = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{TestIds.TechnicianStaffUserId:D}/profile",
            new UpdateStaffUserProfileRequest(TestIds.OrganizationId, "cashier.renamed@afk4.test", "Cashier Renamed"));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task UpdateStaffRoles_WithOwnerRole_ReplacesBranchRoleAssignments()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "roles.one@afk4.test", "Roles One", "102030", [OrganizationRoleNames.Operator]);

        var updateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/roles",
            new UpdateStaffUserRolesRequest(
                TestIds.OrganizationId,
                [OrganizationRoleNames.Technician, OrganizationRoleNames.ShiftSupervisor]));
        var updatedStaffUser = await updateResponse.Content.ReadFromJsonAsync<StaffUserDto>();

        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        Assert.NotNull(updatedStaffUser);
        Assert.DoesNotContain(OrganizationRoleNames.Operator, updatedStaffUser.RoleNames);
        Assert.Contains(OrganizationRoleNames.Technician, updatedStaffUser.RoleNames);
        Assert.Contains(OrganizationRoleNames.ShiftSupervisor, updatedStaffUser.RoleNames);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var persistedRoleNames = await dbContext.StaffRoleAssignments
            .Where(roleAssignment =>
                roleAssignment.OrganizationId == TestIds.OrganizationId &&
                roleAssignment.BranchId == TestIds.BranchId &&
                roleAssignment.StaffUserId == staffUserId)
            .Select(roleAssignment => roleAssignment.RoleName)
            .OrderBy(roleName => roleName)
            .ToListAsync();
        Assert.Equal([OrganizationRoleNames.ShiftSupervisor, OrganizationRoleNames.Technician], persistedRoleNames);
        Assert.Contains(await dbContext.AuditRecords.ToListAsync(), audit =>
            audit.Action == AuditActionNames.UpdateStaffRoles &&
            audit.TargetId == staffUserId.ToString("D") &&
            audit.Outcome == AuditOutcome.Succeeded);
    }

    [Fact]
    public async Task UpdateStaffRoles_WithBranchManagerRole_ReturnsForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);

        var response = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{TestIds.TechnicianStaffUserId:D}/roles",
            new UpdateStaffUserRolesRequest(TestIds.OrganizationId, [OrganizationRoleNames.Technician]));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task UpdateStaffState_WithBranchManagerRole_DeactivatesReactivatesAndRevokesTokens()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "state.one@afk4.test", "State One", "102030", [OrganizationRoleNames.Operator]);

        using var staffClient = factory.CreateClient();
        var firstSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "state.one@afk4.test", "102030"));
        Assert.Equal(HttpStatusCode.OK, firstSignInResponse.StatusCode);

        var deactivateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/state",
            new UpdateStaffUserStateRequest(TestIds.OrganizationId, false));
        var deactivatedStaffUser = await deactivateResponse.Content.ReadFromJsonAsync<StaffUserDto>();

        Assert.Equal(HttpStatusCode.OK, deactivateResponse.StatusCode);
        Assert.NotNull(deactivatedStaffUser);
        Assert.False(deactivatedStaffUser.IsActive);

        var blockedSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "state.one@afk4.test", "102030"));
        Assert.Equal(HttpStatusCode.Unauthorized, blockedSignInResponse.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            Assert.All(
                await dbContext.StaffAccessTokens
                    .Where(token => token.StaffUserId == staffUserId)
                    .ToListAsync(),
                token => Assert.NotNull(token.RevokedAtUtc));
            Assert.All(
                await dbContext.StaffRefreshTokens
                    .Where(token => token.StaffUserId == staffUserId)
                    .ToListAsync(),
                token => Assert.NotNull(token.RevokedAtUtc));
            Assert.Contains(await dbContext.AuditRecords.ToListAsync(), audit =>
                audit.Action == AuditActionNames.UpdateStaffState &&
                audit.TargetId == staffUserId.ToString("D") &&
                audit.Outcome == AuditOutcome.Succeeded);
        }

        var reactivateResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/state",
            new UpdateStaffUserStateRequest(TestIds.OrganizationId, true));
        var reactivatedStaffUser = await reactivateResponse.Content.ReadFromJsonAsync<StaffUserDto>();

        Assert.Equal(HttpStatusCode.OK, reactivateResponse.StatusCode);
        Assert.NotNull(reactivatedStaffUser);
        Assert.True(reactivatedStaffUser.IsActive);

        var restoredSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "state.one@afk4.test", "102030"));
        Assert.Equal(HttpStatusCode.OK, restoredSignInResponse.StatusCode);
    }

    [Fact]
    public async Task ResetStaffPassword_WithBranchManagerRole_ChangesPasswordAndRevokesTokens()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "reset.one@afk4.test", "Reset One", "102030", [OrganizationRoleNames.Operator]);

        using var staffClient = factory.CreateClient();
        var firstSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "reset.one@afk4.test", "102030"));
        Assert.Equal(HttpStatusCode.OK, firstSignInResponse.StatusCode);

        var resetResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/password-reset",
            new ResetStaffUserPasswordRequest(TestIds.OrganizationId, "131313"));
        var resetStaffUser = await resetResponse.Content.ReadFromJsonAsync<StaffUserDto>();

        Assert.Equal(HttpStatusCode.OK, resetResponse.StatusCode);
        Assert.NotNull(resetStaffUser);
        Assert.True(resetStaffUser.IsActive);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            Assert.All(
                await dbContext.StaffAccessTokens
                    .Where(token => token.StaffUserId == staffUserId)
                    .ToListAsync(),
                token => Assert.NotNull(token.RevokedAtUtc));
            Assert.All(
                await dbContext.StaffRefreshTokens
                    .Where(token => token.StaffUserId == staffUserId)
                    .ToListAsync(),
                token => Assert.NotNull(token.RevokedAtUtc));
            Assert.Contains(await dbContext.AuditRecords.ToListAsync(), audit =>
                audit.Action == AuditActionNames.ResetStaffPassword &&
                audit.TargetId == staffUserId.ToString("D") &&
                audit.Outcome == AuditOutcome.Succeeded);
        }

        var oldPasswordSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "reset.one@afk4.test", "102030"));
        var newPasswordSignInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "reset.one@afk4.test", "131313"));

        Assert.Equal(HttpStatusCode.Unauthorized, oldPasswordSignInResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, newPasswordSignInResponse.StatusCode);
    }

    [Theory]
    [InlineData(OrganizationRoleNames.OrganizationOwner)]
    [InlineData(OrganizationRoleNames.BranchManager)]
    public async Task StaffManagement_WithBranchManagerRole_CannotChangeOwnerOrPeerManager(string targetRole)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "senior.one@afk4.test", "Senior One", "102030", [targetRole]);
        var staffUrl = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}";

        var resetResponse = await client.PostAsJsonAsync(
            $"{staffUrl}/password-reset", new ResetStaffUserPasswordRequest(TestIds.OrganizationId, "131313"));
        var stateResponse = await client.PatchAsJsonAsync(
            $"{staffUrl}/state", new UpdateStaffUserStateRequest(TestIds.OrganizationId, false));
        var profileResponse = await client.PatchAsJsonAsync(
            $"{staffUrl}/profile", new UpdateStaffUserProfileRequest(TestIds.OrganizationId, "taken.over@afk4.test", "Taken"));

        Assert.Equal(HttpStatusCode.Forbidden, resetResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, stateResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, profileResponse.StatusCode);

        using var staffClient = factory.CreateClient();
        var signInResponse = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/auth/staff/sign-in",
            new StaffSignInRequest(TestIds.OrganizationId, "senior.one@afk4.test", "102030"));
        Assert.Equal(HttpStatusCode.OK, signInResponse.StatusCode);
    }

    [Fact]
    public async Task ResetStaffPassword_WithOwnerRole_ResetsBranchManager()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var staffUserId = await SeedBranchStaffAsync(
            factory, "manager.one@afk4.test", "Manager One", "102030", [OrganizationRoleNames.BranchManager]);

        var resetResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{staffUserId:D}/password-reset",
            new ResetStaffUserPasswordRequest(TestIds.OrganizationId, "131313"));

        Assert.Equal(HttpStatusCode.OK, resetResponse.StatusCode);
    }

    [Fact]
    public async Task UpdateStaffState_WithCashierRole_ReturnsForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);

        var response = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/staff/{TestIds.TechnicianStaffUserId:D}/state",
            new UpdateStaffUserStateRequest(TestIds.OrganizationId, false));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task LayoutSetup_WithBranchManagerRole_CreatesZoneSeatAndListsLayout()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var zoneResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones",
            new CreateZoneRequest(TestIds.OrganizationId, "Main Hall", 10));
        var zone = await zoneResponse.Content.ReadFromJsonAsync<ZoneDto>();
        Assert.Equal(HttpStatusCode.OK, zoneResponse.StatusCode);
        Assert.NotNull(zone);

        var seatResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats",
            new CreateSeatRequest(TestIds.OrganizationId, zone.ZoneId, "PC-001", 1));
        var seat = await seatResponse.Content.ReadFromJsonAsync<SeatDto>();
        Assert.Equal(HttpStatusCode.OK, seatResponse.StatusCode);
        Assert.NotNull(seat);
        Assert.Equal(zone.ZoneId, seat.ZoneId);

        var listResponse = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones");
        var zones = await listResponse.Content.ReadFromJsonAsync<IReadOnlyList<ZoneDto>>();

        Assert.Equal(HttpStatusCode.OK, listResponse.StatusCode);
        var listedZone = Assert.Single(zones!);
        Assert.Equal("Main Hall", listedZone.Name);
        var listedSeat = Assert.Single(listedZone.Seats);
        Assert.Equal("PC-001", listedSeat.Name);
    }

    [Fact]
    public async Task LayoutUpdate_WithBranchManagerRole_UpdatesZoneSeatAndWritesAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var zoneResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones",
            new CreateZoneRequest(TestIds.OrganizationId, "Main Hall", 10));
        var zone = await zoneResponse.Content.ReadFromJsonAsync<ZoneDto>();
        Assert.NotNull(zone);
        var seatResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats",
            new CreateSeatRequest(TestIds.OrganizationId, zone.ZoneId, "PC-001", 1));
        var seat = await seatResponse.Content.ReadFromJsonAsync<SeatDto>();
        Assert.NotNull(seat);

        var updateZoneResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones/{zone.ZoneId:D}",
            new UpdateZoneRequest(TestIds.OrganizationId, "VIP Hall", 30));
        var updatedZone = await updateZoneResponse.Content.ReadFromJsonAsync<ZoneDto>();
        var updateSeatResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats/{seat.SeatId:D}",
            new UpdateSeatRequest(TestIds.OrganizationId, zone.ZoneId, "VIP-01", 40));
        var updatedSeat = await updateSeatResponse.Content.ReadFromJsonAsync<SeatDto>();

        Assert.Equal(HttpStatusCode.OK, updateZoneResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, updateSeatResponse.StatusCode);
        Assert.NotNull(updatedZone);
        Assert.NotNull(updatedSeat);
        Assert.Equal("VIP Hall", updatedZone.Name);
        Assert.Equal(30, updatedZone.SortOrder);
        Assert.Equal("VIP-01", updatedSeat.Name);
        Assert.Equal(40, updatedSeat.SortOrder);

        var listResponse = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones");
        var zones = await listResponse.Content.ReadFromJsonAsync<IReadOnlyList<ZoneDto>>();
        var listedZone = Assert.Single(zones!);
        Assert.Equal("VIP Hall", listedZone.Name);
        var listedSeat = Assert.Single(listedZone.Seats);
        Assert.Equal("VIP-01", listedSeat.Name);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(1, await dbContext.AuditRecords.CountAsync(audit => audit.Action == AuditActionNames.UpdateZone));
        Assert.Equal(1, await dbContext.AuditRecords.CountAsync(audit => audit.Action == AuditActionNames.UpdateSeat));
    }

    [Fact]
    public async Task LayoutDelete_WithBranchManagerRole_RemovesUnusedSeatAndEmptyZone()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var zoneResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones",
            new CreateZoneRequest(TestIds.OrganizationId, "Delete Hall", 50));
        var zone = await zoneResponse.Content.ReadFromJsonAsync<ZoneDto>();
        Assert.NotNull(zone);
        var seatResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats",
            new CreateSeatRequest(TestIds.OrganizationId, zone.ZoneId, "DELETE-01", 50));
        var seat = await seatResponse.Content.ReadFromJsonAsync<SeatDto>();
        Assert.NotNull(seat);

        var deleteSeatResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats/{seat.SeatId:D}?organizationId={TestIds.OrganizationId:D}");
        var deleteZoneResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones/{zone.ZoneId:D}?organizationId={TestIds.OrganizationId:D}");

        Assert.Equal(HttpStatusCode.NoContent, deleteSeatResponse.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, deleteZoneResponse.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.False(await dbContext.Seats.AnyAsync(candidate => candidate.SeatId == seat.SeatId));
        Assert.False(await dbContext.Zones.AnyAsync(candidate => candidate.ZoneId == zone.ZoneId));
        Assert.Equal(1, await dbContext.AuditRecords.CountAsync(audit => audit.Action == AuditActionNames.DeleteSeat));
        Assert.Equal(1, await dbContext.AuditRecords.CountAsync(audit => audit.Action == AuditActionNames.DeleteZone));
    }

    [Fact]
    public async Task LayoutDelete_WithActiveDeviceAssignment_ReturnsConflict()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var zoneResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones",
            new CreateZoneRequest(TestIds.OrganizationId, "Assigned Hall", 60));
        var zone = await zoneResponse.Content.ReadFromJsonAsync<ZoneDto>();
        Assert.NotNull(zone);
        var seatResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats",
            new CreateSeatRequest(TestIds.OrganizationId, zone.ZoneId, "ASSIGNED-01", 60));
        var seat = await seatResponse.Content.ReadFromJsonAsync<SeatDto>();
        Assert.NotNull(seat);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
            {
                DeviceSeatAssignmentId = Guid.NewGuid(),
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                SeatId = seat.SeatId,
                DeviceId = TestIds.DeviceId,
                AttachedAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });
            await dbContext.SaveChangesAsync();
        }

        var deleteSeatResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/seats/{seat.SeatId:D}?organizationId={TestIds.OrganizationId:D}");
        var deleteZoneResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones/{zone.ZoneId:D}?organizationId={TestIds.OrganizationId:D}");

        Assert.Equal(HttpStatusCode.Conflict, deleteSeatResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, deleteZoneResponse.StatusCode);
    }

    [Fact]
    public async Task CreateZone_WithCashierRole_ReturnsForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/layout/zones",
            new CreateZoneRequest(TestIds.OrganizationId, "Main Hall", 10));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
