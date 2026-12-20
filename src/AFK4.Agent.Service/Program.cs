using AFK4.Agent.Service;
using AFK4.Agent.Service.Cleanup;
using AFK4.Agent.Service.Commands;
using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Games;
using AFK4.Agent.Service.LauncherSignIns;
using AFK4.Agent.Service.Logging;
using AFK4.Agent.Service.Network;
using AFK4.Agent.Service.Protection;
using AFK4.Agent.Service.Shell;
using AFK4.Agent.Service.Showcase;
using AFK4.Agent.Service.Uninstall;
using AFK4.Agent.Service.Updates;
using AFK4.Shared.Contracts.Net;
using Microsoft.Extensions.Hosting.WindowsServices;
using Microsoft.Extensions.Options;

// Удаление агента: установщик зовёт уборку и ждёт её, служба при этом не запускается.
if (OperatingSystem.IsWindows() && args.Contains(UninstallCleanup.Argument))
{
    Environment.ExitCode = UninstallCleanup.RunOnThisPc();
    return;
}

var builder = Host.CreateApplicationBuilder(args);

// Persistent file log (Information+) for field diagnostics — the service has no visible
// console and Event Log captures Warning+ only, so shell-launch decisions stay hidden.
builder.Logging.AddProvider(new FileLoggerProvider(FileLoggerProvider.DefaultLogPath));

// Bootstrap config the Setup Wizard wrote after enrollment. Read from a FILE (authoritative,
// added last so it overrides env vars): a service launched by the SCM inherits a stale
// environment block, so machine env vars written by the wizard are not visible until the next
// reboot — but the file is read fresh on every start. See FileBootstrapWriter.
// Права на папку данных — до первого чтения из неё (см. AgentDataFolder). Сбой не должен ронять
// службу киоска: причина уходит в журнал, агент работает дальше.
if (OperatingSystem.IsWindows())
{
    try
    {
        AgentDataFolder.ApplyRights(AgentDataFolder.Root);
    }
    catch (Exception rightsException)
    {
        Console.Error.WriteLine($"Failed to apply rights to '{AgentDataFolder.Root}': {rightsException.Message}");
    }
}

var agentConfigDirectory = Path.Combine(AgentDataFolder.Root, "Agent");

// Load into memory via a stream rather than AddJsonFile so an unreadable file (ACL denial,
// partial write) is swallowed here instead of throwing during host build — a kiosk Agent must
// not fail to start over a config-read error; it falls back to environment configuration.
void AddAgentConfigFile(string fileName)
{
    var path = Path.Combine(agentConfigDirectory, fileName);
    try
    {
        if (File.Exists(path))
        {
            builder.Configuration.AddJsonStream(new MemoryStream(File.ReadAllBytes(path)));
        }
    }
    catch (Exception readException)
    {
        Console.Error.WriteLine($"Failed to read agent config '{path}': {readException.Message}");
    }
}

AddAgentConfigFile("bootstrap.json");
// Учётка игрока киоска (спека оболочки, §6.1): мастер пишет её SID отдельным файлом, а «Снять
// киоск» просто удаляет его — настройка с ключом устройства при этом не переписывается.
AddAgentConfigFile("kiosk.json");

builder.Services.Configure<AgentOptions>(builder.Configuration.GetSection("Agent"));

// A kiosk Agent must stay alive: one background worker faulting (e.g. a transient auth error)
// must not tear down the whole host and with it the Player Shell supervision.
builder.Services.Configure<HostOptions>(hostOptions =>
    hostOptions.BackgroundServiceExceptionBehavior = BackgroundServiceExceptionBehavior.Ignore);

builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "AFK4.Agent.Service";
});
// Часы агента подтягиваются к часам платформы: аренда приходит абсолютным временем, а на игровом
// ПК часы врут регулярно. Один экземпляр на всех — время должно быть одно и то же и у проверки
// аренды, и у монитора льготы, и у экрана игрока.
builder.Services.AddSingleton(provider => new PlatformSyncedTimeProvider(
    TimeProvider.System,
    provider.GetRequiredService<IOptions<AgentOptions>>().Value.StateDirectory));
builder.Services.AddSingleton<TimeProvider>(provider => provider.GetRequiredService<PlatformSyncedTimeProvider>());
// Канал к платформе на плохой сети клуба: просим сжатие (Cloudflare отдаёт Brotli/gzip только тем,
// кто его заявил), HTTP/2 с откатом на 1.1, пинги живости для долгих соединений и пересоздание
// пула, чтобы смена адреса за Cloudflare не держала мёртвые соединения.
builder.Services.AddHttpClient("platform", client =>
    {
        // Явный предел вместо молчаливых 100 с: подвисшая платформа не держит сердцебиение и отчёты полторы минуты.
        client.Timeout = TimeSpan.FromSeconds(30);
        client.DefaultRequestVersion = System.Net.HttpVersion.Version20;
        client.DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower;
    })
    .ConfigurePrimaryHttpMessageHandler(() => ClubTls.Apply(new SocketsHttpHandler
    {
        AutomaticDecompression = System.Net.DecompressionMethods.All,
        ConnectTimeout = TimeSpan.FromSeconds(15),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        KeepAlivePingDelay = TimeSpan.FromSeconds(30),
        KeepAlivePingTimeout = TimeSpan.FromSeconds(15),
        KeepAlivePingPolicy = HttpKeepAlivePingPolicy.WithActiveRequests
    }));
