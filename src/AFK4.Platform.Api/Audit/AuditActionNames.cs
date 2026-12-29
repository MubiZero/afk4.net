namespace AFK4.Platform.Api.Audit;

public static class AuditActionNames
{
    public const string DispatchDeviceCommand = "devices.commands.dispatch";

    /// <summary>Профиль защиты ПК филиала сохранён (спека оболочки, §6.3).</summary>
    public const string UpdateProtectionProfile = "branches.protection_profile.update";

    /// <summary>Техник вернул ПК в зал кнопкой на самом ПК.</summary>
    public const string ReturnDeviceFromMaintenance = "devices.maintenance.return";

    /// <summary>Обслуживание сняло себя само: ПК простоял открытым восемь часов.</summary>
    public const string ExpireDeviceMaintenance = "devices.maintenance.expire";

    public const string ViewDeviceCommandStatus = "devices.commands.status.view";

    public const string RotateDeviceCredential = "devices.credentials.rotate";

    public const string RevokeDeviceCredential = "devices.credentials.revoke";

    public const string AssignDeviceSeat = "devices.seat_assignment.assign";

    public const string ApprovePendingDevice = "devices.pending.approve";

    public const string RejectPendingDevice = "devices.pending.reject";

    public const string RenameDevice = "devices.rename";

    public const string MoveDeviceSeat = "devices.seat.move";

    public const string RemoveDevice = "devices.remove";

    public const string ResolveAssistanceRequest = "devices.assistance.resolve";

    public const string StartSession = "sessions.start";

    public const string ExtendSession = "sessions.extend";

    public const string PauseSession = "sessions.pause";

    public const string ResumeSession = "sessions.resume";

    public const string TransferSession = "sessions.transfer";

    public const string EndSession = "sessions.end";

    public const string CheckoutSession = "sessions.checkout";

    public const string DismissOfflineRecord = "offline_journal.dismiss";

    public const string CreatePlayerAccount = "players.create";

    public const string ViewPlayers = "players.view";

    // Единственное действие аудита, которое пишется на сам факт ЧТЕНИЯ, а не на изменение:
    // репутация течёт наружу через чтение, и доказывают потом именно то, что клуб не изучал
    // чужую клиентуру. Отказы пишутся тоже — перебор виден только по ним.
    public const string ViewPlayerReputation = "players.reputation.view";

    public const string UpdatePlayerAccount = "players.update";

    public const string DeactivatePlayerAccount = "players.deactivate";

    public const string ActivatePlayerAccount = "players.activate";

    public const string TopUpWallet = "billing.wallet.top_up";

    public const string RefundLedgerEntry = "billing.refund";

    public const string ManualLedgerCorrection = "billing.manual_correction";

    public const string PayDebt = "billing.debt.pay";

    // Anti-fraud (§5.2/§5.4/§5.7) — money-action approval lifecycle, comped sessions, shift sign-off.
    public const string MoneyActionRequested = "billing.money_action.requested";

    public const string MoneyActionApproved = "billing.money_action.approved";

    public const string MoneyActionRejected = "billing.money_action.rejected";

    public const string MoneyActionExecuted = "billing.money_action.executed";

    public const string SessionComp = "session.comp";

    public const string ShiftSignOff = "shifts.signoff";
    public const string ShiftSelfSignOff = "shifts.signoff.self";

    public const string CreateTariff = "tariffs.create";

    public const string CreateTariffVersion = "tariffs.versions.create";

    public const string UpdateTariff = "tariffs.update";

    public const string UpdateTariffVersion = "tariffs.versions.update";

    public const string ViewTariffs = "tariffs.view";

    public const string CreatePackageDefinition = "packages.create";

    public const string UpdatePackageDefinition = "packages.update";

    public const string ViewPackages = "packages.view";

    public const string PurchasePackage = "packages.purchase";

    public const string OpenShift = "shifts.open";

    public const string CloseShift = "shifts.close";

    public const string RecordCashMovement = "shifts.cash_movement";

    public const string ViewShiftReport = "reports.shifts.view";

    public const string ViewSalesReport = "reports.sales.view";

    public const string ViewGameplayTimeReport = "reports.gameplay_time.view";

