using AFK4.Platform.Api;
using System.Buffers;
using System.Globalization;
using System.Text.Json.Serialization.Metadata;
using Microsoft.Extensions.Options;
using AFK4.Platform.Api.AntiFraud;
using AFK4.Platform.Api.Payments.Eskhata;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Branches;
using AFK4.Platform.Api.Common;
using AFK4.Platform.Api.Configuration;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Dashboard;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.FloorMap;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Install;
using AFK4.Platform.Api.Inventory;
using AFK4.Platform.Api.Media;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Notifications.Telegram;
using AFK4.Platform.Api.Outbox;
using AFK4.Platform.Api.Payments;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Platform.Announcements;
using AFK4.Platform.Api.Platform.Offboarding;
using AFK4.Platform.Api.Platform.Billing;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Platform.Health;
using AFK4.Platform.Api.Platform.Http;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Shop;
using AFK4.Platform.Api.Platform.Identity;
using AFK4.Platform.Api.Platform.Support;
using AFK4.Platform.Api.Platform.Pulse;
using AFK4.Platform.Api.Platform.Tenancy;
using AFK4.Platform.Api.Pos;
using AFK4.Platform.Api.Receipts;
using AFK4.Platform.Api.Reports;
using AFK4.Platform.Api.Reservations;
using AFK4.Platform.Api.Players;
using AFK4.Platform.Api.Search;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Shifts;
using AFK4.Platform.Api.Security;
using AFK4.Platform.Api.Tenancy;
using AFK4.Platform.Api.Updates;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.News;
using AFK4.Platform.Api.Friends;
using AFK4.Platform.Api.Tournaments;
using Microsoft.EntityFrameworkCore;
using System.Threading.RateLimiting;
using AFK4.Platform.Api.Endpoints;
using AFK4.Shared.Contracts.Notifications;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

const string OperatorWebCorsPolicyName = "operator-web";
const string PlatformWebCorsPolicyName = "platform-control";
const string CombinedWebCorsPolicyName = "afk4-web";

var builder = WebApplication.CreateBuilder(args);

// Журнал — одна строка на запись, время в UTC, с областью запроса: TraceId в каждой строке
// связывает все записи одного запроса, и сбой у клуба можно проследить от входа до ответа.
// Раньше строки шли многострочными блоками без области, и строки соседних запросов перемешивались.
builder.Logging.AddSimpleConsole(options =>
{
    options.SingleLine = true;
    options.IncludeScopes = true;
    options.UseUtcTimestamp = true;
    options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ ";
});

// Каналы клубов теряют пакеты пачками: клиент считается пропавшим после 60 с тишины, а не 30.
// Клиенты (агент и Панель) шлют пинг каждые 15 с, так что запас — четыре пропущенных пинга.
builder.Services.AddSignalR(options => options.ClientTimeoutInterval = TimeSpan.FromSeconds(60));

// Адреса разработчика подставляются везде, кроме прода; см. CorsOrigins.
var allowDeveloperCorsOrigins = !builder.Environment.IsProduction();

string[] ResolveCorsOrigins(string configurationKey, string[] developerDefaults) =>
    CorsOrigins.Resolve(
        builder.Configuration,
        configurationKey,
        developerDefaults,
        allowDeveloperCorsOrigins);

var organizationAdminBrowserOrigins = ResolveCorsOrigins(
    "Cors:OperatorWebOrigins",
    [
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "http://localhost:4174",
        "http://127.0.0.1:4174"
    ]);

var platformBrowserOrigins = ResolveCorsOrigins(
    "Cors:PlatformWebOrigins",
    [
        "https://platform.afk4.local",
        "http://localhost:5175",
        "http://127.0.0.1:5175",
        "http://localhost:4175",
        "http://127.0.0.1:4175"
    ]);

// Страницы собственных приложений пускаются всегда, и в проде тоже: см. CorsOrigins.WithNativeApp.
// Раньше они стояли в адресах разработчика, и в Production Панель и экран игрока получили бы
// отказ CORS на каждом запросе — на стенде (Staging) этого не видно.
var organizationAdminWebOrigins = CorsOrigins.WithNativeApp(organizationAdminBrowserOrigins, CorsOrigins.OrganizationAdminApp);
var platformWebOrigins = CorsOrigins.WithNativeApp(platformBrowserOrigins, CorsOrigins.PlayerShellApp);

var combinedWebOrigins = organizationAdminWebOrigins
    .Concat(platformWebOrigins)
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .ToArray();

var publicSiteOrigins = builder.Environment.IsDevelopment()
    ? new[] { "https://afk4.net", "https://www.afk4.net", "http://localhost:8765" }
    : new[] { "https://afk4.net", "https://www.afk4.net" };