// Остальные клиенты (обновления, обложки, кеш игр) тоже ходят через Cloudflare.
builder.Services.ConfigureHttpClientDefaults(client =>
    client.ConfigurePrimaryHttpMessageHandler(() => ClubTls.Apply(new SocketsHttpHandler())));
// Artifact downloads stream large MSIs: a whole-transfer timeout would abort slow but healthy
// downloads, so the client has none and the downloader bounds silence instead (UpdateDownloadStallTimeout).
builder.Services.AddHttpClient("updates", client => client.Timeout = Timeout.InfiniteTimeSpan);
builder.Services.AddSingleton<ISessionLeaseStore, FileSessionLeaseStore>();
builder.Services.AddSingleton<ICommandResultOutbox, FileCommandResultOutbox>();
builder.Services.AddSingleton<IDeviceCredentialStore, FileDeviceCredentialStore>();
builder.Services.AddSingleton<IAgentRuntimeStateStore, AgentRuntimeStateStore>();
builder.Services.AddSingleton<TrustedOfflineKeys>();
builder.Services.AddSingleton<OfflineLeaseWatermarks>();
// Свет пропал — сессия не пропала: агент замечает, что ПК был обесточен (docs/roadmap/power-outage-resume.md).
builder.Services.AddSingleton(provider => new AFK4.Agent.Service.Power.PowerLossTracker(
    provider.GetRequiredService<IOptions<AgentOptions>>().Value.StateDirectory));
// Кеш игр клуба: hosts ведёт одна служба, сердцебиение только сообщает ей адрес.
builder.Services.AddHttpClient(GameCacheService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(3));
builder.Services.AddSingleton(provider => new GameCacheService(
    provider.GetRequiredService<IHttpClientFactory>(), provider.GetRequiredService<ILogger<GameCacheService>>()));
builder.Services.AddHostedService(provider => provider.GetRequiredService<GameCacheService>());
// Встроенный кеш на ПК администратора: поднимается, только когда сервер назовёт этот ПК кешем филиала.
builder.Services.AddHttpClient(GameCacheServer.UpstreamClientName, client => client.Timeout = TimeSpan.FromMinutes(2));
builder.Services.AddSingleton(provider => new GameCacheServer(
    provider.GetRequiredService<IHttpClientFactory>(), provider.GetRequiredService<ILogger<GameCacheServer>>()));
builder.Services.AddHostedService(provider => provider.GetRequiredService<GameCacheServer>());
builder.Services.AddSingleton<SessionLeaseValidator>();
builder.Services.AddSingleton<IMachinePolicyStore, WindowsMachinePolicyStore>();
builder.Services.AddSingleton<IWorkstationLockController, WorkstationLockController>();
builder.Services.AddSingleton<ISessionEnforcementCoordinator, SessionEnforcementCoordinator>();
// Явная фабрика, а не сканирование конструкторов: у состояния есть и «в памяти» для тестов, и
// файловый — службе нужен файловый, иначе льгота не переживёт перезапуск.
builder.Services.AddSingleton<IOfflineGraceState>(provider =>
    new OfflineGraceState(provider.GetRequiredService<IOptions<AgentOptions>>()));
builder.Services.AddSingleton<OfflineLeaseExtender>();
builder.Services.AddSingleton<IGraceModeMonitor, GraceModeMonitor>();
builder.Services.AddSingleton<IProcessLauncher, ProcessLauncher>();
builder.Services.AddSingleton<IRunningProcessTerminator, RunningProcessTerminator>();
builder.Services.AddSingleton<IProcessPolicyEnforcer, ProcessPolicyEnforcer>();
builder.Services.AddSingleton<IPlayerShellProcessQuery, PlayerShellProcessQuery>();
builder.Services.AddSingleton<IPlayerShellProcessStarter, PlayerShellProcessStarter>();
builder.Services.AddSingleton<IPlayerShellLaunchContext, PlayerShellLaunchContext>();
builder.Services.AddSingleton<IPlayerShellUpdateGate, PlayerShellUpdateGate>();
builder.Services.AddSingleton<IPlayerShellProcessSupervisor, PlayerShellProcessSupervisor>();
builder.Services.AddSingleton<ShellWarningStore>();
builder.Services.AddSingleton(provider => new ShellHeartbeatSnapshot(
    provider.GetRequiredService<IOptions<AgentOptions>>().Value.StateDirectory));