    public const string ViewCashOperationReport = "reports.cash_operations.view";

    public const string ViewOperatorActionReport = "reports.operator_actions.view";

    public const string ViewOrganizationAdminReports = "reports.organization_admin.view";

    public const string CreateReportSchedule = "reports.schedules.create";

    /// <summary>Правка рассылки: частота, пауза или оба сразу.</summary>
    public const string UpdateReportSchedule = "reports.schedules.update";

    public const string DeleteReportSchedule = "reports.schedules.delete";

    public const string ViewDashboardSummary = "dashboard.summary.view";

    public const string ViewReservations = "reservations.view";

    public const string ViewSessions = "sessions.view";

    public const string CreateReservation = "reservations.create";

    public const string UpdateReservation = "reservations.update";

    public const string ConfirmReservation = "reservations.confirm";

    public const string SeatReservation = "reservations.seat";

    public const string StartReservationSession = "reservations.session.start";

    public const string CancelReservation = "reservations.cancel";

    /// <summary>Администратор объявил, что игрок не приехал. Деньги при этом могут остаться клубу.</summary>
    public const string MarkReservationNoShow = "reservations.no_show";

    /// <summary>Клуб отказал в заявке. Причина уходит игроку, поэтому в журнале она тоже есть.</summary>
    public const string RejectReservation = "reservations.reject";

    public const string CreateProductCategory = "pos.categories.create";

    /// <summary>Правка категории: имя, видимость или оба сразу.</summary>
    public const string UpdateProductCategory = "pos.categories.update";

    public const string ReorderProductCategories = "pos.categories.reorder";

    public const string CreateProduct = "pos.products.create";

    public const string UpdateProduct = "pos.products.update";

    public const string CreateStockMovement = "inventory.stock.create";

    public const string AddProductBarcode = "inventory.barcode.add";

    public const string DeleteProductBarcode = "inventory.barcode.delete";

    public const string CreatePosSale = "pos.sales.create";

    public const string PayPosSale = "pos.sales.pay";

    public const string RefundPosSale = "pos.sales.refund";

    public const string VoidPosSale = "pos.sales.void";

    public const string RegisterUpdatePackage = "updates.packages.register";

    public const string ChangeUpdatePackageState = "updates.packages.state.change";

    public const string CreateUpdateRollout = "updates.rollouts.create";

    public const string ChangeUpdateRolloutState = "updates.rollouts.state.change";

    public const string ViewUpdateRollout = "updates.rollouts.view";

    public const string PlatformRegisterUpdatePackage = "platform.updates.packages.register";

    public const string PlatformChangeUpdatePackageState = "platform.updates.packages.state.change";

    public const string PlatformCreateUpdateRollout = "platform.updates.rollouts.create";

    public const string PlatformChangeUpdateRolloutState = "platform.updates.rollouts.state.change";

    public const string PlatformChangeUpdateRolloutBatch = "platform.updates.rollouts.batch.change";

    public const string PlatformViewUpdates = "platform.updates.view";

    public const string UpdateOrganizationBranding = "organization.branding.update";

    public const string PlatformSendTestEmail = "platform.health.test_email.send";

    public const string ViewDiagnostics = "diagnostics.view";

    public const string ViewAudit = "audit.view";

    public const string CreateStaffInvite = "identity.staff.invite.create";

    /// <summary>Сотрудник вошёл первым входом — или код первого входа не подошёл (Denied).</summary>
    public const string AcceptStaffInvite = "identity.staff.invite.accept";

    /// <summary>Руководитель отозвал код первого входа.</summary>
    public const string RevokeStaffInvite = "identity.staff.invite.revoke";

    public const string ViewStaffInvites = "identity.staff.invite.view";

    public const string ViewStaffUsers = "identity.staff.view";

    public const string UpdateStaffProfile = "identity.staff.profile.update";

    /// <summary>Сотрудник привязал или отвязал чат Telegram, куда идут отчёты владельцу.</summary>
    public const string LinkStaffTelegram = "identity.staff.telegram.link";

    public const string UnlinkStaffTelegram = "identity.staff.telegram.unlink";

    /// <summary>Ключ ПК администратора для офлайн-аренд зарегистрирован или отозван.</summary>
    public const string RegisterOfflineLeaseKey = "devices.offline_lease_key.register";