builder.Services.AddCors(options =>
{
    options.AddPolicy(
        OperatorWebCorsPolicyName,
        policy => policy
            .WithOrigins(organizationAdminWebOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials());
    options.AddPolicy(
        PlatformWebCorsPolicyName,
        policy => policy
            .WithOrigins(platformWebOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials());
    options.AddPolicy(
        CombinedWebCorsPolicyName,
        policy => policy
            .WithOrigins(combinedWebOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials());
    // Форма связи публичного сайта: только его адреса, только POST, без cookie.
    options.AddPolicy(
        ContactEndpoints.CorsPolicyName,
        policy => policy
            .WithOrigins(publicSiteOrigins)
            .WithMethods("POST")
            .WithHeaders("Content-Type"));
    // Страница клуба на сайте (afk4.net/clubs/…) читает каталог и отзывы из браузера: те же адреса
    // сайта, только GET, без cookie. Висит лишь на этих двух ручках, остальное API сайту закрыто.
    options.AddPolicy(
        PublicClubDirectory.SiteReadCorsPolicyName,
        policy => policy
            .WithOrigins(publicSiteOrigins)
            .WithMethods("GET"));
});
builder.Services.AddDbContext<PlatformDbContext>(options =>
{
    // Запасная строка — только для разработки: вне неё пустую настройку останавливает StartupSettingsCheck.
    var connectionString = builder.Configuration.GetConnectionString("PlatformDatabase")
        ?? "Host=localhost;Port=5432;Database=afk4_dev;Username=postgres";

    options.UseNpgsql(connectionString);
});
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<ServerErrorCounter>();
// Негодный запрос (не тот тип, null в обязательном поле) отвечает тем же телом с traceId, что и любой отказ.
builder.Services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.RespectNullableAnnotations = true;
    options.SerializerOptions.TypeInfoResolver =
        (options.SerializerOptions.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver())
        .WithAddedModifier(RequestNullability.Apply);
});
builder.Services.AddScoped<IDeviceCredentialValidator, EfDeviceCredentialValidator>();
builder.Services.AddScoped<EfSeatingCodeService>();
builder.Services.AddScoped<DevicePlayerSignInService>();
builder.Services.AddScoped<SeatingCodeAttemptGuard>();
builder.Services.AddScoped<PlayerSignInClaimService>();
builder.Services.AddScoped<EfDeviceCredentialLifecycleService>();
builder.Services.AddScoped<IDeviceCommandStore, EfDeviceCommandStore>();
builder.Services.AddSingleton<InMemoryDeviceConnectionRegistry>();
builder.Services.AddScoped<IDeviceCommandDispatchService, DeviceCommandDispatchService>();
builder.Services.AddScoped<DeviceCommandService>();
builder.Services.AddScoped<DeviceSeatAssignmentService>();
builder.Services.AddScoped<DeviceSessionReconciliationService>();
builder.Services.AddScoped<PlayerTopUpIntentService>();
builder.Services.AddScoped<DeviceHeartbeatService>();
builder.Services.AddScoped<EfFloorMapReadService>();
builder.Services.AddScoped<EfSessionTimelineReadService>();
builder.Services.AddScoped<IStaffTokenService, OpaqueStaffTokenService>();
builder.Services.AddScoped<EfPlatformPinService>();
builder.Services.AddScoped<PlayerContextAccessor>();
builder.Services.AddScoped<OpaquePlatformPersonTokenService>();
builder.Services.AddScoped<EfDeviceBoundPlayerTokens>();
builder.Services.AddScoped<PlatformPersonContextAccessor>();
builder.Services.AddScoped<EfPlayerClubAccountResolver>();
builder.Services.AddScoped<EfPlayerClubMembershipService>();
builder.Services.AddScoped<PasswordHashingStaffCredentialService>();
builder.Services.AddScoped<IStaffContextAccessor, StaffContextAccessor>();
builder.Services.AddScoped<StaffAuthorizationService>();
builder.Services.AddScoped<IPlatformRolePermissionResolver, EfPlatformRolePermissionResolver>();
builder.Services.AddScoped<OpaquePlatformAdminTokenService>();
builder.Services.AddScoped<PasswordHashingPlatformAdminCredentialService>();
builder.Services.AddScoped<PlatformAdminTwoFactorService>();
builder.Services.AddScoped<PlatformAdminContextAccessor>();
builder.Services.AddScoped<PlatformAdminAuthorizationService>();
builder.Services.AddScoped<PlatformAdminDirectoryService>();
builder.Services.AddScoped<PlatformRoleService>();
builder.Services.AddScoped<PlatformAnnouncementService>();
builder.Services.AddScoped<AnnouncementFeedService>();
builder.Services.AddScoped<OrganizationPurgeService>();
builder.Services.AddScoped<OrganizationExportService>();
builder.Services.AddScoped<PlatformSupportAccessGrantService>();
builder.Services.AddScoped<PlatformSupportContextAccessor>();
builder.Services.Configure<SupportAccessOptions>(
    builder.Configuration.GetSection(SupportAccessOptions.SectionName));
builder.Services.Configure<PlatformAdminBootstrapOptions>(
    builder.Configuration.GetSection(PlatformAdminBootstrapOptions.ConfigurationSection));
// Must run before PlatformAdminBootstrapHostedService: hosted services start in registration
// order, and bootstrap now validates configured roles against this seed's rows via
// IPlatformRolePermissionResolver instead of the removed static catalog.
builder.Services.AddHostedService<PlatformRoleSeedHostedService>();
builder.Services.AddHostedService<PlatformAdminBootstrapHostedService>();
builder.Services.Configure<PlatformOrganizationOptions>(
    builder.Configuration.GetSection(PlatformOrganizationOptions.ConfigurationSection));
builder.Services.Configure<PublicClubDirectoryOptions>(
    builder.Configuration.GetSection(PublicClubDirectoryOptions.ConfigurationSection));
builder.Services.Configure<OrganizationAdminCompatibilityOptions>(
    builder.Configuration.GetSection(OrganizationAdminCompatibilityOptions.SectionName));
builder.Services.AddSingleton<RandomOrganizationOwnerInviteCodeGenerator>();
builder.Services.Configure<InstallOptions>(
    builder.Configuration.GetSection(InstallOptions.SectionName));
builder.Services.AddScoped<EfInstallService>();
builder.Services.AddScoped<EfInstallCodeService>();
builder.Services.AddScoped<AFK4.Platform.Api.Showcase.DeviceShowcase>();
builder.Services.AddScoped<AFK4.Platform.Api.Tips.VisitTips>();
builder.Services.AddScoped<AFK4.Platform.Api.Players.GuestImport>();
builder.Services.AddSingleton<InMemoryInstallRequestThrottle>();
builder.Services.AddScoped<EfPlatformOrganizationService>();
builder.Services.AddScoped<EfPlatformSupportNoteService>();
builder.Services.AddScoped<EfPlatformIdempotencyStore>();
builder.Services.AddScoped<EfPlatformOrganizationHealthService>();
builder.Services.Configure<PlatformPulseOptions>(
    builder.Configuration.GetSection(PlatformPulseOptions.SectionName));
builder.Services.AddScoped<EfPlatformPulseService>();
builder.Services.AddScoped<EfPlanCatalogService>();
builder.Services.AddScoped<EfOrganizationSubscriptionService>();
builder.Services.AddScoped<IOrganizationOwnerResolver, EfOrganizationOwnerResolver>();
builder.Services.AddScoped<IInvoiceNotifier, EfInvoiceNotifier>();
builder.Services.AddScoped<IInvoiceGenerationRunner, EfInvoiceGenerationRunner>();
builder.Services.AddScoped<EfDunningRunner>();
builder.Services.AddScoped<ClubPlans>();
builder.Services.AddScoped<EfInvoiceService>();
builder.Services.AddScoped<EfDebtOverviewService>();
builder.Services.Configure<BillingOptions>(builder.Configuration.GetSection(BillingOptions.ConfigurationSection));
builder.Services.AddHostedService<BillingPlanSeedHostedService>();
builder.Services.AddHostedService<FeatureCatalogSeedHostedService>();
builder.Services.AddScoped<IJobRunRecorder, EfJobRunRecorder>();
builder.Services.AddScoped<EfPlatformIncidentService>();
builder.Services.Configure<PlatformAlertOptions>(
    builder.Configuration.GetSection(PlatformAlertOptions.ConfigurationSection));
builder.Services.AddScoped<PlatformAlertNotifier>();
builder.Services.AddHostedService<InvoiceGenerationHostedService>();
builder.Services.Configure<NotificationOptions>(
    builder.Configuration.GetSection(NotificationOptions.ConfigurationSection));
builder.Services.AddSingleton<NotificationRenderer>();
builder.Services.AddSingleton<EmbeddedTemplateProvider>(provider =>
    new EmbeddedTemplateProvider(provider.GetRequiredService<IOptions<NotificationOptions>>().Value.DefaultLocale));
builder.Services.AddSingleton<ISmtpTransport, MailKitSmtpTransport>();
builder.Services.AddSingleton<INotificationChannel, SmtpEmailChannel>();
builder.Services.Configure<SmsOptions>(
    builder.Configuration.GetSection(SmsOptions.SectionName));
builder.Services.AddHttpClient(SmsClientRegistration.HttpClientName, (provider, http) =>
{
    var smsOptions = provider.GetRequiredService<IOptions<SmsOptions>>().Value;
    if (!string.IsNullOrWhiteSpace(smsOptions.BaseUrl))
    {
        http.BaseAddress = new Uri(smsOptions.BaseUrl);
    }

    http.Timeout = TimeSpan.FromSeconds(smsOptions.TimeoutSeconds);
});
builder.Services.AddSingleton<ISmsTransport>(provider =>
{
    var smsOptions = provider.GetRequiredService<IOptions<SmsOptions>>().Value;
    var factory = provider.GetRequiredService<IHttpClientFactory>();
    return new PayomSmsTransport(
        factory.CreateClient(SmsClientRegistration.HttpClientName),
        smsOptions.ApiToken,
        smsOptions.SenderName);
});
builder.Services.AddSingleton<INotificationChannel, SmsChannel>();
builder.Services.Configure<TelegramOptions>(
    builder.Configuration.GetSection(TelegramOptions.SectionName));
builder.Services.Configure<ContactOptions>(
    builder.Configuration.GetSection(ContactOptions.SectionName));
// Токен бота стоит в пути запроса Bot API — журнал запросов фабрики записал бы его в лог.
builder.Services.AddHttpClient(TelegramClientRegistration.HttpClientName, (provider, http) =>
        http.Timeout = TimeSpan.FromSeconds(provider.GetRequiredService<IOptions<TelegramOptions>>().Value.TimeoutSeconds))
    .RemoveAllLoggers();
builder.Services.AddSingleton<ITelegramBotApi, TelegramBotApi>();
builder.Services.AddSingleton<INotificationChannel, TelegramChannel>();
builder.Services.AddScoped<TelegramLinks>();
builder.Services.AddScoped<TelegramBotDialog>();
builder.Services.AddScoped<TelegramReports>();
builder.Services.AddHostedService<TelegramUpdatesJob>();
builder.Services.AddScoped<AFK4.Platform.Api.Devices.PcSchedule>();
builder.Services.AddHostedService<AFK4.Platform.Api.Devices.PcScheduleHostedService>();
builder.Services.AddScoped<AFK4.Platform.Api.Devices.DeviceOfflineAlerts>();
builder.Services.AddHostedService<AFK4.Platform.Api.Devices.DeviceOfflineAlertsHostedService>();
builder.Services.Configure<PushOptions>(
    builder.Configuration.GetSection(PushOptions.SectionName));
builder.Services.AddHttpClient(PushClientRegistration.HttpClientName, (provider, http) =>
{
    http.Timeout = TimeSpan.FromSeconds(
        provider.GetRequiredService<IOptions<PushOptions>>().Value.TimeoutSeconds);
});
builder.Services.AddSingleton<IPushTransport>(provider => new FcmPushTransport(
    provider.GetRequiredService<IHttpClientFactory>().CreateClient(PushClientRegistration.HttpClientName),
    provider.GetRequiredService<IOptions<PushOptions>>().Value,
    provider.GetRequiredService<TimeProvider>()));
// Устройства читаются из базы, поэтому канал — scoped, в отличие от почты и SMS.
builder.Services.AddScoped<IPlayerDeviceStore, EfPlayerDeviceStore>();
builder.Services.AddScoped<INotificationChannel, PushChannel>();
builder.Services.AddScoped<PlayerPushNotifier>();
builder.Services.AddScoped<PlayerReminderRunner>();
builder.Services.AddHostedService<PlayerReminderHostedService>();
builder.Services.AddScoped<BirthdayGiftRunner>();
builder.Services.AddHostedService<BirthdayGiftHostedService>();
builder.Services.AddScoped<EfNotificationOutbox>();
builder.Services.AddScoped<EfNotificationPreferenceService>();
builder.Services.AddScoped<NotificationDispatchRunner>();
builder.Services.AddScoped<INotificationService, NotificationService>();
builder.Services.AddScoped<EfStaffPasswordResetService>();
builder.Services.Configure<PhoneOtpOptions>(
    builder.Configuration.GetSection(PhoneOtpOptions.SectionName));
builder.Services.AddSingleton<Sha256PhoneOtpHasher>();
builder.Services.AddSingleton<IPhoneOtpGenerator, RandomPhoneOtpGenerator>();
builder.Services.AddScoped<EfStaffPhoneVerificationService>();
builder.Services.AddScoped<PhoneKeyedOtpStore>();
builder.Services.AddScoped<EfPlatformRegistrationService>();
builder.Services.AddScoped<PersonCodeSms>();
builder.Services.Configure<PhoneChangeOptions>(
    builder.Configuration.GetSection(PhoneChangeOptions.SectionName));
builder.Services.AddScoped<PersonPhoneChangeService>();
builder.Services.AddScoped<EfStaffPhonePasswordResetService>();
builder.Services.AddScoped<EfStaffInviteService>();
builder.Services.AddScoped<IDailySummaryRunner, EfDailySummaryRunner>();
builder.Services.AddScoped<IScheduledReportRunner, EfScheduledReportRunner>();
builder.Services.Configure<OutboxOptions>(builder.Configuration.GetSection(OutboxOptions.ConfigurationSection));
builder.Services.AddScoped<EfBillingOutbox>();
builder.Services.AddScoped<IOutboxMessageHandler, SessionCheckoutOutboxHandler>();
builder.Services.AddScoped<OutboxDispatchRunner>();
builder.Services.AddHostedService<OutboxDispatcher>();
builder.Services.AddHostedService<NotificationDispatcher>();
builder.Services.AddHostedService<DailySummaryHostedService>();
builder.Services.AddHostedService<AutoProtectionHostedService>();
builder.Services.AddHostedService<ReservationNoShowHostedService>();
builder.Services.AddHostedService<ReservationRequestExpiryHostedService>();
builder.Services.AddHostedService<DeviceMaintenanceExpiryHostedService>();
builder.Services.AddHostedService<ReputationSnapshotHostedService>();
builder.Services.AddHostedService<ScheduledReportHostedService>();
builder.Services.Configure<PlatformHealthOptions>(
    builder.Configuration.GetSection(PlatformHealthOptions.ConfigurationSection));
builder.Services.AddSingleton<PlatformJobIntervalCatalog>();
builder.Services.AddHostedService<PlatformHealthWatchJob>();
builder.Services.Configure<PlatformAnalyticsOptions>(
    builder.Configuration.GetSection(PlatformAnalyticsOptions.ConfigurationSection));
builder.Services.AddScoped<EfSubscriptionSnapshotRunner>();
builder.Services.AddHostedService<SubscriptionSnapshotJob>();
builder.Services.AddScoped<EfBranchSnapshotRunner>();
builder.Services.AddHostedService<BranchSnapshotJob>();
builder.Services.AddScoped<EfPlatformHealthOverviewService>();
builder.Services.AddScoped<EfPlatformAnalyticsService>();
builder.Services.AddScoped<EfBranchDynamicsService>();
builder.Services.AddScoped<EfOperatorConnectionResolver>();
builder.Services.AddScoped<EfOrganizationStatusGuard>();
builder.Services.AddScoped<EfPlanLimitGuard>();
builder.Services.AddScoped<IOrganizationEntitlements, EfOrganizationEntitlements>();
builder.Services.AddMemoryCache();
builder.Services.AddScoped<CachedOrganizationFeatures>();
builder.Services.AddScoped<BranchResolver>();
builder.Services.AddScoped<IAuditRecordStager, AuditRecordStager>();
builder.Services.AddScoped<IAuditRecordWriter, AuditRecordWriter>();
builder.Services.AddScoped<EfAuditSearchService>();
builder.Services.AddSingleton(new BranchDiagnosticsOptions());
builder.Services.AddScoped<EfBranchDiagnosticsService>();
builder.Services.AddScoped<EfShiftDiscrepancyNotifier>();
builder.Services.AddScoped<EfShiftService>();
builder.Services.AddScoped<IOpenShiftResolver>(provider => provider.GetRequiredService<EfShiftService>());
builder.Services.AddScoped<ILowStockNotifier, EfLowStockNotifier>();
builder.Services.AddScoped<IInventoryService, EfInventoryService>();
builder.Services.AddScoped<IInventoryCostService, EfInventoryCostService>();
builder.Services.AddScoped<IPosSettlementService, EfPosSettlementService>();
builder.Services.AddScoped<IPosService, EfPosService>();
builder.Services.AddScoped<IShopPosSettlementService, EfShopPosSettlementService>();
builder.Services.AddScoped<AFK4.Platform.Api.Commerce.IShopCommerceCoordinator, AFK4.Platform.Api.Commerce.EfShopCommerceCoordinator>();
builder.Services.AddScoped<IReceiptNumberGenerator, ReceiptNumberGenerator>();
builder.Services.AddScoped<IReportService, EfReportService>();
builder.Services.AddScoped<OrganizationAdminReportService>();
builder.Services.AddScoped<EfReportScheduleService>();
builder.Services.AddScoped<EfOperatorDashboardService>();
builder.Services.AddScoped<EfBranchBookingSettingsService>();
builder.Services.AddScoped<EfReservationService>();
builder.Services.AddScoped<IReservationSessionCoordinator, EfReservationSessionCoordinator>();
builder.Services.Configure<SessionLeaseOptions>(builder.Configuration.GetSection("Sessions"));
builder.Services.Configure<HeartbeatOptions>(builder.Configuration.GetSection(HeartbeatOptions.ConfigurationSection));
builder.Services.AddScoped<ISessionLeaseSigner, EcdsaSessionLeaseSigner>();
builder.Services.AddScoped<IHeartbeatSessionCommandPlanner, EfHeartbeatSessionCommandPlanner>();
builder.Services.AddScoped<ISessionLifecycleNotifier, SignalRSessionLifecycleNotifier>();
builder.Services.AddScoped<IReservationChangeNotifier, SignalRReservationChangeNotifier>();
builder.Services.AddScoped<IShopOrderWorkflow, EfShopOrderWorkflow>();
builder.Services.AddScoped<IShopOrderNotifier, SignalRShopOrderNotifier>();
builder.Services.AddScoped<ISessionStartWorkflow, EfSessionStartWorkflow>();
builder.Services.AddScoped<ISessionCommandService, EfSessionCommandService>();
builder.Services.AddScoped<AFK4.Platform.Api.Devices.PowerOutage>();
builder.Services.AddScoped<EfSessionCheckoutService>();
builder.Services.AddSingleton(new AutoProtectionOptions());
builder.Services.AddSingleton(new ReservationNoShowOptions());
builder.Services.AddScoped<ReservationNoShowRunner>();
builder.Services.AddSingleton(new ReservationRequestExpiryOptions());
builder.Services.AddScoped<ReservationRequestExpiryRunner>();
builder.Services.AddSingleton(new DeviceMaintenanceExpiryOptions());
builder.Services.AddScoped<DeviceMaintenanceExpiryRunner>();
builder.Services.AddSingleton(new ReputationSnapshotOptions());
builder.Services.AddScoped<ReputationSnapshotRunner>();
builder.Services.AddScoped<EfPlayerReputationService>();
builder.Services.AddScoped<AutoProtectionRunner>();
builder.Services.AddScoped<EfSessionCommandResultProcessor>();
builder.Services.AddScoped<EfBillingCommandService>();
builder.Services.AddScoped<IWalletSettlementService, EfWalletSettlementService>();
builder.Services.AddScoped<ILoyaltyAccrualService, LoyaltyAccrualService>();
builder.Services.AddScoped<ReferralService>();
builder.Services.AddScoped<EfNewsService>();
builder.Services.AddScoped<EfTournamentService>();
builder.Services.AddScoped<EfFriendService>();
builder.Services.AddScoped<IMoneyActionPolicyResolver, EfMoneyActionPolicyResolver>();
builder.Services.AddScoped<IMoneyActionExecutor, EfMoneyActionExecutor>();
builder.Services.AddScoped<MoneyActionApprovalService>();
builder.Services.AddScoped<EfTariffService>();
builder.Services.AddScoped<EfPackageService>();
builder.Services.AddScoped<ISessionBillingService, SessionBillingService>();
builder.Services.AddScoped<OfflineCashRecords>();
builder.Services.AddScoped<OfflineJournalIngest>();
builder.Services.AddScoped<EfOperatorReferenceDataService>();
builder.Services.AddScoped<EfBranchSearchService>();
builder.Services.Configure<UpdateRolloutOptions>(
    builder.Configuration.GetSection(UpdateRolloutOptions.SectionName));
builder.Services.AddScoped<EfUpdateService>();
builder.Services.AddScoped<EfPlatformUpdateReleaseService>();

builder.Services.Configure<SecretProtectionOptions>(
    builder.Configuration.GetSection(SecretProtectionOptions.SectionName));
builder.Services.AddSingleton<AesGcmSecretProtector>();

var mediaSection = builder.Configuration.GetSection(MediaOptions.SectionName);
builder.Services.Configure<MediaOptions>(mediaSection);
// Singleton: AmazonS3Client is thread-safe and owns an HttpClient/connection pool; a per-request
// (Scoped) client would leak handlers/sockets under load. MediaOptions is read once at construction.
builder.Services.AddSingleton<IMediaStorage, MinioMediaStorage>();
// Две картинки на игру по очереди — пять секунд на каждую: сохранение игры не ждёт Steam по 20 с.
builder.Services.AddHttpClient(SteamCdnCoverSource.HttpClientName, http => http.Timeout = TimeSpan.FromSeconds(5));
builder.Services.AddSingleton<ISteamCoverSource, SteamCdnCoverSource>();
builder.Services.AddScoped<EfMediaService>();
builder.Services.AddScoped<OrphanMediaSweeper>();
builder.Services.AddHostedService<OrphanMediaSweepHostedService>();
builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(options =>
{
    // Track Media:MaxBytes (not a hardcoded literal) + headroom for multipart framing, so raising
    // MaxBytes via config actually widens uploads instead of hitting a stale framework-level 400
    // before EfMediaService's own size check. Kestrel's MaxRequestBodySize (30 MB default) stays
    // above this for the current default; revisit if MaxBytes is configured near/above ~28 MB.
    var maxBytes = mediaSection.Get<MediaOptions>()?.MaxBytes ?? new MediaOptions().MaxBytes;
    options.MultipartBodyLengthLimit = maxBytes + 2 * 1024 * 1024;
});

// Без своего срока клиент ждал бы банк 100 секунд: игрок у экрана оплаты решил бы, что всё зависло.
builder.Services.AddHttpClient(EskhataMerchantClientFactory.HttpClientName, http => http.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddHostedService<EskhataReconciliationHostedService>();
// Копия картинки рекламы при одобрении: короткий срок — модератор ждёт ответа.
builder.Services.AddHttpClient(AFK4.Platform.Api.Ads.AdCreativeImages.HttpClientName, http => http.Timeout = TimeSpan.FromSeconds(10))
    .ConfigurePrimaryHttpMessageHandler(AFK4.Platform.Api.Ads.PublicAddressGuard.CreateHandler);
builder.Services.AddScoped<IEskhataMerchantClientFactory, EskhataMerchantClientFactory>();

// Адрес клиента за Traefik (см. TrustedProxies): без этого все ограничения «по IP» считают адрес прокси.
builder.Services.Configure<ForwardedHeadersOptions>(options => TrustedProxies.Configure(options, builder.Configuration));

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    // Пределы на адрес = пределы на весь клуб за одним NAT: см. PublicRateLimits.
    options.AddPolicy("player-public", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = PublicRateLimits.SignInPerMinute,
                Window = TimeSpan.FromMinutes(1)
            }));

    options.AddPolicy("player-session", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = PublicRateLimits.PlayerSessionPerMinute,
                Window = TimeSpan.FromMinutes(1)
            }));

    options.AddPolicy("contact-public", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = PublicRateLimits.ContactPerTenMinutes,
                Window = TimeSpan.FromMinutes(10)
            }));

    options.AddPolicy("payment-webhook", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = PublicRateLimits.PaymentWebhookPerMinute,
                Window = TimeSpan.FromMinutes(1)
            }));

    options.AddPolicy("player-me", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Request.Headers.Authorization.ToString() is { Length: > 0 } auth
                ? auth
                : GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1)
            }));

    // Своя ручка у регистрации, а не общая с витриной: этот маршрут единственный, где чужой
    // номер получает SMS за счёт клубов, и прикрутить его надо уметь, не трогая остальной
    // край игрока.
    options.AddPolicy("register-public", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = PublicRateLimits.RegistrationPerMinute,
                Window = TimeSpan.FromMinutes(1)
            }));

    // Спрос репутации по точному номеру — единственное место, где клуб приносит номер человека,
    // с которым у него нет никакой связи. Ручка своя, ключ — сам сотрудник, а не IP: перебирать
    // будет живой аккаунт, и прикрутить его надо уметь, не задевая остальную стойку.
    options.AddPolicy("reputation-lookup", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Request.Headers.Authorization.ToString() is { Length: > 0 } actor
                ? actor
                : GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1)
            }));

    // Проверочное письмо шлётся боевым SMTP наружу: право за 2FA, но лимит всё равно нужен —
    // иначе панель превращается в отправлялку на любой адрес.
    options.AddPolicy("platform-test-email", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Request.Headers.Authorization.ToString() is { Length: > 0 } actor
                ? actor
                : GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 5,
                Window = TimeSpan.FromMinutes(5)
            }));

    // Вход сотрудника без организации в пути (мастер установки). Ручка своя, а не общая со
    // сбросом: это единственное место, где пара логин/пароль проверяется по всей сети, и
    // прикрутить перебор надо уметь, не запирая заодно восстановление пароля.
    options.AddPolicy("staff-sign-in", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1)
            }));

    // Тихая установка по коду. Зал ставят разом, и тридцать ПК за одним адресом клуба приходят
    // в одну минуту — потолок под это, а не под перебор: код в 80 бит перебором не взять.
    options.AddPolicy("install-code", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1)
            }));

    // Вход в платформенную панель. За этой дверью — заведение клубов, деньги и права, и до сих
    // пор она была единственной во всей системе без ограничения частоты.
    options.AddPolicy("platform-sign-in", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1)
            }));

    options.AddPolicy("staff-reset", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: GetSourceIp(httpContext),
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1)
            }));
});