builder.Services.AddSingleton<IShellStateSignal, ShellStateSignal>();
builder.Services.AddSingleton<IPlayerShellStateBuilder, PlayerShellStateBuilder>();
builder.Services.AddSingleton<IAssistanceRequestReporter, HttpAssistanceRequestReporter>();
builder.Services.AddSingleton<IPlayerSignInClient, HttpPlayerSignInClient>();
builder.Services.AddSingleton<PlayerSignIn>();
builder.Services.AddSingleton<IPlayerShellRequestHandler, PlayerShellRequestHandler>();
builder.Services.AddSingleton<ISessionReconciliationReporter, SessionReconciliationReporter>();
builder.Services.AddSingleton<MaintenanceMode>();
builder.Services.AddSingleton<IMachineRegistry, WindowsMachineRegistry>();
builder.Services.AddSingleton<IProtectionProfileStore, FileProtectionProfileStore>();
builder.Services.AddSingleton<IProtectionPlatformClient, HttpProtectionPlatformClient>();
builder.Services.AddSingleton<IProtectionEnforcer, ProtectionEnforcer>();
// Уборка после сессии (спека оболочки, §6.4): вне Windows её нечем делать.
if (OperatingSystem.IsWindows())
{
    builder.Services.AddSingleton<IPlayerSessionHost, WindowsPlayerSessionHost>();
}
else
{
    builder.Services.AddSingleton<IPlayerSessionHost, UnsupportedPlayerSessionHost>();
}

// Что игрок запустил из библиотеки: «Мои приложения» и уборка в конце сессии.
builder.Services.AddSingleton<LaunchedApps>();
// Вход игрока в Steam — за его аккаунтом: снимается до уборки, возвращается в начале его сессии
// (docs/design/2026-12-20-player-shell-journey.md, §3). Потом — действие после сессии (§4).
builder.Services.AddSingleton<ILauncherSignInClient, HttpLauncherSignInClient>();
builder.Services.AddSingleton<LauncherSignInService>();
builder.Services.AddSingleton<ILauncherSignInHandoff>(services => services.GetRequiredService<LauncherSignInService>());
builder.Services.AddSingleton<AFK4.Agent.Service.Power.IAfterSessionAction, AFK4.Agent.Service.Power.AfterSessionRestart>();
builder.Services.AddSingleton<ISessionCleanup, SessionCleanup>();

