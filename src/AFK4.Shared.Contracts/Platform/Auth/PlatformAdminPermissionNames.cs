namespace AFK4.Shared.Contracts.Platform.Auth;

public static class PlatformAdminPermissionNames
{
    public const string UseSupportAccess = "platform.support.access";

    public const string ViewOrganizations = "platform.organizations.view";

    public const string CreateOrganization = "platform.organizations.create";

    public const string UpdateOrganizationStatus = "platform.organizations.status.update";

    public const string UpdateOrganizationLimits = "platform.organizations.limits.update";

    public const string UpdateOrganizationProfile = "platform.organizations.profile.update";

    public const string UpdateOrganizationUpdateChannel = "platform.organizations.update_channel.update";

    public const string ViewOrganizationSupportNotes = "platform.organizations.support_notes.view";

    public const string ManageOrganizationSupportNotes = "platform.organizations.support_notes.manage";

    public const string ManageOrganizationOwnerInvites = "platform.organizations.owner_invites.manage";

    public const string TransferOrganizationOwner = "platform.organizations.owner.transfer";

    public const string ViewOrganizationHealth = "platform.organizations.health.view";

    public const string ViewPlatformAudit = "platform.audit.view";

    public const string ViewBilling = "platform.billing.view";

    public const string ManagePlans = "platform.billing.plans.manage";

    public const string ManageSubscriptions = "platform.billing.subscriptions.manage";

    public const string ManageInvoices = "platform.billing.invoices.manage";

    public const string ViewUpdates = "platform.updates.view";

    public const string ManageUpdatePackages = "platform.updates.packages.manage";

    public const string ManageUpdateRollouts = "platform.updates.rollouts.manage";

    public const string ManagePlatformAdmins = "platform.admins.manage";

    public const string ViewPlatformHealth = "platform.health.view";

    /// <summary>Отправка проверочного письма. Отдельно от просмотра здоровья: это действие наружу,
    /// а не чтение.</summary>
    public const string SendTestNotification = "platform.health.test_email.send";

    public const string ManageOrganizationFeatures = "platform.organizations.features.manage";

    /// <summary>
    /// Ведение анонсов платформы. Отдельного «смотреть анонсы» нет: как и у ролей, кто их ведёт,
    /// тот их и читает — лишнее право усложнило бы модель, ничего не добавив.
    /// </summary>
    public const string ManageAnnouncements = "platform.announcements.manage";

    /// <summary>Каталог игр, из которого клубы собирают библиотеку ПК (спека оболочки, §6.6).</summary>
    public const string ManageGameCatalog = "platform.games.manage";

    /// <summary>
    /// Реклама платформы в витрине ПК: рекламодатели, кампании, модерация креативов, отчёт
    /// показов. Модерация — внутри этого же права: команда платформы маленькая.
    /// </summary>
    public const string ManageAds = "platform.ads.manage";

    /// <summary>
    /// Уход клуба: выгрузка его данных и стирание. Отдельно от правки лимитов и статуса — это
    /// вынос персональных данных наружу и необратимое удаление, а не настройка. Одалживать чужое
    /// право здесь значит раздать необратимое тем, кому дали настраивать.
    /// </summary>
    public const string ManageOffboarding = "platform.organizations.offboarding.manage";

    /// <summary>
    /// Сетевой запрет человеку: закрыть или открыть ему самообслуживание во всей сети. Право
    /// платформы и только её — клуб решает за свой клуб, закрывая у себя карточку, и дальше его
    /// решения не идут. Поддержке не даётся по той же причине, по которой ей не даётся репутация.
    /// </summary>
    public const string ManageNetworkBans = "platform.people.network_ban.manage";

    /// <summary>
    /// Смена номера аккаунта человеку, потерявшему SIM. Отдельно от сетевого запрета: это работа
    /// поддержки у стойки, а запрет поддержке не даётся. Найти человека по номеру дают оба права.
    /// </summary>
    public const string ChangePersonPhone = "platform.people.phone.change";

    /// <summary>
    /// Все права платформы. Роль с полным доступом получает этот список целиком, панель
    /// показывает его как набор переключателей. Полнота стережётся тестом.
    /// </summary>
    public static readonly IReadOnlyList<string> All =
    [
        UseSupportAccess,
        ViewOrganizations,
        CreateOrganization,
        UpdateOrganizationStatus,
        UpdateOrganizationLimits,
        UpdateOrganizationProfile,
        UpdateOrganizationUpdateChannel,
        ViewOrganizationSupportNotes,
        ManageOrganizationSupportNotes,
        ManageOrganizationOwnerInvites,
        TransferOrganizationOwner,
        ViewOrganizationHealth,
        ManageOrganizationFeatures,
        ManageAnnouncements,
        ManageGameCatalog,
        ManageAds,
        ManageOffboarding,
        ManageNetworkBans,
        ChangePersonPhone,
        ViewPlatformAudit,
        ViewBilling,
        ManagePlans,
        ManageSubscriptions,
        ManageInvoices,
        ViewUpdates,
        ManageUpdatePackages,
        ManageUpdateRollouts,
        ManagePlatformAdmins,
        ViewPlatformHealth,
        SendTestNotification
    ];
}