var app = builder.Build();

// Готовые логотипы для клубов, у которых своего ещё нет. Отдаются как обычные картинки, потому что
// `LogoUrl` потребляют и приложение игрока, и оболочка игрового ПК — им нужен настоящий URL, а не
// внутренний идентификатор пресета.


app.UseStaticFiles();

// Прод без перечисленных источников не пускает браузерные кабинеты вовсе. Это лучше открытого
// localhost, но узнать об этом из логов надо раньше, чем из «кнопка не работает».
if (!allowDeveloperCorsOrigins && organizationAdminBrowserOrigins.Length + platformBrowserOrigins.Length == 0)
{
    app.Logger.LogWarning(
        "CORS origins are not configured for this environment; browser clients will be refused. " +
        "Set Cors:OperatorWebOrigins and Cors:PlatformWebOrigins.");
}

// Схема догоняет код сама. Раньше это был ручной шаг, о котором нечему было напомнить: staging
// две недели простоял на сборке от 29 июля, потому что база отстала на 14 миграций, а падение
// нового контейнера выглядело как здоровый сервис — Coolify откатывался на предыдущий.
//
// `--migrate` применяет миграции и выходит, не поднимая веб-сервер: этим удобно чинить руками.
// `Database:ApplyMigrationsOnStartup` делает то же самое при обычном запуске — так работает
// staging, где инстанс один. Включать это там, где контейнеров несколько, нельзя: одновременный
// Migrate из двух процессов конфликтует, и такой установке нужен отдельный шаг миграции.
var migrateAndExit = args.Contains("--migrate", StringComparer.Ordinal);
// До миграций: без ключей этот контейнер работать не будет, и схему под него менять незачем.
if (!migrateAndExit)
{
    StartupSettingsCheck.Run(app.Configuration, app.Environment, app.Logger);
}