// Библиотека игр филиала (спека оболочки, §6.6): список, лаунчеры этого ПК и обложки.
builder.Services.AddHttpClient("covers", client => client.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<IGameLibraryStore, FileGameLibraryStore>();
builder.Services.AddSingleton<IGameLibraryClient, HttpGameLibraryClient>();
builder.Services.AddSingleton<ICoverCache>(services => new FileCoverCache(
    services.GetRequiredService<IHttpClientFactory>(),
    services.GetRequiredService<ILogger<FileCoverCache>>()));
builder.Services.AddSingleton<IGameLauncherLocator, WindowsGameLauncherLocator>();
builder.Services.AddSingleton<GameLibraryService>();
builder.Services.AddSingleton<ILauncherCatalog>(services => services.GetRequiredService<GameLibraryService>());

// Витрина свободного ПК (спека оболочки, §5.7): опрос по ETag, карточки и картинки на диске.
builder.Services.AddSingleton<IShowcaseStore, FileShowcaseStore>();
builder.Services.AddSingleton<IShowcaseClient, HttpShowcaseClient>();
builder.Services.AddSingleton<IShowcaseImageCache>(services => new FileShowcaseImageCache(
    services.GetRequiredService<IHttpClientFactory>(),
    services.GetRequiredService<ILogger<FileShowcaseImageCache>>()));
builder.Services.AddSingleton<ShowcaseService>();
builder.Services.AddSingleton<IShowcaseSource>(services => services.GetRequiredService<ShowcaseService>());
builder.Services.AddSingleton<IShowcaseImpressionStore, FileShowcaseImpressionStore>();
builder.Services.AddSingleton<IShowcaseImpressionClient, HttpShowcaseImpressionClient>();
builder.Services.AddSingleton<IShowcaseImpressions, ShowcaseImpressions>();
builder.Services.AddSingleton<SessionAutostart>();

// Опись железа ПК (P9): реестр и системные вызовы, без WMI.
if (OperatingSystem.IsWindows())
{
    builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.IHardwareSnapshotCollector, AFK4.Agent.Service.Hardware.WindowsHardwareSnapshotCollector>();
    // Здоровье ПК: WMI, NVML, системные вызовы — без драйвера ядра (docs/operations/pc-health.md).
    builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.IHealthCollector, AFK4.Agent.Service.Hardware.WindowsHealthCollector>();
}
else
{
    builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.IHardwareSnapshotCollector, AFK4.Agent.Service.Hardware.UnsupportedHardwareSnapshotCollector>();
    builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.IHealthCollector, AFK4.Agent.Service.Hardware.UnsupportedHealthCollector>();
}

builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.HardwareReporter>();
builder.Services.AddSingleton<AFK4.Agent.Service.Hardware.HealthReporter>();

// Выключение свободного ПК после простоя (настройки ПК клуба).
builder.Services.AddSingleton<AFK4.Agent.Service.Power.PlayerPresence>();
builder.Services.AddSingleton<AFK4.Agent.Service.Power.IdleShutdownMonitor>();
builder.Services.AddSingleton<IMaintenanceDesktop, MaintenanceDesktop>();
builder.Services.AddSingleton<IMaintenanceReturnClient, HttpMaintenanceReturnClient>();
builder.Services.AddSingleton<MaintenanceReturn>();
builder.Services.AddSingleton<IMachinePowerController, WindowsMachinePowerController>();
builder.Services.AddSingleton<IWakeOnLanSender, UdpWakeOnLanSender>();
builder.Services.AddSingleton<INetworkIdentityProvider, SystemNetworkIdentityProvider>();
builder.Services.AddSingleton<ShellHostChannel>();
builder.Services.AddSingleton<MachineCommandHandler>();
builder.Services.AddSingleton<IDeviceCommandHandler, DefaultDeviceCommandHandler>();
builder.Services.AddSingleton<IDeviceRealtimeClient, DeviceRealtimeClient>();
builder.Services.AddSingleton<IInstalledAppInventoryCollector, WindowsInstalledAppInventoryCollector>();
builder.Services.AddSingleton<IInstalledAppReporter, HttpInstalledAppReporter>();
builder.Services.AddSingleton<IAgentUpdateClient, HttpAgentUpdateClient>();
builder.Services.AddSingleton<IAgentComponentVersionProvider, AgentComponentVersionProvider>();
builder.Services.AddSingleton<IUpdateArtifactDownloader, HttpUpdateArtifactDownloader>();
builder.Services.AddSingleton<IUpdatePackageVerifier, Sha256UpdatePackageVerifier>();
builder.Services.AddSingleton<IUpdateInstallStateStore, FileUpdateInstallStateStore>();
builder.Services.AddSingleton<IUpdateAttemptLedger, FileUpdateAttemptLedger>();
builder.Services.AddSingleton<GuestSeatUpdateGuard>();
builder.Services.AddSingleton<IUpdateInstallExecutor, ExternalProcessUpdateInstaller>();
builder.Services.AddSingleton<IUpdateRollbackExecutor, ExternalProcessUpdateRollbackExecutor>();
builder.Services.AddSingleton<IAgentRestartScheduler, ExternalProcessAgentRestartScheduler>();
builder.Services.AddSingleton<IUpdateInstaller, SafeUpdateInstaller>();
builder.Services.AddSingleton<IAgentUpdateCoordinator, AgentUpdateCoordinator>();
builder.Services.AddSingleton<AFK4.Agent.Service.Updates.Delta.UpdateManifestClient>();
builder.Services.AddSingleton<AFK4.Agent.Service.Updates.Delta.UpdateBlobFetcher>();
builder.Services.AddSingleton<AFK4.Agent.Service.Updates.Delta.IUpdateRootResolver, AFK4.Agent.Service.Updates.Delta.OptionsUpdateRootResolver>();
builder.Services.AddSingleton<AFK4.Agent.Service.Updates.Delta.IMachineEnvironment, AFK4.Agent.Service.Updates.Delta.WindowsMachineEnvironment>();
builder.Services.AddSingleton<AFK4.Agent.Service.Updates.Delta.UpdateDeltaInstaller>();
builder.Services.AddSingleton<IUpdateRecoveryService, UpdateRecoveryService>();
builder.Services.AddSingleton<IOrganizationAdminUpdateCoordinatorClient, NamedPipeOrganizationAdminUpdateCoordinatorClient>();
builder.Services.AddSingleton<IOrganizationAdminUpdateReadiness, OrganizationAdminUpdateReadiness>();
builder.Services.AddSingleton<IOrganizationAdminProcessLauncher, OrganizationAdminProcessLauncher>();
builder.Services.AddHostedService<Worker>();
builder.Services.AddHostedService<AgentUpdateWorker>();
builder.Services.AddHostedService<ShellPipeServer>();
builder.Services.AddSingleton<OfflineSeatCommands>();
builder.Services.AddHostedService<OfflineLanListener>();

var host = builder.Build();
host.Run();