    public const string RevokeOfflineLeaseKey = "devices.offline_lease_key.revoke";

    public const string UpdateStaffRoles = "identity.staff.roles.update";

    public const string UpdateStaffState = "identity.staff.state.update";

    public const string RemoveStaffFromBranch = "identity.staff.branch.remove";

    public const string ResetStaffPassword = "identity.staff.password.reset";

    public const string CreateZone = "layout.zones.create";

    public const string UpdateZone = "layout.zones.update";

    public const string DeleteZone = "layout.zones.delete";

    public const string CreateSeat = "layout.seats.create";

    public const string UpdateSeat = "layout.seats.update";

    public const string DeleteSeat = "layout.seats.delete";

    public const string ViewLayout = "layout.view";

    public const string ViewBranchProfile = "branches.profile.view";

    public const string UpdateBranchProfile = "branches.profile.update";

    public const string PlatformAdminSignIn = "identity.platform_admin.sign_in";

    public const string PlatformAdminRefresh = "identity.platform_admin.refresh";

    public const string PlatformAdminSignOut = "identity.platform_admin.sign_out";

    public const string PlatformAdminBootstrap = "identity.platform_admin.bootstrap";

    public const string CreateOrganization = "tenancy.organization.create";

    public const string CreateBranch = "tenancy.branch.create";

    public const string UpdateOrganizationStatus = "tenancy.organization.status.update";

    public const string UpdateOrganizationLimits = "tenancy.organization.limits.update";

    public const string UpdateOrganizationProfile = "tenancy.organization.profile.update";

    public const string UpdateOrganizationUpdateChannel = "tenancy.organization.update_channel.update";

    public const string TransferOrganizationOwner = "tenancy.organization.owner.transfer";

    public const string ViewOrganization = "tenancy.organization.view";

    public const string CreateOrganizationOwnerInvite = "tenancy.owner_invite.create";

    public const string ViewOrganizationOwnerInvites = "tenancy.owner_invite.view";

    public const string AcceptOrganizationOwnerInvite = "tenancy.owner_invite.accept";

    public const string RevokeOrganizationOwnerInvite = "tenancy.owner_invite.revoke";

    public const string ResendOrganizationOwnerInvite = "tenancy.owner_invite.resend";

    public const string CreateOrganizationSupportNote = "tenancy.support_note.create";

    public const string UpdateOrganizationSupportNote = "tenancy.support_note.update";

    public const string ViewOrganizationSupportNotes = "tenancy.support_note.view";

    public const string ViewOrganizationHealth = "tenancy.organization.health.view";

    public const string ResolveOperatorConnection = "tenancy.operator_connection.resolve";

    public const string InstallDiscoverInvoked = "install.discover.invoked";

    public const string InstallEnrollSucceeded = "install.enroll.succeeded";

    public const string InstallEnrollRejected = "install.enroll.rejected";

    /// <summary>Выдан код установки ПК (тихая установка).</summary>
    public const string CreateInstallCode = "install.codes.create";

    /// <summary>Код установки отозван.</summary>
    public const string RevokeInstallCode = "install.codes.revoke";

    public const string CreateCatalogGame = "platform.games.create";

    public const string UpdateCatalogGame = "platform.games.update";

    /// <summary>Клуб включил или выключил чаевые на экране ПК.</summary>
    public const string UpdateTipSettings = "tips.settings.update";

    /// <summary>Чаевые возвращены игроку, пока смена открыта.</summary>
    public const string ReverseTip = "tips.reverse";

    /// <summary>Чаевые смены выданы администратору из кассы.</summary>
    public const string PayOutTips = "tips.payout";

    /// <summary>Клуб сам начал пробный период тарифа за ПК.</summary>
    public const string StartPlanTrial = "billing.plan.trial.start";

    /// <summary>Пробный период кончился: клуб на тарифе за ПК или на бесплатном.</summary>
    public const string EndPlanTrial = "billing.plan.trial.end";

    public const string SwitchPlanToPerPc = "billing.plan.per_pc";

    /// <summary>Клуб взял обещанный платёж на неделю.</summary>
    public const string PromisePlanPayment = "billing.plan.promised_payment";