if (migrateAndExit || app.Configuration.GetValue<bool>("Database:ApplyMigrationsOnStartup"))
{
    await using var migrationScope = app.Services.CreateAsyncScope();
    var migrationDb = migrationScope.ServiceProvider.GetRequiredService<PlatformDbContext>();
    var migrationLogger = migrationScope.ServiceProvider
        .GetRequiredService<ILoggerFactory>()
        .CreateLogger("Migrations");

    var pending = (await migrationDb.Database.GetPendingMigrationsAsync()).ToList();
    if (pending.Count == 0)
    {
        migrationLogger.LogInformation("No pending migrations.");
    }
    else
    {
        migrationLogger.LogInformation(
            "Applying {Count} pending migration(s): {Migrations}", pending.Count, string.Join(", ", pending));
        await migrationDb.Database.MigrateAsync();
        migrationLogger.LogInformation("Migrations applied.");
    }

    if (migrateAndExit)
    {
        return;
    }
}

// Fail fast at startup if any registered notification template key is missing its file (§8),
// rather than discovering it when a send is attempted at runtime.
app.Services.GetRequiredService<EmbeddedTemplateProvider>().EnsureKeysPresent(NotificationTemplateKeys.All);

// Single UseCors call so the CORS middleware emits Access-Control-Allow-*
// headers on preflight OPTIONS as well as the mainline request. The combined
// policy unions OperatorWebOrigins and PlatformWebOrigins so both SPAs share
// one preflight handler; the per-SPA named policies remain registered for
// endpoint-scoped RequireCors usage if we ever need to split them again.
// Первым делом — настоящий адрес клиента: его читают троттлы и ограничители частоты ниже.
app.UseForwardedHeaders();

