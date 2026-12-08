using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Devices;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests;

public sealed class DeviceHeartbeatServicePersistenceTests
{
    [Fact]
    public async Task RecordHeartbeatAsync_PersistsLatestDeviceState()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var deviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f");
        var organizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08");
        var branchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2");

        await using (var db = new PlatformDbContext(options))
        {
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = deviceId,
                OrganizationId = organizationId,
                BranchId = branchId,
                MachineName = "PC-001",
                AgentVersion = "0.1.0",
                ShellVersion = "0.1.0",
                EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });

            await db.SaveChangesAsync();
        }

        await using (var db = new PlatformDbContext(options))
        {
            var hubContext = new CapturingHubContext();
            var service = CreateService(db, hubContext: hubContext);
            await service.RecordHeartbeatAsync(
                deviceId,
                new DeviceHeartbeatRequest(
                    OrganizationId: organizationId,
                    BranchId: branchId,
                    DeviceId: deviceId,
                    MachineName: "PC-001",
                    AgentVersion: "0.1.1",
                    ShellVersion: "0.1.2",
                    ObservedAtUtc: DateTimeOffset.Parse("2026-05-12T00:02:00Z"),
                    IsLocked: true,
                    ActiveSessionId: null,
                    ActiveSessionLeaseExpiresAtUtc: null,
                    ActiveSessionLeaseSequence: null),
                allowOperationalCommands: true,
                CancellationToken.None);

            Assert.Equal(DeviceHubGroups.Branch(branchId), hubContext.CapturedClients.LastGroupName);
            Assert.Equal(DeviceRealtimeEvents.DeviceStatusChanged, hubContext.CapturedClients.LastMethod);
        }

        await using (var db = new PlatformDbContext(options))
        {
            var device = await db.Devices.SingleAsync(candidate => candidate.DeviceId == deviceId);

            Assert.True(device.IsOnline);
            Assert.True(device.IsLocked);
            Assert.Equal("0.1.1", device.AgentVersion);
            Assert.Equal("0.1.2", device.ShellVersion);
            Assert.Equal(DateTimeOffset.Parse("2026-05-12T00:02:00Z"), device.LastHeartbeatAtUtc);
        }
    }

    // Без своей настройки у филиала агент получает общее окно (15 в CreateService), а не одну
    // минуту: так было, пока отсутствие настройки превращалось в ноль и упиралось в нижнюю границу.
    [Theory]
    [InlineData(45, 45)]
    [InlineData(null, 15)]
    public async Task RecordHeartbeatAsync_ReturnsEffectiveGraceMinutesOfTheBranch(int? branchOverride, int expected)
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var deviceId = Guid.NewGuid();
        var organizationId = Guid.NewGuid();
        var branchId = Guid.NewGuid();

        await using var db = new PlatformDbContext(options);
        db.Branches.Add(new BranchEntity
        {
            BranchId = branchId,
            OrganizationId = organizationId,
            Name = "Demo",
            GraceLeaseMinutes = branchOverride,
            CreatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
        });
        db.Devices.Add(new DeviceEntity
        {
            DeviceId = deviceId,
            OrganizationId = organizationId,
            BranchId = branchId,
            MachineName = "PC-001",
            AgentVersion = "0.1.0",
            ShellVersion = "0.1.0",
            EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
        });
        await db.SaveChangesAsync();

        var service = CreateService(db);
        var response = await service.RecordHeartbeatAsync(
            deviceId,
            new DeviceHeartbeatRequest(
                OrganizationId: organizationId,
                BranchId: branchId,
                DeviceId: deviceId,
                MachineName: "PC-001",
                AgentVersion: "0.1.0",
                ShellVersion: "0.1.0",
                ObservedAtUtc: DateTimeOffset.Parse("2026-05-12T00:02:00Z"),
                IsLocked: false,
                ActiveSessionId: null,
                ActiveSessionLeaseExpiresAtUtc: null,
                ActiveSessionLeaseSequence: null),
            allowOperationalCommands: true,
            CancellationToken.None);

        Assert.Equal(expected, response.EffectiveGraceMinutes);
    }

    [Fact]
    public async Task RecordHeartbeatAsync_ReturnsPendingCommandsForHeartbeatDevice()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var deviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f");
        var otherDeviceId = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
        var organizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08");
        var branchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2");
        var commandId = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

        await using (var db = new PlatformDbContext(options))
        {
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = deviceId,
                OrganizationId = organizationId,
                BranchId = branchId,
                MachineName = "PC-001",
                AgentVersion = "0.1.0",
                ShellVersion = "0.1.0",
                EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });
            db.DeviceCommands.Add(new DeviceCommandEntity
            {
                DeviceId = deviceId,
                CommandId = commandId,
                Type = "unlock",
                PayloadJson = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["sessionId"] = "session-001",
                    ["reason"] = "session-start"
                }),
                Status = "Pending",
                Message = null,
                CreatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:01:00Z"),
                UpdatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:01:00Z")
            });
            db.DeviceCommands.Add(new DeviceCommandEntity
            {
                DeviceId = otherDeviceId,
                CommandId = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
                Type = "lock",
                PayloadJson = "{}",
                Status = "Pending",
                Message = null,
                CreatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z"),
                UpdatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });

            await db.SaveChangesAsync();
        }

        await using (var db = new PlatformDbContext(options))
        {
            var service = CreateService(db);
            var response = await service.RecordHeartbeatAsync(
                deviceId,
                new DeviceHeartbeatRequest(
                    OrganizationId: organizationId,
                    BranchId: branchId,
                    DeviceId: deviceId,
                    MachineName: "PC-001",
                    AgentVersion: "0.1.1",
                    ShellVersion: "0.1.2",
                    ObservedAtUtc: DateTimeOffset.Parse("2026-05-12T00:02:00Z"),
                    IsLocked: true,
                    ActiveSessionId: null,
                    ActiveSessionLeaseExpiresAtUtc: null,
                    ActiveSessionLeaseSequence: null),
                allowOperationalCommands: true,
                CancellationToken.None);

            var command = Assert.Single(response.Commands);
            Assert.Equal(commandId, command.CommandId);
            Assert.Equal("unlock", command.Type);
            Assert.Equal("session-start", command.Payload["reason"]);
            // A device with commands pending gets the shortened cadence so the poll fallback drains fast.
            Assert.Equal(3, response.HeartbeatIntervalSeconds);
        }
    }

    [Fact]
    public async Task RecordHeartbeatAsync_IdleDevice_ReturnsDefaultInterval_PendingDevice_ReturnsActiveInterval()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var deviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f");
        var organizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08");
        var branchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2");
        var heartbeatOptions = new HeartbeatOptions { DefaultIntervalSeconds = 12, ActiveIntervalSeconds = 4 };

        await using (var db = new PlatformDbContext(options))
        {
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = deviceId,
                OrganizationId = organizationId,
                BranchId = branchId,
                MachineName = "PC-001",
                AgentVersion = "0.1.0",
                ShellVersion = "0.1.0",
                EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });
            await db.SaveChangesAsync();
        }

        DeviceHeartbeatRequest Beat() => new(
            OrganizationId: organizationId,
            BranchId: branchId,
            DeviceId: deviceId,
            MachineName: "PC-001",
            AgentVersion: "0.1.1",
            ShellVersion: "0.1.2",
            ObservedAtUtc: DateTimeOffset.Parse("2026-05-12T00:02:00Z"),
            IsLocked: true,
            ActiveSessionId: null,
            ActiveSessionLeaseExpiresAtUtc: null,
            ActiveSessionLeaseSequence: null);

        await using (var db = new PlatformDbContext(options))
        {
            var idle = await CreateService(db, heartbeatOptions: heartbeatOptions)
                .RecordHeartbeatAsync(deviceId, Beat(), allowOperationalCommands: true, CancellationToken.None);
            Assert.Empty(idle.Commands);
            Assert.Equal(12, idle.HeartbeatIntervalSeconds);
        }

        await using (var db = new PlatformDbContext(options))
        {
            db.DeviceCommands.Add(new DeviceCommandEntity
            {
                DeviceId = deviceId,
                CommandId = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
                Type = "lock",
                PayloadJson = "{}",
                Status = "Pending",
                Message = null,
                CreatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:01:00Z"),
                UpdatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:01:00Z")
            });
            await db.SaveChangesAsync();

            var pending = await CreateService(db, heartbeatOptions: heartbeatOptions)
                .RecordHeartbeatAsync(deviceId, Beat(), allowOperationalCommands: true, CancellationToken.None);
            Assert.NotEmpty(pending.Commands);
            Assert.Equal(4, pending.HeartbeatIntervalSeconds);
        }
    }

    [Fact]
    public async Task RecordHeartbeatAsync_EnqueuesPlannedSessionCommandsAndReturnsThem()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var deviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f");
        var organizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08");
        var branchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2");
        var sessionId = Guid.Parse("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");

        await using (var db = new PlatformDbContext(options))
        {
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = deviceId,
                OrganizationId = organizationId,
                BranchId = branchId,
                MachineName = "PC-001",
                AgentVersion = "0.1.0",
                ShellVersion = "0.1.0",
                EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
            });

            await db.SaveChangesAsync();
        }

        await using (var db = new PlatformDbContext(options))
        {
            var planner = new StaticHeartbeatSessionCommandPlanner(
                new HeartbeatSessionCommandPlan(
                    deviceId,
                    new CreateDeviceCommandRequest(
                        DeviceCommandTypeNames.Lock,
                        new Dictionary<string, string>
                        {
                            ["sessionId"] = sessionId.ToString("D"),
                            ["reason"] = "heartbeat-session-missing"
                        })));
            var service = CreateService(db, planner);

            var response = await service.RecordHeartbeatAsync(
                deviceId,
                new DeviceHeartbeatRequest(
                    OrganizationId: organizationId,
                    BranchId: branchId,
                    DeviceId: deviceId,
                    MachineName: "PC-001",
                    AgentVersion: "0.1.1",
                    ShellVersion: "0.1.2",
                    ObservedAtUtc: DateTimeOffset.Parse("2026-05-12T00:02:00Z"),
                    IsLocked: false,
                    ActiveSessionId: sessionId,
                    ActiveSessionLeaseExpiresAtUtc: DateTimeOffset.Parse("2026-05-12T00:03:00Z"),
                    ActiveSessionLeaseSequence: 1),
                allowOperationalCommands: true,
                CancellationToken.None);

            var command = Assert.Single(response.Commands);
            Assert.Equal(DeviceCommandTypeNames.Lock, command.Type);
            Assert.Equal(sessionId.ToString("D"), command.Payload["sessionId"]);
            Assert.Equal("heartbeat-session-missing", command.Payload["reason"]);
            Assert.Single(planner.Calls);

            var persisted = await db.DeviceCommands.SingleAsync();
            Assert.Equal(command.CommandId, persisted.CommandId);
            Assert.Equal("Pending", persisted.Status);
        }
    }

    private static DeviceHeartbeatService CreateService(
        PlatformDbContext dbContext,
        IHeartbeatSessionCommandPlanner? planner = null,
        CapturingHubContext? hubContext = null,
        HeartbeatOptions? heartbeatOptions = null)
    {
        hubContext ??= new CapturingHubContext();

        return new DeviceHeartbeatService(
            hubContext,
            dbContext,
            planner ?? new StaticHeartbeatSessionCommandPlanner(),
            new DeviceCommandDispatchService(
                hubContext,
                new EfDeviceCommandStore(dbContext),
                TimeProvider.System),
            Microsoft.Extensions.Options.Options.Create(new SessionLeaseOptions { LeaseMinutes = 15 }),
            Microsoft.Extensions.Options.Options.Create(heartbeatOptions ?? new HeartbeatOptions()),
            new EfSeatingCodeService(dbContext, TimeProvider.System),
            new EfDeviceBoundPlayerTokens(dbContext, TimeProvider.System),
            new CachedOrganizationFeatures(
                new Microsoft.Extensions.Caching.Memory.MemoryCache(new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions()),
                new EfOrganizationEntitlements(dbContext)),
            new PlayerSignInClaimService(
                dbContext,
                new OpaquePlatformPersonTokenService(dbContext, TimeProvider.System),
                new EfDeviceBoundPlayerTokens(dbContext, TimeProvider.System),
                TimeProvider.System),
            new AFK4.Platform.Api.Diagnostics.BranchDiagnosticsOptions(),
            TimeProvider.System);
    }

    private sealed class CapturingHubContext : IHubContext<DeviceHub>
    {
        public CapturingHubClients CapturedClients { get; } = new();

        public IHubClients Clients => CapturedClients;

        public IGroupManager Groups => throw new NotSupportedException();
    }

    private sealed class CapturingHubClients : IHubClients
    {
        private readonly IClientProxy proxy = new NoOpClientProxy();

        public string? LastGroupName { get; private set; }

        public string? LastMethod { get; private set; }

        public IClientProxy All => proxy;

        public IClientProxy AllExcept(IReadOnlyList<string> excludedConnectionIds) => throw new NotSupportedException();

        public IClientProxy Client(string connectionId) => throw new NotSupportedException();

        public IClientProxy Clients(IReadOnlyList<string> connectionIds) => throw new NotSupportedException();

        public IClientProxy Group(string groupName)
        {
            LastGroupName = groupName;
            return new RecordingClientProxy(this);
        }

        public IClientProxy GroupExcept(string groupName, IReadOnlyList<string> excludedConnectionIds) => throw new NotSupportedException();

        public IClientProxy Groups(IReadOnlyList<string> groupNames) => throw new NotSupportedException();

        public IClientProxy User(string userId) => throw new NotSupportedException();

        public IClientProxy Users(IReadOnlyList<string> userIds) => throw new NotSupportedException();

        public void RecordMethod(string method)
        {
            LastMethod = method;
        }
    }

    private sealed class NoOpClientProxy : IClientProxy
    {
        public Task SendCoreAsync(string method, object?[] args, CancellationToken cancellationToken = default)
        {
            return Task.CompletedTask;
        }
    }

    private sealed class RecordingClientProxy(CapturingHubClients clients) : IClientProxy
    {
        public Task SendCoreAsync(string method, object?[] args, CancellationToken cancellationToken = default)
        {
            clients.RecordMethod(method);
            return Task.CompletedTask;
        }
    }

    private sealed class StaticHeartbeatSessionCommandPlanner(
        params HeartbeatSessionCommandPlan[] plans) : IHeartbeatSessionCommandPlanner
    {
        public List<(Guid DeviceId, DeviceHeartbeatRequest Heartbeat)> Calls { get; } = [];

        public Task<IReadOnlyList<HeartbeatSessionCommandPlan>> PlanAsync(
            Guid deviceId,
            DeviceHeartbeatRequest heartbeat,
            CancellationToken cancellationToken)
        {
            Calls.Add((deviceId, heartbeat));

            return Task.FromResult<IReadOnlyList<HeartbeatSessionCommandPlan>>(plans);
        }

        public Task<IReadOnlyDictionary<string, string>> WithSessionLeaseAsync(
            Guid deviceId,
            IReadOnlyDictionary<string, string> payload,
            CancellationToken cancellationToken) => Task.FromResult(payload);
    }
}