    /// <summary>Счёт просрочен — клуб перешёл на бесплатный тариф вместо блокировки.</summary>
    public const string FallBackToFreePlan = "billing.plan.fallback_free";

    public const string KeepPlanDevices = "billing.plan.keep_devices";

    /// <summary>Платформа поменяла условия оплаты: пробный период, обещанный платёж, льготу.</summary>
    public const string UpdateBillingTerms = "platform.billing.terms.update";

    /// <summary>Приведённый клуб оплатил первый счёт — пригласившему начислен бесплатный месяц.</summary>
    public const string RewardClubReferral = "billing.referral.reward";

    public const string UpsertAdvertiser = "platform.ads.advertisers.upsert";

    public const string UpsertAdCampaign = "platform.ads.campaigns.upsert";

    public const string SetAdCampaignState = "platform.ads.campaigns.state";

    public const string UpsertAdCreative = "platform.ads.creatives.upsert";

    /// <summary>Креатив одобрен или отклонён — с подтверждением, что это не клуб, алкоголь, табак или ставки.</summary>
    public const string ModerateAdCreative = "platform.ads.creatives.moderate";

    /// <summary>Креатив снят с показа — хранится, но на ПК не идёт.</summary>
    public const string ArchiveAdCreative = "platform.ads.creative.archive";

    /// <summary>Клуб пожаловался на рекламу на своих ПК.</summary>
    public const string ReportPlatformAd = "ads.complaint.report";

    /// <summary>Клуб ответил на отзыв игрока или снял ответ.</summary>
    public const string ReplyToReview = "reviews.reply";

    /// <summary>Клуб скрыл текст отзыва от игроков; звёзды остались в оценке.</summary>
    public const string HideReviewComment = "reviews.comment.hide";

    public const string ShowReviewComment = "reviews.comment.show";

    /// <summary>Платформа закрыла жалобу клуба на рекламу.</summary>
    public const string ResolveAdComplaint = "platform.ads.complaint.resolve";

    public const string AddBranchGame = "games.library.add";

    public const string UpdateBranchGame = "games.library.update";

    public const string RemoveBranchGame = "games.library.remove";

    public const string ReorderBranchGames = "games.library.reorder";

    /// <summary>Клуб задал или убрал адрес кеша игр (LANCache) филиала.</summary>
    public const string UpdateGameCache = "games.cache.update";

    /// <summary>Гости перенесены из прежней программы с начальными остатками.</summary>
    public const string ImportPlayers = "players.import";

    /// <summary>Место стало консольным: консоль без агента, сессию ведёт администратор.</summary>
    public const string CreateConsoleSeat = "devices.console.create";

    /// <summary>Новое железо ПК принято как норма.</summary>
    public const string AcceptDeviceHardware = "devices.hardware.accept";

    public const string ViewBranchSettings = "branches.settings.view";

    public const string UpdateBranchSettings = "branches.settings.update";

    public const string UpdateBookingSettings = "branches.booking_settings.update";

    public const string ViewBilling = "billing.view";

    public const string CreatePlan = "billing.plan.create";

    public const string UpdatePlan = "billing.plan.update";

    public const string UpdateSubscription = "billing.subscription.update";

    /// Подписку в «просрочено» и обратно переводит не только человек, но и ночной прогон по долгам.
    /// Ручная правка писалась в журнал, автоматическая — нет, и найти, когда клуб стал должником,
    /// было негде: состояние менялось само и молча.
    public const string SyncSubscriptionStatus = "billing.subscription.status_sync";

    public const string GenerateInvoice = "billing.invoice.generate";

    public const string CreateInvoice = "billing.invoice.create";

    public const string MarkInvoicePaid = "billing.invoice.mark_paid";

    public const string VoidInvoice = "billing.invoice.void";

    public const string FulfilPaymentIntent = "billing.payment_intent.fulfil";

    public const string AcceptShopOrder = "shop.order.accept";

    public const string DeliverShopOrder = "shop.order.deliver";

    public const string CancelShopOrder = "shop.order.cancel";

    public const string UpdateLoyaltySettings = "loyalty.settings.update";

    public const string UpdateEskhataMerchantConfig = "payments.eskhata.config.update";