app.UseCors(CombinedWebCorsPolicyName);
// После CORS, чтобы браузер прочитал и ответ об ошибке; раньше всего остального, чтобы поймать всё.
app.UseMiddleware<ApiErrorMiddleware>();
// Тело "null" привязка отдала бы обработчику как есть, и он упал бы на первом же поле.
app.Use(async (httpContext, next) =>
{
    if (httpContext.Request.HasJsonContentType())
    {
        var reader = httpContext.Request.BodyReader;
        var read = await reader.ReadAtLeastAsync(1, httpContext.RequestAborted);
        var isNull = StartsWithNull(read.Buffer);
        reader.AdvanceTo(read.Buffer.Start);
        // Кто читает тело потоком (вебхук банка), должен увидеть и уже взятые из соединения байты.
        httpContext.Request.Body = reader.AsStream(leaveOpen: true);
        if (isNull)
        {
            throw new BadHttpRequestException("The request body must not be null.");
        }
    }

    await next(httpContext);

    static bool StartsWithNull(ReadOnlySequence<byte> buffer)
    {
        var bytes = new SequenceReader<byte>(buffer);
        bytes.AdvancePastAny((byte)' ', (byte)'\t', (byte)'\r', (byte)'\n');
        return bytes.TryPeek(out var first) && first == (byte)'n';
    }
});
app.Use(async (httpContext, next) =>
{
    if (httpContext.Request.Path.StartsWithSegments("/api/install") &&
        HttpMethods.IsPost(httpContext.Request.Method))
    {
        var sourceIp = GetSourceIp(httpContext);
        var throttle = httpContext.RequestServices.GetRequiredService<InMemoryInstallRequestThrottle>();
        var decision = await throttle.ApplyAsync(sourceIp, httpContext.RequestAborted);
        if (decision.IsRejected)
        {
            httpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(decision.RetryAfter.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
            httpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            await httpContext.Response.WriteAsJsonAsync(
                new { Error = "Too many install requests from this source IP." },
                httpContext.RequestAborted);
            return;
        }
    }

    await next(httpContext);
});
app.UseRateLimiter();
app.UseMiddleware<StaffAuthenticationMiddleware>();
app.UseMiddleware<PlatformAdminAuthenticationMiddleware>();
app.UseMiddleware<PlayerAuthenticationMiddleware>();
app.UseMiddleware<PlatformSupportSessionMiddleware>();
app.UseMiddleware<OrganizationAdminCompatibilityMiddleware>();
app.UseMiddleware<AuthenticationDomainEnforcementMiddleware>();
app.UseMiddleware<OrganizationSuspensionMiddleware>();

// Endpoint registrations are grouped by domain in Endpoints/*Endpoints.cs
var organizations = app.MapGroup("/api/organizations/{organizationId:guid}")
    .RequireOrganizationDomain();

app.MapHealthEndpoints();
organizations.MapFloorMapEndpoints();
organizations.MapBranchSettingsEndpoints();
organizations.MapStaffTelegramEndpoints();
organizations.MapOfflineLeaseKeyEndpoints();
organizations.MapOfflineJournalEndpoints();
organizations.MapGameCacheEndpoints();
app.MapProtectionProfileEndpoints(organizations);
app.MapInstallCodeEndpoints(organizations);
app.MapGameLibraryEndpoints(organizations);
app.MapPlatformMediaEndpoints();
app.MapDeviceHardwareEndpoints(organizations);
app.MapShowcaseEndpoints();
app.MapContactEndpoints();
app.MapAdEndpoints();
app.MapTipEndpoints(organizations);
organizations.MapClubPlanEndpoints();
organizations.MapClubAdEndpoints();
organizations.MapConsoleSeatEndpoints();
organizations.MapGuestImportEndpoints();
organizations.MapMediaEndpoints();
app.MapAuthEndpoints(organizations);
organizations.MapEskhataConfigEndpoints();
app.MapEskhataPaymentEndpoints();
organizations.MapDcConfigEndpoints();
organizations.MapDcTopUpEndpoints();
organizations.MapLoyaltySettingsEndpoints();
organizations.MapReferralSettingsEndpoints();
organizations.MapBirthdayGiftSettingsEndpoints();
organizations.MapNewsEndpoints();
organizations.MapTournamentEndpoints();
organizations.MapAnnouncementFeedEndpoints();
app.MapMeEndpoints();
app.MapPlayerShellEndpoints();
app.MapPlatformRegistrationEndpoints();
app.MapPlayerSelfServiceEndpoints();
app.MapPlayerCatalogEndpoints();
app.MapPlayerShopEndpoints();
app.MapPlayerTournamentEndpoints();
app.MapFriendEndpoints();
app.MapPlayerLoyaltyEndpoints();
app.MapPlayerReferralEndpoints();
app.MapPlayerFeatureEndpoints();
app.MapPlayerNewsEndpoints();
app.MapClubReviewEndpoints(organizations);
app.MapPlayerDeviceEndpoints();
organizations.MapShopOrderEndpoints();
organizations.MapWalletEndpoints();
app.MapStaffOnboardingEndpoints(organizations);
organizations.MapReportScheduleEndpoints();
app.MapPlatformOrganizationEndpoints();
app.MapPlatformBranchEndpoints();
app.MapPlatformFeatureEndpoints();
app.MapPlatformRoleEndpoints();
app.MapPlatformAnnouncementEndpoints();
app.MapPlatformOffboardingEndpoints();
app.MapPlatformPeopleEndpoints();
app.MapPlatformAdminDirectoryEndpoints();
app.MapPlatformAdminTwoFactorEndpoints();
app.MapPlatformBillingEndpoints(organizations);
app.MapPlatformDebtEndpoints();
app.MapPlatformSupportAccessEndpoints();
app.MapSupportAccessSessionEndpoints();
app.MapPlatformUpdateEndpoints();
app.MapPlatformAuditEndpoints();
app.MapPlatformSearchEndpoints();
app.MapPlatformPulseEndpoints();
app.MapPlatformHealthEndpoints();
app.MapPlatformAnalyticsEndpoints();
app.MapPlatformBranchDynamicsEndpoints();
organizations.MapOrganizationAuditEndpoints();
organizations.MapOrganizationFeatureEndpoints();
organizations.MapStaffEndpoints();
organizations.MapBranchProfileLayoutEndpoints();
organizations.MapSessionEndpoints();
app.MapDeviceEndpoints(organizations);
organizations.MapPlayerManagementEndpoints();
organizations.MapBranchSearchEndpoints();
organizations.MapMoneyActionEndpoints();
organizations.MapTariffEndpoints();
organizations.MapPackageEndpoints();
organizations.MapShiftEndpoints();
organizations.MapDashboardEndpoints();
organizations.MapReservationEndpoints();
organizations.MapReportEndpoints();
organizations.MapOrganizationAdminReportEndpoints();
organizations.MapDiagnosticsEndpoints();
organizations.MapPosEndpoints();
app.MapUpdateEndpoints(organizations);

app.Run();

public partial class Program;
