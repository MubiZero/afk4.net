using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>Правила команды ПК без HTTP: то, что служба обязана соблюдать для любого вызывающего.</summary>
public sealed class DeviceCommandServiceTests
{
    [Fact]
    public async Task SendAsync_RepeatedIdempotencyKey_ReplaysCommandWithoutRestampingMaintenance()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory, DeviceEnrollmentStateNames.Approved);
        var request = new CreateDeviceCommandRequest(
            DeviceCommandTypeNames.MaintenanceOn,
            new Dictionary<string, string>(),
            IdempotencyKey: "press-1");

        var first = await SendAsync(factory, request, Staff("Первый"));
        var repeat = await SendAsync(factory, request, Staff("Второй"));

        Assert.Equal(DeviceCommandStatus.Sent, first.Status);
        Assert.Equal(DeviceCommandStatus.Replayed, repeat.Status);
        Assert.Equal(first.Command!.CommandId, repeat.Command!.CommandId);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var device = await dbContext.Devices.SingleAsync(candidate => candidate.DeviceId == TestIds.DeviceId);
        Assert.Equal("Первый", device.MaintenanceByName);
        Assert.Equal(1, await dbContext.DeviceCommands.CountAsync());
    }

    [Fact]
    public async Task SendAsync_DeviceNotApproved_RefusesWithoutSendingOrTouchingMaintenance()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory, DeviceEnrollmentStateNames.Pending);

        var result = await SendAsync(
            factory,
            new CreateDeviceCommandRequest(DeviceCommandTypeNames.MaintenanceOn, new Dictionary<string, string>()),
            Staff("Техник"));

        Assert.Equal(DeviceCommandStatus.NotApproved, result.Status);
        Assert.Null(result.Code);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var device = await dbContext.Devices.SingleAsync(candidate => candidate.DeviceId == TestIds.DeviceId);
        Assert.Null(device.MaintenanceSinceUtc);
        Assert.Equal(0, await dbContext.DeviceCommands.CountAsync());
    }

    [Fact]
    public async Task SendAsync_UnknownType_IsBadRequestWithCode()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory, DeviceEnrollmentStateNames.Approved);

        var result = await SendAsync(
            factory,
            new CreateDeviceCommandRequest("lokc", new Dictionary<string, string>()),
            Staff("Техник"));

        Assert.Equal(DeviceCommandStatus.BadRequest, result.Status);
        Assert.Equal(DeviceCommandErrorCodeNames.UnknownType, result.Code);
    }

    private static async Task<DeviceCommandResult> SendAsync(
        PlatformApiFactory factory,
        CreateDeviceCommandRequest request,
        StaffContext staff)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var device = await dbContext.Devices.SingleAsync(candidate => candidate.DeviceId == TestIds.DeviceId);
        var service = scope.ServiceProvider.GetRequiredService<DeviceCommandService>();
        return await service.SendAsync(device, request, staff, CancellationToken.None);
    }

    private static StaffContext Staff(string displayName) =>
        new(Guid.NewGuid(), TestIds.OrganizationId, displayName, new HashSet<Guid> { TestIds.BranchId }, new HashSet<string>());

    private static async Task SeedDeviceAsync(PlatformApiFactory factory, string enrollmentState)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.Devices.Add(new DeviceEntity
        {
            DeviceId = TestIds.DeviceId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            MachineName = "PC-001",
            AgentVersion = "0.1.0",
            ShellVersion = "0.1.0",
            EnrollmentState = enrollmentState,
            EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
        });
        await dbContext.SaveChangesAsync();
    }
}