    public const string UpdateDcPayLinkConfig = "payments.dc_config.update";

    public const string CreateNews = "news.create";

    public const string UpdateNews = "news.update";

    public const string DeleteNews = "news.delete";

    /// Просьба клуба к машине сменить ключ самой. Отдельно от жёсткого перевыпуска: одно
    /// отрезает ПК немедленно, другое — нет, и в журнале это должно читаться по-разному.
    public const string RequestDeviceCredentialRotation = "device.credential.rotation.request";

    public const string CreateTournament = "tournament.create";

    public const string UpdateTournament = "tournament.update";

    public const string PublishTournament = "tournament.publish";

    /// Отмена события возвращает взносы всем записавшимся — деньги ходят, значит запись в аудите
    /// обязательна.
    public const string CancelTournament = "tournament.cancel";

    public const string GrantPlatformSupportAccess = "platform.support_access.grant";

    public const string RevokePlatformSupportAccess = "platform.support_access.revoke";

    /// Момент, когда сотрудник поддержки действительно вошёл в клуб: выдача доступа и вход — разные
    /// события, и в журнале до сих пор было видно только первое. «Доступ выдавали» и «доступом
    /// пользовались» — разные ответы на вопрос клуба, кто смотрел его данные.
    public const string RedeemPlatformSupportAccess = "platform.support_access.redeem";

    /// Самостоятельный выход из сессии поддержки. Без него в журнале оставалось «вошёл» без «вышел»
    /// у всех, кто закрывал доступ сам, а не через панель.
    public const string EndPlatformSupportSession = "platform.support_access.session_end";

    public const string ViewPlatformAdmins = "platform.admins.view";

    // Сетевой запрет — самое сильное решение платформы о человеке, и единственное её решение,
    // которое чувствует не клуб, а живой игрок. Пишутся оба конца: и запрет, и снятие.
    public const string SetNetworkBan = "platform.people.network_ban.set";

    public const string LiftNetworkBan = "platform.people.network_ban.lift";

    // Спрос по точному номеру пишется, как и клубный спрос репутации, на сам факт чтения:
    // иначе панель платформы была бы способом молча проверять номера.
    public const string LookupNetworkPerson = "platform.people.lookup";

    // Смена номера аккаунта: номер и есть ключ входа, поэтому пишется и сама смена, и отказы на ней
    // (неверный PIN, занятый номер), по которым видно попытку угона.
    public const string ChangeOwnPhone = "platform.people.phone.change_self";

    public const string ChangePersonPhone = "platform.people.phone.change";

    public const string PlatformAdminInvited = "platform.admins.invited";

    public const string PlatformAdminUpdated = "platform.admins.updated";

    public const string PlatformAdminInvitationRevoked = "platform.admins.invitation_revoked";

    public const string PlatformAdminInvitationAccepted = "platform.admins.invitation_accepted";

    public const string PlatformAdminTwoFactorConfigured = "platform.admins.two_factor.configured";

    public const string PlatformAdminTwoFactorVerified = "platform.admins.two_factor.verified";

    public const string PlatformAdminTwoFactorReset = "platform.admins.two_factor.reset";
    public const string ViewOrganizationFeatures = "platform.organizations.features.view";
    public const string SetOrganizationFeatureOverride = "platform.organizations.features.override.set";
    public const string ClearOrganizationFeatureOverride = "platform.organizations.features.override.clear";
    public const string ViewPlatformRoles = "platform.roles.view";
    public const string CreatePlatformRole = "platform.roles.create";
    public const string UpdatePlatformRole = "platform.roles.update";
    public const string DeletePlatformRole = "platform.roles.delete";
    public const string ViewPlatformAnnouncements = "platform.announcements.view";
    public const string CreatePlatformAnnouncement = "platform.announcements.create";
    public const string UpdatePlatformAnnouncement = "platform.announcements.update";
    public const string PublishPlatformAnnouncement = "platform.announcements.publish";
    public const string WithdrawPlatformAnnouncement = "platform.announcements.withdraw";
    public const string ExportOrganizationData = "platform.organizations.data.export";
    public const string PurgeOrganizationRequested = "platform.organizations.purge.requested";
    public const string PurgeOrganizationCompleted = "platform.organizations.purge.completed";
}
