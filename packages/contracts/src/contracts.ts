// Сгенерировано из src/AFK4.Shared.Contracts. Руками не править:
// правка живёт в записи C#, а сюда приезжает через `bun run gen` в packages/contracts.

/** Идентификатор. На проводе это строка, и сравнивать его надо как строку. */
export type Guid = string;

/** Момент времени, ISO-8601 с зоной: `2026-09-15T10:00:00+05:00`. */
export type IsoDateTime = string;

/** Дата без времени: `2026-09-15`. */
export type IsoDate = string;

/** Время без даты: `22:30`. */
export type IsoTime = string;

/** Длительность, ISO-8601: `PT2H30M`. */
export type IsoDuration = string;

/** Словарь: Ads/AdContracts.cs */
export const AdCampaignStateNames = {
  Draft: 'draft',
  /** Идёт в своих датах, если у неё есть одобренный креатив. */
  Active: 'active',
  Paused: 'paused',
} as const;
export type AdCampaignStateName = (typeof AdCampaignStateNames)[keyof typeof AdCampaignStateNames];

/** Словарь: Ads/AdContracts.cs */
export const AdCategoryNames = {
  Food: 'food',
  Electronics: 'electronics',
  Games: 'games',
  Education: 'education',
  Services: 'services',
  Telecom: 'telecom',
  Other: 'other',
  /** Лекарства без рецепта, медтехника, БАД, косметика, методы лечения — только с разрешением Минздрава (ст. 17). */
  HealthBeauty: 'health_beauty',
  /** Банки, страхование, инвестиции — без обещаний доходности (ст. 18). */
  Finance: 'finance',
  /** Социальная реклама — без брендов (ст. 19); считается отдельно. */
  Social: 'social',
} as const;
export type AdCategoryName = (typeof AdCategoryNames)[keyof typeof AdCategoryNames];

/** Словарь: Ads/ClubAdsContracts.cs */
export const AdComplaintErrorCodeNames = {
  /** Жалоба на рекламу, которой на ПК клуба не было. */
  NotShown: 'ad_complaint_not_shown',
} as const;
export type AdComplaintErrorCodeName = (typeof AdComplaintErrorCodeNames)[keyof typeof AdComplaintErrorCodeNames];

/** Словарь: Ads/ClubAdsContracts.cs */
export const AdComplaintReasonNames = {
  /** Товар, запрещённый законом (ст. 17). */
  BannedGoods: 'banned_goods',
  /** Не подходит детям и подросткам (ст. 21). */
  Minors: 'minors',
  /** Неправда или обман (ст. 7, 9). */
  Misleading: 'misleading',
  /** Реклама другого клуба. */
  OtherClub: 'other_club',
  Other: 'other',
} as const;
export type AdComplaintReasonName = (typeof AdComplaintReasonNames)[keyof typeof AdComplaintReasonNames];

/** Словарь: Ads/AdContracts.cs */
export const AdErrorCodeNames = {
  Invalid: 'ad_invalid',
  NotApproved: 'ad_campaign_without_approved_creative',
  ConfirmationRequired: 'ad_moderation_confirmation_required',
  /** Для «Здоровья и красоты» нужен номер разрешения Минздрава. */
  PermitRequired: 'ad_permit_required',
  /** Одобренный креатив не правится: его хранят как показанный. Нужен новый креатив. */
  CreativeLocked: 'ad_creative_locked',
  /**
   * У кампании есть одобренная реклама: категорию, рекламодателя и отметки закона менять нельзя —
   * модератор проверял креативы именно при них. Название, сроки и охват менять можно.
   */
  CampaignLocked: 'ad_campaign_locked',
  /** У рекламодателя есть одобренная реклама: имя и реквизиты подписаны на ней и не меняются. */
  AdvertiserLocked: 'ad_advertiser_locked',
  /** Картинку не удалось скачать для хранения — одобрить без копии нельзя. */
  ImageUnavailable: 'ad_image_unavailable',
  /**
   * Такого шага у кампании нет: черновик запускают, идущую ставят на паузу, с паузы запускают.
   * Вернуть в черновик показанную кампанию нельзя.
   */
  InvalidTransition: 'ad_campaign_invalid_transition',
} as const;
export type AdErrorCodeName = (typeof AdErrorCodeNames)[keyof typeof AdErrorCodeNames];

/**
 * Отметки модератора при одобрении — по статьям закона РТ «О рекламе» (спека рекламы, §8.2).
 *
 * Словарь: Ads/AdContracts.cs
 */
export const AdModerationCheckNames = {
  /** Не другой клуб, не ставки и не казино — правило платформы. */
  NotClubOrBetting: 'not_club_or_betting',
  /** Нет запрещённого товара (ст. 17), рекламодатель не производит алкоголь и табак (ст. 20). */
  NoBannedGoods: 'no_banned_goods',
  /** Защита несовершеннолетних (ст. 21). */
  Minors: 'minors',
  /** Достоверно: превосходные степени — только с документом (ст. 7). */
  Truthful: 'truthful',
  /** Этично и честно: без оскорблений, порочащих сравнений, скрытых вставок (ст. 6, 8, 9, 10). */
  Ethical: 'ethical',
  /** Текст на картинке — на таджикском или есть и на таджикском (ст. 5). */
  TajikOnImage: 'tajik_on_image',
  /**
   * Только у кампаний «Финансы» (ст. 18): без обещаний доходности и гарантий, без умолчания
   * условий договора. В All не входит — у остальных категорий её нет.
   */
  FinanceTerms: 'finance_terms',
} as const;
export type AdModerationCheckName = (typeof AdModerationCheckNames)[keyof typeof AdModerationCheckNames];

/** Словарь: Ads/AdContracts.cs */
export const AdModerationNames = {
  Pending: 'pending',
  Approved: 'approved',
  Rejected: 'rejected',
} as const;
export type AdModerationName = (typeof AdModerationNames)[keyof typeof AdModerationNames];

/** Словарь: Ads/AdContracts.cs */
export const AdRoutes = {
  Advertisers: '/api/platform/ads/advertisers',
  Campaigns: '/api/platform/ads/campaigns',
  Report: '/api/platform/ads/report',
  Complaints: '/api/platform/ads/complaints',
} as const;
export type AdRoute = (typeof AdRoutes)[keyof typeof AdRoutes];

/**
 * Что ПК делает, когда сессия кончилась и следы стёрты (docs/design/2026-12-20-player-shell-journey.md, §4).
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const AfterSessionActionNames = {
  /** Остаётся включённым и показывает витрину: как было до этой настройки. */
  None: 'none',
  /**
   * Перезагрузиться, если за 2 минуты никто не сел. Чистый Windows для следующего гостя ценой
   * минуты ожидания; у клубов с заморозкой диска это и есть откат.
   */
  Restart: 'restart',
} as const;
export type AfterSessionActionName = (typeof AfterSessionActionNames)[keyof typeof AfterSessionActionNames];

/**
 * Отметка «агент прочитал настройку и взялся за работу». Агент кладёт файл в свой каталог
 * состояния, как только убедился, что настройка пригодна; мастер установки перед запуском службы
 * файл стирает и ждёт, пока он появится.
 * Запущенная служба — ещё не принятая настройка: агент с негодной настройкой (адрес без https,
 * нет ключа устройства) тихо простаивает и не выходит на связь, а `sc start` при этом
 * отвечает успехом. Без отметки мастер говорил «ПК подключён» про машину, которая молчит.
 *
 * Словарь: Install/AgentReadyMarker.cs
 */
export const AgentReadyMarker = {
  FileName: 'agent-ready',
} as const;
export type AgentReadyMarkerValue = (typeof AgentReadyMarker)[keyof typeof AgentReadyMarker];

/**
 * Машинные коды отказа. Прозу собирает клиент: конкретная причина, доехавшая до экрана, — это
 * разница между «поправь окно показа» и «что-то пошло не так».
 *
 * Словарь: Platform/Announcements/AnnouncementContracts.cs
 */
export const AnnouncementErrorCodes = {
  InvalidAnnouncement: 'invalid_announcement',
  UnknownPlan: 'unknown_plan',
  UnknownOrganization: 'unknown_organization',
  PublishedAudienceLocked: 'published_audience_locked',
  WithdrawnAnnouncement: 'withdrawn_announcement',
  InvalidTransition: 'invalid_transition',
  Conflict: 'conflict',
} as const;
export type AnnouncementErrorCode = (typeof AnnouncementErrorCodes)[keyof typeof AnnouncementErrorCodes];

/**
 * Что банк думает об онлайн-оплате заявки.
 *
 * Словарь: Players/PlayerTopUpIntentDto.cs
 */
export const BankPaymentStatusNames = {
  /** Оплачено, и деньги уже на кошельке: раньше зачисления этот ответ не приходит. */
  Paid: 'paid',
  /** Оплата не состоялась: банк отменил или вернул деньги, либо заявку закрыли. */
  Failed: 'failed',
  /** Пока неизвестно: спросить ещё раз через несколько секунд. */
  Pending: 'pending',
} as const;
export type BankPaymentStatusName = (typeof BankPaymentStatusNames)[keyof typeof BankPaymentStatusNames];

/**
 * Машинные имена отказов по деньгам игрока (возврат, ручная коррекция, гашение долга). См.
 * Tariffs.TariffErrorCodeNames — та же причина: касса и приложение игрока работают
 * на трёх языках, а английская фраза сервера в интерфейс попадать не должна.
 *
 * Словарь: Billing/BillingErrorCodeNames.cs
 */
export const BillingErrorCodeNames = {
  /** Уже вернули часть или всё — запрошенный возврат больше того, что осталось. */
  RefundExceedsRemaining: 'refund_exceeds_remaining',
  /** Пакетом уже играли: деньги за него не возвращаются. */
  PackageAlreadyUsed: 'package_already_used',
  /** Пакет возвращают только всей суммой сразу. */
  PackageRefundWholeOnly: 'package_refund_whole_only',
  /** Сумма выше лимита сотрудника на операцию или на смену: одобрение тут не поможет. */
  MoneyCapExceeded: 'money_cap_exceeded',
  /** Свою заявку одобрить нельзя: это делает другой сотрудник или владелец клуба. */
  SelfApprovalForbidden: 'self_approval_forbidden',
  /** Причина поправки вручную короче восьми символов — её потом никто не прочитает. */
  CorrectionReasonTooShort: 'correction_reason_too_short',
  /** Долг уже меньше суммы платежа — кто-то погасил его первым. */
  DebtPaymentExceedsBalance: 'debt_payment_exceeds_balance',
  /** На кошельке не хватает денег: заказ в баре, пакет, бронь, расчёт и гашение долга. */
  InsufficientFunds: 'insufficient_funds',
  /**
   * То же «не хватает денег», но так отвечают старт и продление сессии из приложения игрока и
   * оболочки. Имя другое по давней привычке клиентов; одно из двух придётся выбрать отдельно.
   */
  InsufficientBalance: 'insufficient_balance',
  /** В пакете игрока осталось меньше минут, чем нужно для сессии. */
  InsufficientPackageTime: 'insufficient_package_time',
} as const;
export type BillingErrorCodeName = (typeof BillingErrorCodeNames)[keyof typeof BillingErrorCodeNames];

/** Словарь: Platform/Billing/BillingIntervalNames.cs */
export const BillingIntervalNames = {
  Monthly: 'monthly',
  Yearly: 'yearly',
} as const;
export type BillingIntervalName = (typeof BillingIntervalNames)[keyof typeof BillingIntervalNames];

/** Словарь: Billing/BillingModeNames.cs */
export const BillingModeNames = {
  PrepaidWallet: 'prepaid_wallet',
  PostpaidDebt: 'postpaid_debt',
  Package: 'package',
  /**
   * Гость без аккаунта платит наличными у стойки: за фиксированное время — вперёд при старте и
   * при каждом продлении. Предоплата, как кошелёк, только деньги идут в кассу смены, а не со
   * счёта: расчёт на закрытии ничего не добавляет, а ранний уход ничего не возвращает сам.
   * Открытый счёт гостя отдельного режима не имеет — это пустой режим с тарифом, расчёт по
   * факту на «Завершить и рассчитать».
   */
  PrepaidCash: 'prepaid_cash',
} as const;
export type BillingModeName = (typeof BillingModeNames)[keyof typeof BillingModeNames];

/** Словарь: Platform/Billing/BillingTermsContracts.cs */
export const BillingTermsRoutes = {
  Terms: '/api/platform/billing/terms',
} as const;
export type BillingTermsRoute = (typeof BillingTermsRoutes)[keyof typeof BillingTermsRoutes];

/**
 * Как филиал принимает брони из приложения. Решение клуба, а не платформы: платформенный
 * рубильник онлайн-броней — это право организации на функцию целиком, а здесь филиал говорит,
 * что он делает с заявками, которые до него дошли.
 *
 * Словарь: Branches/BranchBookingAcceptanceModes.cs
 */
export const BranchBookingAcceptanceModes = {
  /** Клуб подтверждает брони сам, без администратора. */
  Auto: 'auto',
  /** Каждую заявку смотрит администратор. */
  Manual: 'manual',
  /** Брони из приложения филиал не принимает вовсе. */
  Off: 'off',
} as const;
export type BranchBookingAcceptanceMode = (typeof BranchBookingAcceptanceModes)[keyof typeof BranchBookingAcceptanceModes];

/**
 * Что оператор может найти одной строкой из палитры. Строки, а не enum: контракт переживает
 * клиентов, и старый клиент, встретив незнакомый вид, просто его не покажет.
 *
 * Словарь: Operator/BranchSearchResultDto.cs
 */
export const BranchSearchKindNames = {
  Seat: 'seat',
  Player: 'player',
  Reservation: 'reservation',
  Receipt: 'receipt',
  Order: 'order',
} as const;
export type BranchSearchKindName = (typeof BranchSearchKindNames)[keyof typeof BranchSearchKindNames];

/**
 * За что начислен кешбэк. Причина записи журнала (CashbackEntryDto.Reason) собирается как
 * `cashback:{источник}` или `cashback:{источник}:{id}`: первая часть — LedgerEntryTypeNames.Cashback,
 * вторая — одно из этих значений. Приложение по нему подписывает начисление.
 *
 * Словарь: Loyalty/CashbackSourceNames.cs
 */
export const CashbackSourceNames = {
  /** За пополнение кошелька. */
  TopUp: 'topup',
  /** За заказ в баре. */
  Shop: 'shop',
  /** За оплаченное время сессии. */
  Session: 'session',
} as const;
export type CashbackSourceName = (typeof CashbackSourceNames)[keyof typeof CashbackSourceNames];

/**
 * Причины движений кассы, которые пишет сам сервер, — кодом, а не русской фразой: Панель
 * подписывает их на языке экрана. После кода через двоеточие — имя получателя.
 *
 * Словарь: Shifts/CashMovementTypeNames.cs
 */
export const CashMovementReasonNames = {
  /** «tip_payout:Шерзод» — выданы чаевые администратору. */
  TipPayout: 'tip_payout',
  /**
   * Гость оплатил игру наличными у стойки. Эта фраза уже записана в платежах, поэтому она и есть
   * код: Панель узнаёт её и пишет по-русски, а не переименовывает чужие строки в базе.
   */
  GuestGameplayCash: 'guest gameplay paid in cash',
  /** Наличные, принятые при расчёте сессии (запись платежа со времён единого расчёта). */
  SessionCheckout: 'session checkout',
} as const;
export type CashMovementReasonName = (typeof CashMovementReasonNames)[keyof typeof CashMovementReasonNames];

/** Словарь: Shifts/CashMovementTypeNames.cs */
export const CashMovementTypeNames = {
  CashIn: 'cash_in',
  CashOut: 'cash_out',
} as const;
export type CashMovementTypeName = (typeof CashMovementTypeNames)[keyof typeof CashMovementTypeNames];

/** Словарь: Platform/Billing/ClubPlanContracts.cs */
export const ClubPlanErrorCodeNames = {
  TrialUsed: 'plan_trial_used',
  /** Сначала оплатить просроченное — потом снова на тариф за ПК. */
  OverdueInvoices: 'plan_overdue_invoices',
  NothingToPromise: 'plan_nothing_to_promise',
  PromiseUsed: 'plan_promise_used',
  /** Платформа выключила пробный период (ноль дней в условиях оплаты). */
  TrialUnavailable: 'plan_trial_unavailable',
  /** Платформа выключила обещанный платёж (ноль дней в условиях оплаты). */
  PromiseUnavailable: 'plan_promise_unavailable',
  AlreadyOnPlan: 'plan_already_on_plan',
  /** Отмечено больше ПК, чем разрешает тариф. */
  TooManyDevices: 'plan_devices_too_many',
  /** В списке не игровой ПК клуба или неподтверждённый. */
  UnknownDevice: 'plan_device_unknown',
} as const;
export type ClubPlanErrorCodeName = (typeof ClubPlanErrorCodeNames)[keyof typeof ClubPlanErrorCodeNames];

/** Словарь: Platform/Billing/ClubPlanContracts.cs */
export const ClubPlanKindNames = {
  Free: 'free',
  PerPc: 'per_pc',
  Trial: 'trial',
  /** Прежняя сетка тарифов: условия у поддержки, цену экран не показывает. */
  Legacy: 'legacy',
} as const;
export type ClubPlanKindName = (typeof ClubPlanKindNames)[keyof typeof ClubPlanKindNames];

/**
 * Отказы в отзыве о клубе.
 *
 * Словарь: Reviews/ClubReviewErrorCodeNames.cs
 */
export const ClubReviewErrorCodeNames = {
  AlreadyReviewed: 'already_reviewed',
  CommentTooLong: 'comment_too_long',
} as const;
export type ClubReviewErrorCodeName = (typeof ClubReviewErrorCodeNames)[keyof typeof ClubReviewErrorCodeNames];

/**
 * Коды отказа, общие для многих команд: повтор запроса, гонка версий, чужая организация.
 * Живут здесь, а не в каждом сервисе строкой: экраны переводят их по этим константам.
 *
 * Словарь: Common/CommonErrorCodeNames.cs
 */
export const CommonErrorCodeNames = {
  /** Тот же ключ повтора пришёл с другим запросом. */
  IdempotencyConflict: 'idempotency_conflict',
  /** Команда с деньгами пришла без ключа повтора. */
  IdempotencyKeyRequired: 'idempotency_key_required',
  /** Запись изменили с тех пор, как экран её прочитал. */
  VersionConflict: 'version_conflict',
  /** Ссылка ведёт в другую организацию. */
  OrganizationMismatch: 'organization_mismatch',
  /** Два действия встретились: это не принято, а первое могло пройти. Повтор с тем же ключом безопасен. */
  ConcurrentChange: 'concurrent_change',
  /** Строка длиннее, чем вмещает поле. */
  TooLong: 'too_long',
  /** Запрос нельзя разобрать: не тот тип, пустое обязательное поле, непригодный символ или дата. */
  InvalidRequest: 'invalid_request',
  /** Сбой сервера: в ответе есть traceId, по нему его находят в журнале. */
  ServerError: 'server_error',
} as const;
export type CommonErrorCodeName = (typeof CommonErrorCodeNames)[keyof typeof CommonErrorCodeNames];

/** Словарь: Consoles/ConsoleSeatContracts.cs */
export const ConsoleSeatErrorCodeNames = {
  /** На месте уже стоит ПК или консоль. */
  SeatTaken: 'console_seat_taken',
  SeatNotFound: 'console_seat_not_found',
} as const;
export type ConsoleSeatErrorCodeName = (typeof ConsoleSeatErrorCodeNames)[keyof typeof ConsoleSeatErrorCodeNames];

/**
 * Валюта денег клуба. Сегодня все клубы считают в сомони, и запись без своей валюты (новый
 * кошелёк, пустой отчёт, заявка без кода) получает её отсюда.
 *
 * Словарь: Billing/CurrencyCodes.cs
 */
export const CurrencyCodes = {
  /** Сомони. */
  Default: 'TJS',
} as const;
export type CurrencyCode = (typeof CurrencyCodes)[keyof typeof CurrencyCodes];

/**
 * Почему сервер не принял команду администратора.
 *
 * Словарь: Devices/DeviceCommandErrorCodeNames.cs
 */
export const DeviceCommandErrorCodeNames = {
  /** Такой команды нет — раньше сервер принимал любую строку, и агент отвечал «не умею». */
  UnknownType: 'unknown_command_type',
  /** На ПК идёт сессия: перезагружать, выключать и уводить в обслуживание нельзя. */
  ActiveSession: 'device_has_active_session',
  InvalidPayload: 'invalid_command_payload',
  /** Разбудить нельзя: ПК ещё ни разу не сообщил свой сетевой адрес. */
  WakeTargetUnknown: 'wake_target_unknown',
  /** Разбудить некому: в подсети этого ПК нет ни одного включённого соседа. */
  NoWakeHelper: 'no_wake_helper',
  /**
   * Киоск на ПК снят — это не игровое место: сессию на нём не начать, бронь не принять, а команды,
   * которым нужен игрок (блокировка, сообщение, выход, обслуживание), адресовать некому.
   */
  KioskRemoved: 'device_kiosk_removed',
  /** Тот же ключ повтора пришёл с другой командой: это не повтор, а ошибка клиента. */
  IdempotencyConflict: 'idempotency_conflict',
} as const;
export type DeviceCommandErrorCodeName = (typeof DeviceCommandErrorCodeNames)[keyof typeof DeviceCommandErrorCodeNames];

/**
 * Чем закончилась команда на устройстве — машинным именем, а не фразой.
 * Журнал команд читает администратор клуба на своём языке. Агент до этого присылал только
 * человеческую строку и присылал её по-английски («Workstation locked (nothing)»), и она
 * доезжала до экрана как есть. Имя исхода переводится на стороне клиента — тот же порядок, что
 * у кодов ошибок API: сервер отдаёт код, клиент решает, какими словами о нём сказать.
 * Строку-сообщение это не отменяет: она остаётся деталью для инженера.
 *
 * Словарь: Devices/DeviceCommandOutcomeNames.cs
 */
export const DeviceCommandOutcomeNames = {
  /** Команда принята, отдельного исхода у неё нет. */
  Accepted: 'accepted',
  /** Аренда принята, место открыто гостю. */
  LeaseAccepted: 'lease-accepted',
  /** Аренда продлена: сессия продолжается. */
  LeaseRefreshed: 'lease-refreshed',
  /** Машина заперта. */
  WorkstationLocked: 'workstation-locked',
  /**
   * «Запереть» относилось к сессии, которая на этом ПК уже не идёт: за ним сидит следующий гость.
   * Его не трогаем; для сервера та сессия окончена.
   */
  SessionNotRunning: 'session-not-running',
  /**
   * Агент не смог применить машинные политики: на самой машине ничего не изменилось. Раньше
   * такой исход сообщался как обычный успех — оператор видел «заблокировано» там, где
   * диспетчер задач остался доступен.
   */
  MachinePoliciesUnavailable: 'machine-policies-unavailable',
  /** Предупреждение показано на экране игрока. */
  WarningShown: 'warning-shown',
  /** Причина предупреждения агенту неизвестна — игрок ничего не увидел. */
  WarningReasonUnknown: 'warning-reason-unknown',
  /** Такой тип команды этот агент не исполняет. */
  CommandNotImplemented: 'command-not-implemented',
  /**
   * Исполнение сорвалось: диск, реестр, права. Агент обязан ответить и в этом случае — молчание
   * оператор читает как «команда где-то в пути», и ждать он будет бесконечно.
   */
  CommandExecutionFailed: 'command-execution-failed',
  /** В команде не было аренды сессии. */
  LeaseMissing: 'lease-missing',
  /** Аренду в команде не удалось прочитать. */
  LeaseUnreadable: 'lease-unreadable',
  /** Аренда не прошла проверку подписи или срока. */
  LeaseInvalid: 'lease-invalid',
  /** Windows перезагрузит ПК через десять секунд: ответ ушёл раньше. */
  RebootScheduled: 'reboot-scheduled',
  /** Windows выключит ПК через десять секунд. */
  ShutdownScheduled: 'shutdown-scheduled',
  /** На ПК идёт сессия: чужую игру агент не выключает и в обслуживание не уводит. */
  SessionInProgress: 'session-in-progress',
  /** Сосед отправил волшебный пакет. Проснулся ли ПК, скажет его сердцебиение. */
  WakePacketSent: 'wake-packet-sent',
  /** MAC или широковещательный адрес не годятся — или сосед уже в другой подсети. */
  WakeTargetInvalid: 'wake-target-invalid',
  MaintenanceStarted: 'maintenance-started',
  MaintenanceEnded: 'maintenance-ended',
  /** Выход игрока или сообщение переданы на экран ПК. */
  DeliveredToShell: 'delivered-to-shell',
  /** Экран игрока не запущен или не отвечает — передать некому. */
  ShellNotConnected: 'shell-not-connected',
  /** Профиля защиты у ПК пока нет — обновлять нечего. */
  NothingToRefresh: 'nothing-to-refresh',
  /** Профиль защиты перечитан и применён; что вышло по пунктам — в отчёте ПК. */
  ProtectionApplied: 'protection-applied',
  /** Профиль не удалось получить с сервера — ПК остаётся на прежнем. */
  ProtectionUnavailable: 'protection-unavailable',
} as const;
export type DeviceCommandOutcomeName = (typeof DeviceCommandOutcomeNames)[keyof typeof DeviceCommandOutcomeNames];

/**
 * Ключи тела команды ПК, о которых договариваются сервер и агент.
 *
 * Словарь: Devices/DeviceCommandTypeNames.cs
 */
export const DeviceCommandPayloadNames = {
  /**
   * DeviceCommandTypeNames.Lock с этим ключом и значением "true" только закрывает
   * экран: сессия жива (пауза, блокировка администратором, лимит долга), программы и входы гостя
   * остаются на месте. Агент, не знающий ключа, запирает по-старому.
   */
  KeepSession: 'keepSession',
} as const;
export type DeviceCommandPayloadName = (typeof DeviceCommandPayloadNames)[keyof typeof DeviceCommandPayloadNames];

/**
 * Где команда: ждёт, отдана агенту, устарела или агент уже ответил.
 *
 * Словарь: Devices/DeviceCommandStatusNames.cs
 */
export const DeviceCommandStatusNames = {
  Pending: 'Pending',
  /**
   * Отдана агенту и больше не отдаётся — у неповторяемых команд (перезагрузка, выключение,
   * пробуждение). Повторная выдача той же перезагрузки после перезапуска агента была бы петлёй.
   */
  Delivered: 'Delivered',
  /**
   * Неповторяемая команда пролежала дольше срока и не отдана: перезагрузка, пришедшая через три
   * дня после просьбы, хуже потерянной.
   */
  Expired: 'Expired',
  Accepted: 'Accepted',
  Rejected: 'Rejected',
  Failed: 'Failed',
  Completed: 'Completed',
} as const;
export type DeviceCommandStatusName = (typeof DeviceCommandStatusNames)[keyof typeof DeviceCommandStatusNames];

/** Словарь: Devices/DeviceCommandTypeNames.cs */
export const DeviceCommandTypeNames = {
  Lock: 'lock',
  Unlock: 'unlock',
  RefreshSessionLease: 'refresh-session-lease',
  /**
   * A non-blocking warning overlay pushed to the shell (e.g. fixed time almost
   * up, or an open tab approaching its credit limit).
   */
  Warn: 'warn',
  /** Перезагрузить ПК. Только без живой сессии; отдаётся агенту один раз. */
  Reboot: 'reboot',
  /** Выключить ПК. Только без живой сессии; отдаётся агенту один раз. */
  Shutdown: 'shutdown',
  /**
   * «Разбудить этот ПК» — так просит администратор, называя спящую машину. Выключенный ПК
   * команду не получит, поэтому сервер передаёт её соседу по подсети как WakeNeighbor.
   */
  Wake: 'wake',
  /**
   * Агенту: отправь волшебный пакет (6×FF + 16×MAC, UDP 9) в свою подсеть. В теле — mac,
   * broadcast и targetDeviceId. Администратор эту команду не шлёт — её собирает сервер из
   * Wake.
   */
  WakeNeighbor: 'wake-neighbor',
  /** Хост выходит из аккаунта игрока; сессия, если идёт, продолжается. */
  SignOut: 'sign-out',
  /** Сообщение игроку: окно поверх игры или полоса на экране блокировки. В теле — text. */
  Message: 'message',
  /** Режим обслуживания: игрокам вход закрыт. Право organization.devices.maintenance. */
  MaintenanceOn: 'maintenance-on',
  /** Вернуть ПК в зал из обслуживания. */
  MaintenanceOff: 'maintenance-off',
  /** Перечитать профиль защиты. */
  PolicyRefresh: 'policy-refresh',
} as const;
export type DeviceCommandTypeName = (typeof DeviceCommandTypeNames)[keyof typeof DeviceCommandTypeNames];

/** Словарь: Devices/DeviceCredentialHeaders.cs */
export const DeviceCredentialHeaders = {
  CredentialSecret: 'X-AFK4-Device-Credential',
} as const;
export type DeviceCredentialHeader = (typeof DeviceCredentialHeaders)[keyof typeof DeviceCredentialHeaders];

/**
 * Почему сервер не принял решение по устройству в очереди на подключение. Без кода Панель
 * показывала английскую фразу сервера или общее «данные не приняты».
 *
 * Словарь: Devices/DeviceEnrollmentErrorCodeNames.cs
 */
export const DeviceEnrollmentErrorCodeNames = {
  /** Устройство уже отклонили или удалили: одобрить его нельзя, только подключить заново. */
  NotApprovable: 'device_not_approvable',
  /** Устройство уже одобрено: отклонять поздно, его можно только удалить. */
  AlreadyApproved: 'device_already_approved',
  /** Устройство уже удалено. */
  AlreadyRemoved: 'device_already_removed',
} as const;
export type DeviceEnrollmentErrorCodeName = (typeof DeviceEnrollmentErrorCodeNames)[keyof typeof DeviceEnrollmentErrorCodeNames];

/** Словарь: Install/DeviceEnrollmentStateNames.cs */
export const DeviceEnrollmentStateNames = {
  Approved: 'approved',
  Pending: 'pending',
  Rejected: 'rejected',
  Removed: 'removed',
} as const;
export type DeviceEnrollmentStateName = (typeof DeviceEnrollmentStateNames)[keyof typeof DeviceEnrollmentStateNames];

/**
 * Худшая проблема ПК: код для карты и Панели, уровень — звать ли владельца.
 *
 * Словарь: Devices/DeviceHealthContracts.cs
 */
export const DeviceHealthIssueNames = {
  DiskFailing: 'disk_failing',
  DiskWarning: 'disk_warning',
  DiskHot: 'disk_hot',
  DiskWorn: 'disk_worn',
  GpuOverheating: 'gpu_overheating',
  GpuHot: 'gpu_hot',
  BoardHot: 'board_hot',
  LowDiskSpace: 'low_disk_space',
} as const;
export type DeviceHealthIssueName = (typeof DeviceHealthIssueNames)[keyof typeof DeviceHealthIssueNames];

/** Словарь: Devices/DeviceShellContextContracts.cs */
export const DeviceLiveSessionHoldNames = {
  /** Администратор поставил сессию на паузу. */
  Paused: 'paused',
  /**
   * В клубе отключали свет дольше получаса: время гостя возвращено, сессия ждёт его на паузе — продолжит
   * администратор.
   */
  PowerPaused: 'power-paused',
  /** Администратор заблокировал ПК посреди сессии. */
  Operator: 'operator',
} as const;
export type DeviceLiveSessionHoldName = (typeof DeviceLiveSessionHoldNames)[keyof typeof DeviceLiveSessionHoldNames];

/** Словарь: Devices/DevicePlayerSignInContracts.cs */
export const DevicePlayerSignInErrorCodeNames = {
  /**
   * Номер или ПИН-код не подошли. Причина не уточняется: «нет такого номера» — это ответ на
   * вопрос, кто в этой сети играет.
   */
  SignInRefused: 'sign_in_refused',
  /** С этого ПК слишком много неудачных попыток; ответ несёт, когда можно снова. */
  TooManyAttempts: 'too_many_attempts',
  /** На ПК идёт чужая сессия: вход верный, но открыть вошедшему нечего. */
  SessionNotYours: 'session_not_yours',
  /** Клуб закрыл этот ПК на обслуживание: входить на нём некуда. */
  DeviceInMaintenance: 'device_in_maintenance',
} as const;
export type DevicePlayerSignInErrorCodeName = (typeof DevicePlayerSignInErrorCodeNames)[keyof typeof DevicePlayerSignInErrorCodeNames];

/** Словарь: Devices/DeviceRealtimeEvents.cs */
export const DeviceRealtimeEvents = {
  DeviceStatusChanged: 'deviceStatusChanged',
  DeviceCommand: 'deviceCommand',
  DeviceCommandResult: 'deviceCommandResult',
  DeviceRegistered: 'deviceRegistered',
  SessionLifecycleChanged: 'sessionLifecycleChanged',
  ReservationChanged: 'reservationChanged',
  ShopOrderCreated: 'shopOrderCreated',
  ShopOrderUpdated: 'shopOrderUpdated',
  /** Устройству: человек отсканировал QR с монитора, забери заявку на вход. */
  PlayerSignInClaimed: 'playerSignInClaimed',
} as const;
export type DeviceRealtimeEvent = (typeof DeviceRealtimeEvents)[keyof typeof DeviceRealtimeEvents];

/** Словарь: Devices/DeviceRealtimeMethods.cs */
export const DeviceRealtimeMethods = {
  RegisterDeviceAsync: 'RegisterDeviceAsync',
  ReportCommandResultAsync: 'ReportCommandResultAsync',
} as const;
export type DeviceRealtimeMethod = (typeof DeviceRealtimeMethods)[keyof typeof DeviceRealtimeMethods];

/** Словарь: Install/DeviceRoleNames.cs */
export const DeviceRoleNames = {
  GamingPc: 'gaming_pc',
  ManagerWorkstation: 'manager_workstation',
  /**
   * Консоль на месте — без агента: сессию ведёт администратор, ПК не отпирается и не запирается,
   * сердцебиения нет. Запись устройства нужна, чтобы у сессии, кассы и отчётов было то же место,
   * что у ПК.
   */
  Console: 'console',
} as const;
export type DeviceRoleName = (typeof DeviceRoleNames)[keyof typeof DeviceRoleNames];

/**
 * Пути, по которым агент на ПК зовёт сервер ключом устройства. Шаблон (для `MapPost` на
 * сервере) и сборщик (для клиента) лежат рядом и собираются из одной строки: пока путь жил
 * литералом в двух местах, стороны расходились молча — см. Install.InstallRoutes.
 *
 * Словарь: Devices/DeviceRoutes.cs
 */
export const DeviceRoutes = {
  HeartbeatTemplate: '/api/devices/{deviceId:guid}/heartbeat',
  SelfRotateTemplate: '/api/devices/{deviceId:guid}/credentials/self-rotate',
  CommandResultTemplate: '/api/devices/{deviceId:guid}/commands/{commandId:guid}/result',
  SessionReconciliationTemplate: '/api/devices/{deviceId:guid}/session-reconciliation',
  InstalledAppsReportTemplate: '/api/devices/{deviceId:guid}/installed-apps/report',
  AssistanceRequestTemplate: '/api/devices/{deviceId:guid}/assistance-request',
  PlayerSignInTemplate: '/api/devices/{deviceId:guid}/player-sign-in',
  RedeemSignInClaimTemplate: '/api/devices/{deviceId:guid}/sign-in-claims/{claimId:guid}/redeem',
  UpdatesCheckTemplate: '/api/devices/{deviceId:guid}/updates/check',
  UpdatesStatusTemplate: '/api/devices/{deviceId:guid}/updates/status',
} as const;
export type DeviceRoute = (typeof DeviceRoutes)[keyof typeof DeviceRoutes];

/** Словарь: Devices/DeviceShellContextContracts.cs */
export const DeviceSessionOwnerKindNames = {
  /** Живой сессии на ПК нет. */
  None: 'none',
  /** Сессия без счёта игрока — посадили у стойки. */
  Guest: 'guest',
  /** Сессия на счёте игрока. */
  Player: 'player',
} as const;
export type DeviceSessionOwnerKindName = (typeof DeviceSessionOwnerKindNames)[keyof typeof DeviceSessionOwnerKindNames];

/**
 * Причины предупреждения игроку (DeviceCommandTypeNames.Warn, поле reason в теле).
 * Агент показывает только эти: придумывать за сервер, чем пугать игрока, он не вправе. Поэтому и
 * сервер другой причины не принимает — раньше она доезжала до ПК, агент отвечал отказом, а Панель
 * считала сообщение ушедшим.
 *
 * Словарь: Devices/DeviceWarnReasonNames.cs
 */
export const DeviceWarnReasonNames = {
  TimeAlmostUp: 'time-almost-up',
  CreditLimit: 'credit-limit',
  LowBalance: 'low-balance',
} as const;
export type DeviceWarnReasonName = (typeof DeviceWarnReasonNames)[keyof typeof DeviceWarnReasonNames];

/** Словарь: Devices/DeviceHealthContracts.cs */
export const DiskHealthNames = {
  Healthy: 'healthy',
  Warning: 'warning',
  Unhealthy: 'unhealthy',
} as const;
export type DiskHealthName = (typeof DiskHealthNames)[keyof typeof DiskHealthNames];

/**
 * Ступень лестницы, на которой принято решение о фиче.
 *
 * Словарь: Platform/Features/FeatureContracts.cs
 */
export const FeatureDecisionLevels = {
  Override: 'override',
  Plan: 'plan',
  Default: 'default',
} as const;
export type FeatureDecisionLevel = (typeof FeatureDecisionLevels)[keyof typeof FeatureDecisionLevels];

/**
 * Коды отказов. Ответ на заявку по чужому номеру намеренно одинаков всегда — по нему нельзя
 * узнать, зарегистрирован ли номер в сети.
 *
 * Словарь: Friends/FriendDtos.cs
 */
export const FriendRefusalCodes = {
  Self: 'friend_self',
  AlreadyFriends: 'friend_already',
  RequestExists: 'friend_request_exists',
  NoSuchRequest: 'friend_request_unknown',
} as const;
export type FriendRefusalCode = (typeof FriendRefusalCodes)[keyof typeof FriendRefusalCodes];

/**
 * Что с дружбой прямо сейчас.
 *
 * Словарь: Friends/FriendDtos.cs
 */
export const FriendshipStateNames = {
  /** Позвали, ответа ещё нет. */
  Pending: 'pending',
  Accepted: 'accepted',
  /** Отказали. Строка остаётся, чтобы человека не звали второй раз. */
  Declined: 'declined',
} as const;
export type FriendshipStateName = (typeof FriendshipStateNames)[keyof typeof FriendshipStateNames];

/** Словарь: Games/GameCacheContracts.cs */
export const GameCacheNames = {
  /** По этому имени Steam сам находит кеш в сети клуба; если кеш не отвечает, качает из интернета. */
  SteamDiscoveryHost: 'lancache.steamcontent.com',
  /** Проверка живости LANCache (контейнер monolithic): отвечает 204 и заголовком X-LanCache-Processed-By. */
  HeartbeatPath: '/lancache-heartbeat',
  HeartbeatHeader: 'X-LanCache-Processed-By',
} as const;
export type GameCacheName = (typeof GameCacheNames)[keyof typeof GameCacheNames];

/**
 * Чем запускается игра (спека оболочки, §6.6). Путь к лаунчеру на каждом ПК свой — его находит
 * агент; сервер хранит только что запускать.
 *
 * Словарь: Games/GameLibraryContracts.cs
 */
export const GameLaunchKindNames = {
  /** Через Steam по AppID: `steam.exe -applaunch 730`. */
  Steam: 'steam',
  /** Через Epic Games Launcher по имени приложения: `Fortnite`. */
  Epic: 'epic',
  /** Через Riot Client по продукту: `league_of_legends`, `valorant`. */
  Riot: 'riot',
  /** Через Battle.net по коду игры: `WoW`, `Pro`. */
  BattleNet: 'battlenet',
  /** Своим exe по пути на ПК. */
  Executable: 'exe',
} as const;
export type GameLaunchKindName = (typeof GameLaunchKindNames)[keyof typeof GameLaunchKindNames];

/** Словарь: Games/GameLibraryContracts.cs */
export const GameLibraryErrorCodeNames = {
  InvalidGame: 'invalid_game',
  CatalogGameNotFound: 'catalog_game_not_found',
  LibraryFull: 'game_library_full',
  InvalidInGameAccess: 'invalid_in_game_access',
} as const;
export type GameLibraryErrorCodeName = (typeof GameLibraryErrorCodeNames)[keyof typeof GameLibraryErrorCodeNames];

/** Словарь: Players/GuestImportContracts.cs */
export const GuestImportIssueNames = {
  InvalidPhone: 'invalid_phone',
  MissingName: 'missing_name',
  NegativeAmount: 'negative_amount',
  /** Тот же номер уже встречался выше в этом файле. */
  DuplicateInFile: 'duplicate_in_file',
  /** Гостю уже переносили остатки — второй перенос удвоил бы деньги. */
  AlreadyImported: 'already_imported',
} as const;
export type GuestImportIssueName = (typeof GuestImportIssueNames)[keyof typeof GuestImportIssueNames];

/** Словарь: Devices/DeviceHardwareContracts.cs */
export const HardwareComponentNames = {
  Cpu: 'cpu',
  Memory: 'memory',
  Gpu: 'gpu',
  Motherboard: 'motherboard',
  Disk: 'disk',
  PhysicalDisk: 'physical_disk',
  Monitor: 'monitor',
} as const;
export type HardwareComponentName = (typeof HardwareComponentNames)[keyof typeof HardwareComponentNames];

/**
 * Как игрок во время игры добирается до клуба: продлить, бар, позвать администратора
 * (docs/design/2026-12-20-player-shell-journey.md, §5). Хранится у игры; Auto решает
 * по лаунчеру и античиту через InGameAccess.Resolve.
 *
 * Словарь: Games/GameLibraryContracts.cs
 */
export const InGameAccessNames = {
  /** Решает правило: Steam — оверлей Steam, без античита — окно клуба, с античитом — переключение. */
  Auto: 'auto',
  /** Страница клуба во встроенном браузере оверлея Steam (Shift+Tab). Античит Steam-оверлей пропускает. */
  SteamOverlay: 'steam_overlay',
  /** Своё окно клуба поверх игры. Только для игр без античита: старые и пиратские сборки, CS 1.6, Generals. */
  ClubOverlay: 'club_overlay',
  /** Поверх игры ничего: сочетание клавиш сворачивает игру и выводит оболочку, как рабочий стол. */
  SwitchScreen: 'switch_screen',
} as const;
export type InGameAccessName = (typeof InGameAccessNames)[keyof typeof InGameAccessNames];

/**
 * Машинные имена отказов установки. Нужны затем, что мастер установки говорит на трёх языках, а
 * текст отказа с сервера — всегда английский: показать его человеку у ПК нельзя, а назвать
 * причину своими словами по коду — можно.
 *
 * Словарь: Install/InstallErrorCodeNames.cs
 */
export const InstallErrorCodeNames = {
  /** На выбранное место уже привязан другой ПК. */
  SeatOccupied: 'seat_occupied',
  /**
   * Место держит прежняя запись этой же машины, но на ней не закрыта сессия гостя (ПК упал посреди
   * сессии, его переустановили). Запись с деньгами в работе сервер сам не снимает.
   */
  SeatSessionActive: 'seat_session_active',
  /**
   * Код установки не подходит: неизвестен, истёк, отозван или исчерпан. Одна причина на все
   * четыре: угадывающему код не надо подсказывать, какой из них был почти верным.
   */
  InstallCodeInvalid: 'install_code_invalid',
} as const;
export type InstallErrorCodeName = (typeof InstallErrorCodeNames)[keyof typeof InstallErrorCodeNames];

/**
 * Пути установочного потока, общие для мастера и сервера. Один источник правды намеренно: пока
 * путь жил строкой в двух местах, мастер слал на `/api/install/auth/*`, сервер отвечал только
 * под `/api/organizations/{id}/install/auth/*`, и обе стороны были покрыты зелёными тестами —
 * каждая проверяла себя, а не стык. На живом API это было 404.
 * Организацию эндпоинты берут из токена, но в пути она обязательна: в этом проекте у всех
 * организационных маршрутов канонический префикс, и он стережётся архитектурным тестом.
 *
 * Словарь: Install/InstallRoutes.cs
 */
export const InstallRoutes = {
  /** Тихая установка по коду: организации в пути нет — её называет сам код. */
  CodeEnroll: '/api/install/code/enroll',
} as const;
export type InstallRoute = (typeof InstallRoutes)[keyof typeof InstallRoutes];

/**
 * Машинные имена отказов по каталогу склада: категории, товары, штрихкоды. См.
 * Pos.PosErrorCodeNames — та же причина: имя или код уже заняты соседней записью,
 * и форма не проверяет это заранее.
 *
 * Словарь: Inventory/InventoryErrorCodeNames.cs
 */
export const InventoryErrorCodeNames = {
  /** Остаток изменился, пока товар пересчитывали. */
  StockChanged: 'stock_changed',
  /** Категория с таким именем в филиале уже есть. */
  CategoryNameTaken: 'product_category_name_taken',
  /** Товар с таким артикулом в филиале уже есть. */
  SkuTaken: 'product_sku_taken',
  /** Этот штрихкод уже привязан к другому товару. */
  BarcodeAlreadyBound: 'barcode_already_bound',
  CurrencyMismatch: 'inventory_currency_mismatch',
} as const;
export type InventoryErrorCodeName = (typeof InventoryErrorCodeNames)[keyof typeof InventoryErrorCodeNames];

/** Словарь: Platform/Billing/InvoiceKindNames.cs */
export const InvoiceKindNames = {
  Subscription: 'subscription',
  Proration: 'proration',
  /** Manually issued charge outside the subscription: setup, hardware, extra service. */
  OneOff: 'one_off',
  /** Money owed back to the club. Carries a negative amount so the balance is arithmetic. */
  Credit: 'credit',
} as const;
export type InvoiceKindName = (typeof InvoiceKindNames)[keyof typeof InvoiceKindNames];

/** Словарь: Platform/Billing/InvoiceStatusNames.cs */
export const InvoiceStatusNames = {
  Issued: 'issued',
  Paid: 'paid',
  Void: 'void',
  Overdue: 'overdue',
} as const;
export type InvoiceStatusName = (typeof InvoiceStatusNames)[keyof typeof InvoiceStatusNames];

/** Словарь: Players/LauncherSignInContracts.cs */
export const LauncherSignInErrorCodeNames = {
  SessionNotOnDevice: 'launcher_sign_in_session_not_on_device',
  NotAllowed: 'launcher_sign_in_not_allowed',
  PayloadTooLarge: 'launcher_sign_in_payload_too_large',
  UnknownLauncher: 'launcher_sign_in_unknown_launcher',
} as const;
export type LauncherSignInErrorCodeName = (typeof LauncherSignInErrorCodeNames)[keyof typeof LauncherSignInErrorCodeNames];

/**
 * Лаунчеры, вход в которые агент может хранить за аккаунтом игрока (§3 дизайна). Сначала только
 * Steam: остальные хранят вход иначе, и каждый проверяется на живом ПК отдельно.
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const LauncherSignInNames = {
  Steam: 'steam',
} as const;
export type LauncherSignInName = (typeof LauncherSignInNames)[keyof typeof LauncherSignInNames];

/** Словарь: Players/LauncherSignInContracts.cs */
export const LauncherSignInRoutes = {
  Mine: '/api/me/launcher-sign-ins',
  DeviceTemplate: '/api/devices/{deviceId:guid}/launcher-sign-ins',
} as const;
export type LauncherSignInRoute = (typeof LauncherSignInRoutes)[keyof typeof LauncherSignInRoutes];

/**
 * Почему сервер не принял правку схемы залов и мест. Раньше отказ ехал английской фразой
 * («Zone must be empty before deletion.»), и владелец не понимал, что делать дальше: Панель
 * показывала одно «данные не приняты». По коду она называет причину и следующий шаг.
 *
 * Словарь: Layout/LayoutErrorCodeNames.cs
 */
export const LayoutErrorCodeNames = {
  /** Зала нет: его удалили в другом окне или он из другого филиала. */
  ZoneNotFound: 'zone_not_found',
  /** В филиале уже есть зал с таким названием. */
  ZoneNameTaken: 'zone_name_taken',
  /** В зале есть места: удалять можно только пустой зал. */
  ZoneNotEmpty: 'zone_not_empty',
  /** Места нет: его удалили в другом окне или оно из другого филиала. */
  SeatNotFound: 'seat_not_found',
  /** В зале уже есть место с таким названием. */
  SeatNameTaken: 'seat_name_taken',
  /** К месту привязано устройство: сначала его надо отвязать. */
  SeatHasDevice: 'seat_has_device',
  /** На месте уже были сессии: удалить его нельзя, история нужна отчётам. */
  SeatHasSessionHistory: 'seat_has_session_history',
} as const;
export type LayoutErrorCodeName = (typeof LayoutErrorCodeNames)[keyof typeof LayoutErrorCodeNames];

/** Словарь: Billing/LedgerAccountTypeNames.cs */
export const LedgerAccountTypeNames = {
  Wallet: 'wallet',
  Debt: 'debt',
  PackageTime: 'package_time',
  BonusTime: 'bonus_time',
  /**
   * Наличные гостя без аккаунта: запись за игру, оплаченную деньгами у стойки. Ни кошелька, ни
   * долга у гостя нет, поэтому на балансы игроков эти записи не влияют; нужны они отчётам —
   * выручка за игру считается по журналу, а не по кассе.
   */
  Cash: 'cash',
} as const;
export type LedgerAccountTypeName = (typeof LedgerAccountTypeNames)[keyof typeof LedgerAccountTypeNames];

/** Словарь: Billing/LedgerEntryTypeNames.cs */
export const LedgerEntryTypeNames = {
  TopUp: 'top_up',
  GameplayCharge: 'gameplay_charge',
  PackagePurchase: 'package_purchase',
  PackageConsumption: 'package_consumption',
  BonusGrant: 'bonus_grant',
  BonusConsumption: 'bonus_consumption',
  Refund: 'refund',
  ManualCorrection: 'manual_correction',
  PostpaidDebt: 'postpaid_debt',
  DebtPayment: 'debt_payment',
  WalletPayment: 'wallet_payment',
  Reversal: 'reversal',
  Cashback: 'cashback',
  /** Деньги за приведённого друга — платит клуб, обоим сразу. */
  ReferralBonus: 'referral_bonus',
  /**
   * Заморозка под бронь: деньги остаются игроку, но потратить их второй раз уже нельзя.
   * Оплатой не становится никогда — только снимается реверсом.
   */
  ReservationHold: 'reservation_hold',
  /**
   * Удержанная за неявку предоплата — выручка клуба, а не «деньги, которые не вернулись».
   * Пишется только если филиал так решил, и всегда после снятия заморозки.
   */
  ReservationNoShowFee: 'reservation_no_show_fee',
  /** Взнос за участие в событии клуба — списывается при записи. */
  TournamentEntryFee: 'tournament_entry_fee',
  /**
   * Возврат взноса: игрок снялся до начала или клуб отменил событие. Отдельно от общего
   * возврата, чтобы в выписке было видно, за что деньги вернулись.
   */
  TournamentEntryRefund: 'tournament_entry_refund',
  /**
   * Приз турнира, выплаченный деньгами (на кошелёк или наличными): клуб отдаёт часть собранных взносов
   * и вычитает её из выручки «Турниры». Приз не деньгами (вещь, время в клубе) сюда не пишется.
   */
  TournamentPrize: 'tournament_prize',
  /** Чаевые администратору смены с кошелька игрока. Не выручка клуба: клуб их должен сотруднику. */
  Tip: 'tip',
  /**
   * Начальный остаток из прежней программы клуба: деньги гость заплатил туда, клуб берёт долг на
   * себя. Не выручка и не наличные смены.
   */
  OpeningBalance: 'opening_balance',
  /** Подарок клуба на день рождения игрока — на кошелёк, как кешбэк и бонус за друга. */
  BirthdayBonus: 'birthday_bonus',
} as const;
export type LedgerEntryTypeName = (typeof LedgerEntryTypeNames)[keyof typeof LedgerEntryTypeNames];

/** Словарь: Updates/LocalUpdateCoordinationMessage.cs */
export const LocalUpdateCoordinationOperations = {
  QueryState: 'query-state',
  RequestShutdown: 'request-shutdown',
} as const;
export type LocalUpdateCoordinationOperation = (typeof LocalUpdateCoordinationOperations)[keyof typeof LocalUpdateCoordinationOperations];

/** Словарь: Updates/LocalUpdateCoordinationMessage.cs */
export const LocalUpdateCoordinationStatuses = {
  NotRunning: 'not-running',
  Idle: 'idle',
  CriticalCommandActive: 'critical-command-active',
  ShutdownAcknowledged: 'shutdown-acknowledged',
  Rejected: 'rejected',
} as const;
export type LocalUpdateCoordinationStatus = (typeof LocalUpdateCoordinationStatuses)[keyof typeof LocalUpdateCoordinationStatuses];

/** Словарь: Media/MediaPurposeNames.cs */
export const MediaPurposeNames = {
  BranchLogo: 'branch-logo',
  /**
   * Логотип клуба целиком: его показывают приложение игрока, витрина и экран игрового ПК.
   * Отдельно от логотипа зала — у сети он один, а залов много.
   */
  OrganizationLogo: 'organization-logo',
  /** Фото зала для витрины клуба в приложении игрока. */
  BranchCover: 'branch-cover',
  /** Остальные фото зала: их несколько, и новая загрузка не заменяет прежние. */
  BranchGallery: 'branch-gallery',
  /** Картинка новости: её показывают приложение игрока и витрина свободного ПК. */
  NewsImage: 'news-image',
  /** Фото товара бара — для витрины ПК и меню бара. */
  ProductImage: 'product-image',
} as const;
export type MediaPurposeName = (typeof MediaPurposeNames)[keyof typeof MediaPurposeNames];

/**
 * The closed registry of notification template keys. Callers reference these constants rather
 * than literal strings so a typo is a compile error, and the server's EmbeddedTemplateProvider
 * validates All at startup so a template missing from locales/*.json (keys notify.*) is a startup error rather
 * than a silent runtime drop. Trigger integrations (§7 of the spec) add their keys here.
 * Лежит в контрактах, потому что ключ ходит по сети: приложение игрока по
 * PlayerNotificationDto.TemplateKey и по пушу выбирает значок и экран.
 *
 * Словарь: Notifications/NotificationTemplateKeys.cs
 */
export const NotificationTemplateKeys = {
  /** Trivial end-to-end probe template shipped with the core backbone (Stage 1). */
  Test: 'notification.test',
  /** Self-service password reset for a staff/owner account (Stage 3). */
  StaffPasswordReset: 'staff.password_reset',
  /** SMS phone verification code for staff registration (Phase B). */
  StaffPhoneVerification: 'staff.phone_verification',
  /** SMS phone verification code for a player confirming their own number. */
  PlayerPhoneVerification: 'player.phone_verification',
  /** SMS sign-in code for a player entering without a PIN. */
  PlayerSignInCode: 'player.sign_in_code',
  /** SMS на прежний номер: номер аккаунта сменили. Если это не владелец, он узнает сразу. */
  PlayerPhoneChanged: 'player.phone_changed',
  /** SMS password-reset code for a staff/owner account (Phase D). */
  StaffPasswordResetSms: 'staff.password_reset_sms',
  /** Owner invite email carrying the invite code/link (Stage 3). */
  OrganizationOwnerInvite: 'owner.invite',
  /** Staff invite email carrying the invite code; invitee sets their own password on accept (Stage 3, additive). */
  StaffInvite: 'staff.invite',
  /** Приглашение сотрудника коротким кодом. Основной путь: почта есть не у каждого. */
  StaffInviteSms: 'staff.invite_sms',
  /** Invoice issued to the organization owner (Stage 4 billing trigger). */
  InvoiceIssued: 'invoice.issued',
  /** Invoice payment receipt to the organization owner (Stage 4 billing trigger). */
  InvoicePaid: 'invoice.paid',
  /** Invoice overdue dunning notice to the organization owner (Stage 4 billing trigger). */
  InvoiceOverdue: 'invoice.overdue',
  /** Pre-due reminder sent ahead of the invoice due date (Stage 4 billing trigger). */
  InvoiceDueSoon: 'invoice.due_soon',
  /** Shift cash-variance alert to the organization owner (Stage 5 operational trigger). */
  ShiftDiscrepancy: 'shift.discrepancy',
  /** Low-stock alert to the organization owner when stock-on-hand reaches the reorder threshold (Stage 5 operational trigger). */
  LowStock: 'inventory.low_stock',
  /** Daily owner summary digest — revenue, shifts and cash discrepancies for the prior day (Stage 5 digest trigger). */
  OwnerDailySummary: 'owner.daily_summary',
  /** Ответы бота AFK4.NET в Telegram: чат привязан, отвязан, ссылка не подошла. */
  TelegramLinked: 'telegram.linked',
  TelegramUnlinked: 'telegram.unlinked',
  TelegramLinkExpired: 'telegram.link_expired',
  /** Итоги закрытой смены и сводка филиала за вчера — в Telegram тем, кто подключил отчёты. */
  ShiftClosed: 'shift.closed',
  BranchDailySummary: 'branch.daily_summary',
  /** В клубе отключали свет: ПК выключились разом, гостям вернули время (Telegram). */
  PowerOutage: 'branch.power_outage',
  /** ПК критично болен (docs/operations/pc-health.md): диск отказывает или видеокарта перегревается. */
  DeviceDiskFailing: 'device.disk_failing',
  DeviceGpuOverheating: 'device.gpu_overheating',
  /** Игровые ПК филиала замолчали (Telegram): не по команде и не из-за отключения света. */
  DeviceOffline: 'device.offline',
  /** Офлайн-журнал стойки дослан на сервер: что принято и что отклонено (Telegram). */
  OfflineJournalSynced: 'branch.offline_journal_synced',
  /** Platform announcement (severity warning or above) delivered to the organization owner (Wave D §3). */
  PlatformAnnouncement: 'platform.announcement',
  /** Scheduled report digest — a recurring CSV report delivered to the owner as an attachment (Stage 5 digest trigger). */
  ScheduledReport: 'report.scheduled',
  /** Пуш игроку: до конца оплаченного времени осталось немного, ещё можно продлить. */
  PlayerSessionEnding: 'player.session_ending',
  /** Пуш игроку: до брони остался час. */
  PlayerReservationSoon: 'player.reservation_soon',
  /** Пуш игроку: заявку на пополнение подтвердили, деньги на балансе. */
  PlayerBalanceToppedUp: 'player.balance_topped_up',
  /** Пуш игроку: заказ из бара собран и его несут за место. */
  PlayerOrderReady: 'player.order_ready',
  /** Пуш игроку: клуб подтвердил заявку на бронь. */
  PlayerReservationConfirmed: 'player.reservation_confirmed',
  /** Пуш игроку: клуб отказал в брони, деньги разморожены. */
  PlayerReservationRejected: 'player.reservation_rejected',
  /** Пуш игроку: клуб подарил деньги на день рождения. */
  PlayerBirthdayGift: 'player.birthday_gift',
  /** Пуш игроку: клуб впервые ответил на его отзыв. */
  PlayerReviewReplied: 'player.review_replied',
} as const;
export type NotificationTemplateKey = (typeof NotificationTemplateKeys)[keyof typeof NotificationTemplateKeys];

/** Словарь: Platform/Organizations/OffboardingContracts.cs */
export const OffboardingErrorCodes = {
  NotDeletionPending: 'not_deletion_pending',
  PurgeNotDue: 'purge_not_due',
  SlugMismatch: 'slug_mismatch',
  OrganizationPurged: 'organization_purged',
} as const;
export type OffboardingErrorCode = (typeof OffboardingErrorCodes)[keyof typeof OffboardingErrorCodes];

/** Словарь: Sessions/OfflineJournalContracts.cs */
export const OfflineJournalKindNames = {
  SessionStarted: 'session_started',
  SessionExtended: 'session_extended',
  SessionEnded: 'session_ended',
  Sale: 'sale',
  ShiftClosed: 'shift_closed',
  ShiftOpened: 'shift_opened',
} as const;
export type OfflineJournalKindName = (typeof OfflineJournalKindNames)[keyof typeof OfflineJournalKindNames];

/** Словарь: Sessions/OfflineJournalContracts.cs */
export const OfflineJournalRejectionNames = {
  /** Смену, в которую брали деньги, уже закрыли: задним числом в неё не пишем. */
  ShiftClosed: 'offline_shift_closed',
  /** Место, ПК, смена или сессия — не из этого филиала или их нет. */
  UnknownTarget: 'offline_unknown_target',
  /** Запись не по правилам: вид, минуты, сумма, валюта. */
  Invalid: 'offline_record_invalid',
  /** У того, кто досылает журнал, нет права на эту операцию (продать, открыть или закрыть смену). */
  NotAllowed: 'offline_not_allowed',
  /** Открыть смену без связи нельзя: в филиале уже открыта другая. */
  ShiftAlreadyOpen: 'offline_shift_already_open',
  /**
   * Запись несколько раз подряд столкнулась с параллельной записью сервера (место занято, номер чека
   * взят) и не легла. Окончательный отказ: запись хранится у сервера целиком, владелец её видит, а
   * остальные записи журнала не ждут.
   */
  Conflict: 'offline_conflict',
} as const;
export type OfflineJournalRejectionName = (typeof OfflineJournalRejectionNames)[keyof typeof OfflineJournalRejectionNames];

/** Словарь: Sessions/OfflineJournalContracts.cs */
export const OfflineJournalStatusNames = {
  Applied: 'applied',
  Duplicate: 'duplicate',
  /**
   * Отказ окончательный: повтор не поможет. Запись всё равно хранится у сервера целиком — деньги,
   * взятые без связи, не теряются, их видит владелец.
   */
  Rejected: 'rejected',
  /** Отклонённую запись убрал человек (провёл её сам или денег не было), с причиной в аудите. */
  Dismissed: 'dismissed',
} as const;
export type OfflineJournalStatusName = (typeof OfflineJournalStatusNames)[keyof typeof OfflineJournalStatusNames];

/** Словарь: Sessions/OfflineLeaseContracts.cs */
export const OfflineLeaseKeyErrorCodeNames = {
  /** Имя ключа занято другим ключом в этом филиале. */
  Conflict: 'offline_key_conflict',
  /** Ключ с этим именем отозван — Панель создаёт новый. */
  Revoked: 'offline_key_revoked',
  /** Не ключ P-256 в PEM или имя не по правилам. */
  Invalid: 'offline_key_invalid',
  /** Действующих ключей в филиале слишком много: старые надо отозвать. */
  Limit: 'offline_key_limit',
} as const;
export type OfflineLeaseKeyErrorCodeName = (typeof OfflineLeaseKeyErrorCodeNames)[keyof typeof OfflineLeaseKeyErrorCodeNames];

/**
 * Почему ПК отказал офлайн-аренде.
 *
 * Словарь: Sessions/OfflineLeaseContracts.cs
 */
export const OfflineSeatRefusalCodes = {
  NotOfflineLease: 'not_offline_lease',
  LeaseInvalid: 'lease_invalid',
  NeverOnline: 'never_online',
  PcOnline: 'pc_online',
  OtherSession: 'other_session',
  StaleLease: 'stale_lease',
  NoSession: 'no_session',
  PcRefused: 'pc_refused',
} as const;
export type OfflineSeatRefusalCode = (typeof OfflineSeatRefusalCodes)[keyof typeof OfflineSeatRefusalCodes];

/**
 * Машинные имена отказов при подключении админки клуба к клубу.
 * Этот экран человек видит раньше всего остального — до входа, до языка интерфейса он уже
 * выбран. Английская фраза сервера («OrganizationSlug must contain only lowercase letters…»)
 * доезжала до него дословно: непонятно и похоже на поломку программы.
 *
 * Словарь: Platform/Operator/OperatorConnectionErrorCodeNames.cs
 */
export const OperatorConnectionErrorCodeNames = {
  /** Не указано ни адреса клуба и филиала, ни кода подключения. */
  InputMissing: 'connection_input_missing',
  /** Указано и то и другое сразу. */
  InputAmbiguous: 'connection_input_ambiguous',
  /** Адрес клуба или филиала записан не по формату. */
  SlugInvalid: 'connection_slug_invalid',
  /** Код подключения пустой. */
  SetupCodeRequired: 'setup_code_required',
  /** Кодом подключения уже воспользовались или его отозвали. */
  SetupCodeNotUsable: 'setup_code_not_usable',
} as const;
export type OperatorConnectionErrorCodeName = (typeof OperatorConnectionErrorCodeNames)[keyof typeof OperatorConnectionErrorCodeNames];

/** Словарь: Platform/Operator/ResolveOperatorConnectionResponse.cs */
export const OperatorConnectionResolutionSources = {
  Slug: 'slug',
  SetupCode: 'setup_code',
} as const;
export type OperatorConnectionResolutionSource = (typeof OperatorConnectionResolutionSources)[keyof typeof OperatorConnectionResolutionSources];

/** Словарь: Identity/AccountActivation/OrganizationOwnerInviteStatusNames.cs */
export const OrganizationOwnerInviteStatusNames = {
  Pending: 'pending',
  Accepted: 'accepted',
  Revoked: 'revoked',
  Expired: 'expired',
} as const;
export type OrganizationOwnerInviteStatusName = (typeof OrganizationOwnerInviteStatusNames)[keyof typeof OrganizationOwnerInviteStatusNames];

/** Словарь: Identity/OrganizationPermissionNames.cs */
export const OrganizationPermissionNames = {
  DispatchDeviceCommand: 'organization.devices.commands.dispatch',
  /**
   * Увести ПК в обслуживание и вернуть в зал. Отдельно от прочих команд: обслуживание закрывает
   * машину для игроков, и решать это — не каждому, кто может её перезапереть.
   */
  MaintainDevice: 'organization.devices.maintenance',
  ViewDeviceCommandStatus: 'organization.devices.commands.status.view',
  RotateDeviceCredential: 'organization.devices.credentials.rotate',
  RevokeDeviceCredential: 'organization.devices.credentials.revoke',
  AssignDeviceSeat: 'organization.devices.seat_assignment.assign',
  ViewDeviceDetail: 'organization.devices.detail.view',
  InstallDevice: 'organization.devices.install',
  ViewFloorMap: 'organization.floor_map.view',
  ManageLayout: 'organization.layout.manage',
  StartSession: 'organization.sessions.start',
  ExtendSession: 'organization.sessions.extend',
  /** Поставить сессию на паузу и снять её. Право того же круга, что продление: обе правят время. */
  PauseSession: 'organization.sessions.pause',
  TransferSession: 'organization.sessions.transfer',
  EndSession: 'organization.sessions.end',
  ViewSession: 'organization.sessions.view',
  CreatePlayerAccount: 'organization.players.create',
  ViewPlayers: 'organization.players.view',
  ViewBilling: 'organization.billing.view',
  TopUpWallet: 'organization.billing.wallet.top_up',
  RefundLedgerEntry: 'organization.billing.refund',
  ManualLedgerCorrection: 'organization.billing.manual_correction',
  PayDebt: 'organization.billing.debt.pay',
  /** Anti-fraud (§5.2/D2): approve an over-threshold high-risk money action raised by another actor. */
  ApproveMoneyAction: 'organization.billing.money_action.approve',
  ViewSubscription: 'organization.billing.subscription.view',
  /**
   * Сменить тариф клуба, начать пробный период, взять обещанный платёж. Это обязательство
   * платить — только у владельца.
   */
  ManageSubscription: 'organization.billing.subscription.manage',
  /**
   * Перенести гостей с балансами из прежней программы. Это деньги, которые клуб берёт на себя, —
   * только у владельца.
   */
  ImportPlayers: 'organization.players.import',
  ManageTariffs: 'organization.tariffs.manage',
  ViewTariffs: 'organization.tariffs.view',
  ManagePackages: 'organization.packages.manage',
  ViewPackages: 'organization.packages.view',
  PurchasePackage: 'organization.packages.purchase',
  OpenShift: 'organization.shifts.open',
  CloseShift: 'organization.shifts.close',
  /**
   * Закрыть СВОЮ смену — ту, которую сам и открыл. Узкое подмножество CloseShift.
   * Контроль от этого не слабеет: сверка кассы обязательна для всех (CountedCash), а
   * расхождение сверх допуска филиала по-прежнему требует подписи второго человека, который
   * не открывал и не закрывает смену (§5.7, EfShiftService). То есть «закрыть поверх
   * недостачи» в одиночку нельзя было и не станет можно.
   * Без этого права ночной кассир, которого гейт после входа ЗАСТАВИЛ открыть смену, не мог
   * её закрыть: в шесть утра он один, а закрывать обязан кто-то другой.
   */
  CloseOwnShift: 'organization.shifts.close_own',
  ViewShift: 'organization.shifts.view',
  ManageShiftCash: 'organization.shifts.cash.manage',
  ViewReports: 'organization.reports.view',
  ViewReservations: 'organization.reservations.view',
  ManageReservations: 'organization.reservations.manage',
  ManagePosCatalog: 'organization.pos.catalog.manage',
  CreatePosSale: 'organization.pos.sales.create',
  PayPosSale: 'organization.pos.sales.pay',
  RefundPosSale: 'organization.pos.sales.refund',
  VoidPosSale: 'organization.pos.sales.void',
  /**
   * Отменить СВОЙ чек, пробитый только что, без старшего — узкое подмножество VoidPosSale.
   * Границы правила и довод за него живут в `Pos/PosSelfVoidPolicy.cs`: право само по
   * себе ничего не разрешает, пока продажа не своя, не в текущей открытой смене и не свежая.
   */
  VoidOwnRecentPosSale: 'organization.pos.sales.void_own_recent',
  ManageInventoryStock: 'organization.inventory.stock.manage',
  ViewInventory: 'organization.inventory.view',
  ViewReceipt: 'organization.receipts.view',
  ViewUpdateStatus: 'organization.updates.status.view',
  ViewDiagnostics: 'organization.diagnostics.view',
  ManageBranchStaff: 'organization.identity.branch_staff.manage',
  ManageRoles: 'organization.identity.roles.manage',
  ViewAudit: 'organization.audit.view',
  /** Owner-only: read org-wide audit across all branches + org-level records. */
  ViewOrganizationAudit: 'organization.audit.organization.view',
  ManageBranchSettings: 'organization.branches.settings.manage',
  /** Owner-only: view the org-wide branch roster (network overview). */
  ViewBranches: 'organization.branches.view',
  /** Owner-only: connect/manage the club's DC-Bank payment cards (dcgate gateways). */
  ManagePaymentGateways: 'organization.payments.gateways.manage',
  /**
   * Очередь заказов бара разведена на два права по одной границе: двигаются ли деньги.
   * Serve — увидеть очередь, принять заказ, выдать его. Это чистая смена статуса, ничего не
   * списывается и не возвращается: заказ оплачен в момент оформления. Выдаёт еду кассир, ему
   * это право и нужно.
   * Manage — отменить заказ, а отмена идёт через денежный координатор и возвращает деньги.
   * Это денежное действие и остаётся за тем же кругом, что возвраты в кассе.
   */
  ServeShopOrders: 'organization.shop.orders.serve',
  ManageShopOrders: 'organization.shop.orders.manage',
  /**
   * Снять с места вызов оператора. Право того же круга, что и «отдать заказ»: зовут человека
   * с зала, а не того, кто правит настройки.
   */
  ResolveAssistanceRequest: 'organization.assistance.resolve',
  /** Owner-only: configure org-wide loyalty/cashback rates. */
  ManageLoyaltySettings: 'organization.loyalty.settings.manage',
  ManageNews: 'organization.news.manage',
  /**
   * Заводить и отменять события клуба. Отдельно от новостей: событие возвращает деньги
   * при отмене, и это право сильнее права написать объявление.
   */
  ManageTournaments: 'organization.tournaments.manage',
  /**
   * Библиотека игр филиала — что игрок запустит на ПК (спека оболочки, §6.6). У того, кто
   * ставит ПК и игры: владелец, управляющий, техник.
   */
  ManageGameLibrary: 'organization.games.manage',
  /**
   * Читать отзывы игроков о филиале. Отзыв бывает и о смене — поэтому у владельца и
   * управляющего, а не у всей стойки.
   */
  ViewReviews: 'organization.reviews.view',
  /**
   * Ответить на отзыв и скрыть оскорбительный текст. У тех же, кто читает отзывы: владелец и
   * управляющий.
   */
  ManageReviews: 'organization.reviews.manage',
  /**
   * Принять новое железо ПК как норму — после апгрейда или ремонта. У того, кто его меняет:
   * владелец, управляющий, техник.
   */
  AcceptDeviceHardware: 'organization.devices.hardware.accept',
  /**
   * Чаевые администратору с экрана ПК: включить у клуба и вернуть игроку, пока смена открыта.
   * Это движение денег, поэтому у владельца и управляющего, а не у стойки.
   */
  ManageTips: 'organization.tips.manage',
  /**
   * Реклама платформы на ПК клуба и жалоба на неё. По закону (ст. 25) перед проверяющим отвечает
   * и управляющий филиала, поэтому право не только у владельца — и отдельно от подписки: счета
   * управляющему видеть незачем.
   */
  ViewPlatformAds: 'organization.ads.view',
} as const;
export type OrganizationPermissionName = (typeof OrganizationPermissionNames)[keyof typeof OrganizationPermissionNames];

/** Словарь: Platform/Organizations/OrganizationPlanCodeNames.cs */
export const OrganizationPlanCodeNames = {
  /** Бесплатно: до 10 ПК, 1 зал, 3 сотрудника, с рекламой платформы. */
  Free: 'free',
  /** 10 сомони в месяц за каждый ПК сверх десяти; без лимитов и рекламы. */
  PerPc: 'per_pc',
  /** Прежняя сетка — снята с продажи (спека тарифов клуба, §2); клубы на ней остаются. */
  Starter: 'starter',
  Growth: 'growth',
  Scale: 'scale',
} as const;
export type OrganizationPlanCodeName = (typeof OrganizationPlanCodeNames)[keyof typeof OrganizationPlanCodeNames];

/** Словарь: Platform/Organizations/OrganizationStatusNames.cs */
export const OrganizationStatusNames = {
  Active: 'active',
  Suspended: 'suspended',
  DeletionPending: 'deletion_pending',
  /**
   * Клуб ушёл и его данные стёрты. Терминальный статус: архивная строка нужна отчётности по
   * деньгам, но отличать её от живой заявки на уход обязательно — иначе стёртый клуб выглядит
   * как ещё живая заявка.
   */
  Purged: 'purged',
} as const;
export type OrganizationStatusName = (typeof OrganizationStatusNames)[keyof typeof OrganizationStatusNames];

/**
 * Ответ 403 для приостановленной организации: `{ error, status, reason }`. Панель, агент и мастер
 * установки узнают отказ по этому имени, поэтому оно живёт здесь, а не строкой в трёх местах сервера.
 *
 * Словарь: Identity/OrganizationSuspendedErrorNames.cs
 */
export const OrganizationSuspendedErrorNames = {
  Error: 'OrganizationSuspended',
} as const;
export type OrganizationSuspendedErrorName = (typeof OrganizationSuspendedErrorNames)[keyof typeof OrganizationSuspendedErrorNames];

/**
 * Машинные имена отказов по пакетам времени. См. Billing.BillingErrorCodeNames —
 * та же причина: без кода отказ доезжает до Панели английской фразой сервера.
 *
 * Словарь: Packages/PackageErrorCodeNames.cs
 */
export const PackageErrorCodeNames = {
  /** Пакет с таким именем в филиале уже есть. */
  NameTaken: 'package_name_taken',
  /**
   * У пакета есть часы действия, а оплатить им просят время вне их: сейчас не его часы, или
   * сессия заходит за их конец. Это время оплачивают тарифом.
   */
  OutsideItsHours: 'package_outside_its_hours',
} as const;
export type PackageErrorCodeName = (typeof PackageErrorCodeNames)[keyof typeof PackageErrorCodeNames];

/**
 * Отказы онлайн-пополнения.
 *
 * Словарь: Payments/PaymentIntentErrorCodeNames.cs
 */
export const PaymentIntentErrorCodeNames = {
  OnlinePaymentUnavailable: 'online_payment_unavailable',
  OnlinePaymentBusy: 'online_payment_busy',
} as const;
export type PaymentIntentErrorCodeName = (typeof PaymentIntentErrorCodeNames)[keyof typeof PaymentIntentErrorCodeNames];

/**
 * Состояния заявки на пополнение.
 *
 * Словарь: Players/PlayerTopUpIntentDto.cs
 */
export const PaymentIntentStateNames = {
  /** Ждёт денег: оплаты в банке или внесения на стойке. */
  Pending: 'pending',
  /** Деньги зачислены на кошелёк. */
  Fulfilled: 'fulfilled',
  /** Заявку отменил игрок или стойка; деньги по ней не зачисляются. */
  Cancelled: 'cancelled',
  /**
   * Срок вышел. Сегодня сервер состояние не пишет: просроченная заявка остаётся
   * Pending, а срок отдаёт полем IsExpired. Значение понимают оба конца, чтобы
   * явная запись такого состояния не превратилась у клиента в «ждём».
   */
  Expired: 'expired',
} as const;
export type PaymentIntentStateName = (typeof PaymentIntentStateNames)[keyof typeof PaymentIntentStateNames];

/**
 * Что значит платёж в журнале: деньги пришли в кассу или ушли обратно гостю.
 *
 * Словарь: Payments/PaymentKindNames.cs
 */
export const PaymentKindNames = {
  Payment: 'payment',
  Refund: 'refund',
} as const;
export type PaymentKindName = (typeof PaymentKindNames)[keyof typeof PaymentKindNames];

/** Словарь: Payments/PaymentMethodNames.cs */
export const PaymentMethodNames = {
  Cash: 'cash',
  CardManual: 'card_manual',
  Wallet: 'wallet',
} as const;
export type PaymentMethodName = (typeof PaymentMethodNames)[keyof typeof PaymentMethodNames];

/**
 * Отказы смены номера сверх общих отказов кода (PhoneVerificationErrorCodeNames):
 * неверный код, занятый номер и лимиты отправки приходят теми же кодами, что при входе.
 *
 * Словарь: Identity/PhoneChangeContracts.cs
 */
export const PhoneChangeErrorCodeNames = {
  /** Новый номер совпадает с нынешним. */
  SamePhone: 'same_phone',
  /** PIN не задан: подтвердить смену нечем, сначала его задают в профиле. */
  PinNotSet: 'pin_not_set',
  /**
   * PIN задан или сменён недавно, номер им пока не меняют; `retryAfterSeconds` говорит,
   * сколько ждать. Иначе подобравший открытое приложение задал бы свой PIN и сразу увёл номер.
   */
  PinTooFresh: 'pin_too_fresh',
  /** PIN неверный или заперт после пяти промахов. */
  PinRefused: 'pin_refused',
  /** Человек сидит за ПК: номер меняют после сессии. */
  ActiveSession: 'active_session',
  /** Одновременно шла другая смена этого номера или аккаунта; повторить. */
  Conflict: 'phone_change_conflict',
} as const;
export type PhoneChangeErrorCodeName = (typeof PhoneChangeErrorCodeNames)[keyof typeof PhoneChangeErrorCodeNames];

/**
 * Причины отказа при проверке телефона кодом из SMS: вход, регистрация, сброс пароля, приглашение
 * сотрудника. Клиенты подбирают по ним слова на своём языке; раньше каждый сравнивал строки сам.
 *
 * Словарь: Identity/PhoneVerificationErrorCodeNames.cs
 */
export const PhoneVerificationErrorCodeNames = {
  /** Номер не похож на телефон. */
  InvalidPhone: 'invalid_phone',
  /** Код неверный; рядом в ответе приходит `remainingAttempts`. */
  InvalidCode: 'invalid_code',
  /** Код истёк или не запрашивался: нужен новый. */
  CodeExpired: 'code_expired',
  /** Попытки кончились: нужен новый код. */
  TooManyAttempts: 'too_many_attempts',
  /** Активного кода нет: его не запрашивали или он уже использован. */
  NoActiveCode: 'no_active_code',
  /** Новый код просят слишком рано; рядом в ответе `resendAfterSeconds`. */
  CooldownActive: 'cooldown_active',
  /** Слишком много запросов кода с этого номера. */
  RateLimited: 'rate_limited',
  /** SMS сейчас не уходят. */
  SmsUnavailable: 'sms_unavailable',
  /** Номер уже привязан к другому аккаунту. */
  PhoneAlreadyInUse: 'phone_already_in_use',
} as const;
export type PhoneVerificationErrorCodeName = (typeof PhoneVerificationErrorCodeNames)[keyof typeof PhoneVerificationErrorCodeNames];

/**
 * Машинные имена лимитов тарифа и код отказа. Фразу для человека собирает клиент —
 * сервер отдаёт только код и числа.
 *
 * Словарь: Platform/Organizations/PlanLimitNames.cs
 */
export const PlanLimitNames = {
  ReachedCode: 'plan_limit_reached',
  /**
   * Отказ запустить сессию на ПК «вне тарифа» — сверх предела ПК бесплатного тарифа (спека
   * тарифов клуба, §5a). Числа — в PlanLimitExceededDto с пределом Devices.
   */
  DeviceOutsidePlanCode: 'device_outside_plan',
  Branches: 'branches',
  DevicesPerBranch: 'devices_per_branch',
  /** Игровые ПК на весь клуб, без деления по залам. */
  Devices: 'devices',
  ConcurrentSessions: 'concurrent_sessions',
  StaffUsersPerBranch: 'staff_users_per_branch',
} as const;
export type PlanLimitName = (typeof PlanLimitNames)[keyof typeof PlanLimitNames];

/**
 * Отказы управления сотрудниками платформы и активации их учёток.
 *
 * Словарь: Platform/Auth/PlatformAdminDirectoryErrorCodeNames.cs
 */
export const PlatformAdminDirectoryErrorCodeNames = {
  NotFound: 'not_found',
  UnknownRole: 'unknown_role',
  InvalidInvitationLifetime: 'invalid_invitation_lifetime',
  /** На платформе должен остаться хотя бы один полный администратор. */
  LastFullAdmin: 'last_full_admin',
  SelfDemotion: 'self_demotion',
  /** Запись успели изменить параллельно: повторить действие. */
  Conflict: 'conflict',
  /** Данные учётки не прошли проверку. Без подробностей: ответ не должен ничего говорить о коде. */
  InvalidDetails: 'invalid_details',
} as const;
export type PlatformAdminDirectoryErrorCodeName = (typeof PlatformAdminDirectoryErrorCodeNames)[keyof typeof PlatformAdminDirectoryErrorCodeNames];

/** Словарь: Platform/Auth/PlatformAdminPermissionNames.cs */
export const PlatformAdminPermissionNames = {
  UseSupportAccess: 'platform.support.access',
  ViewOrganizations: 'platform.organizations.view',
  CreateOrganization: 'platform.organizations.create',
  UpdateOrganizationStatus: 'platform.organizations.status.update',
  UpdateOrganizationLimits: 'platform.organizations.limits.update',
  UpdateOrganizationProfile: 'platform.organizations.profile.update',
  UpdateOrganizationUpdateChannel: 'platform.organizations.update_channel.update',
  ViewOrganizationSupportNotes: 'platform.organizations.support_notes.view',
  ManageOrganizationSupportNotes: 'platform.organizations.support_notes.manage',
  ManageOrganizationOwnerInvites: 'platform.organizations.owner_invites.manage',
  TransferOrganizationOwner: 'platform.organizations.owner.transfer',
  ViewOrganizationHealth: 'platform.organizations.health.view',
  ViewPlatformAudit: 'platform.audit.view',
  ViewBilling: 'platform.billing.view',
  ManagePlans: 'platform.billing.plans.manage',
  ManageSubscriptions: 'platform.billing.subscriptions.manage',
  ManageInvoices: 'platform.billing.invoices.manage',
  ViewUpdates: 'platform.updates.view',
  ManageUpdatePackages: 'platform.updates.packages.manage',
  ManageUpdateRollouts: 'platform.updates.rollouts.manage',
  ManagePlatformAdmins: 'platform.admins.manage',
  ViewPlatformHealth: 'platform.health.view',
  /**
   * Отправка проверочного письма. Отдельно от просмотра здоровья: это действие наружу,
   * а не чтение.
   */
  SendTestNotification: 'platform.health.test_email.send',
  ManageOrganizationFeatures: 'platform.organizations.features.manage',
  /**
   * Ведение анонсов платформы. Отдельного «смотреть анонсы» нет: как и у ролей, кто их ведёт,
   * тот их и читает — лишнее право усложнило бы модель, ничего не добавив.
   */
  ManageAnnouncements: 'platform.announcements.manage',
  /** Каталог игр, из которого клубы собирают библиотеку ПК (спека оболочки, §6.6). */
  ManageGameCatalog: 'platform.games.manage',
  /**
   * Реклама платформы в витрине ПК: рекламодатели, кампании, модерация креативов, отчёт
   * показов. Модерация — внутри этого же права: команда платформы маленькая.
   */
  ManageAds: 'platform.ads.manage',
  /**
   * Уход клуба: выгрузка его данных и стирание. Отдельно от правки лимитов и статуса — это
   * вынос персональных данных наружу и необратимое удаление, а не настройка. Одалживать чужое
   * право здесь значит раздать необратимое тем, кому дали настраивать.
   */
  ManageOffboarding: 'platform.organizations.offboarding.manage',
  /**
   * Сетевой запрет человеку: закрыть или открыть ему самообслуживание во всей сети. Право
   * платформы и только её — клуб решает за свой клуб, закрывая у себя карточку, и дальше его
   * решения не идут. Поддержке не даётся по той же причине, по которой ей не даётся репутация.
   */
  ManageNetworkBans: 'platform.people.network_ban.manage',
  /**
   * Смена номера аккаунта человеку, потерявшему SIM. Отдельно от сетевого запрета: это работа
   * поддержки у стойки, а запрет поддержке не даётся. Найти человека по номеру дают оба права.
   */
  ChangePersonPhone: 'platform.people.phone.change',
} as const;
export type PlatformAdminPermissionName = (typeof PlatformAdminPermissionNames)[keyof typeof PlatformAdminPermissionNames];

/** Словарь: Platform/Auth/PlatformAdminRoleNames.cs */
export const PlatformAdminRoleNames = {
  PlatformAdmin: 'platform_admin',
  PlatformSupport: 'platform_support',
} as const;
export type PlatformAdminRoleName = (typeof PlatformAdminRoleNames)[keyof typeof PlatformAdminRoleNames];

/**
 * Отказы шага 2FA сотрудника платформы. Раньше все три были голым 401/429, и экран не мог
 * сказать, начинать ли вход заново или просто ввести код ещё раз.
 *
 * Словарь: Platform/Auth/PlatformAdminTwoFactorErrorCodeNames.cs
 */
export const PlatformAdminTwoFactorErrorCodeNames = {
  /** Сессия входа истекла: начать с пароля. */
  ChallengeExpired: 'two_factor_challenge_expired',
  CodeInvalid: 'two_factor_code_invalid',
  /** Попытки кончились; рядом в ответе `lockedUntilUtc`. */
  Locked: 'two_factor_locked',
} as const;
export type PlatformAdminTwoFactorErrorCodeName = (typeof PlatformAdminTwoFactorErrorCodeNames)[keyof typeof PlatformAdminTwoFactorErrorCodeNames];

/**
 * Машинные имена отказов платформенного контура.
 * Причина та же, по которой они появились у офбординга (<see
 * cref="Organizations.OffboardingErrorCodes"/>): текст отказа сервер пишет по-английски и
 * именами своих полей («CurrentPeriodEndUtc must be later than…»), а панель работает на трёх
 * языках. Показать такой текст нельзя, и без кода панель показывала одно «не удалось сохранить
 * изменения» на десяток разных причин — в форме подписки из семи полей человек не мог понять,
 * какое из них поправить.
 * Здесь только те причины, которые человек за панелью исправляет сам. Остальное остаётся без
 * кода и честно называется общими словами.
 *
 * Словарь: Platform/Billing/PlatformErrorCodeNames.cs
 */
export const PlatformErrorCodeNames = {
  /**
   * Счёт за текущий период уже выставлен.
   * Пробную и отменённую подписку счётом не выставляют.
   */
  InvoiceSubscriptionNotBillable: 'invoice_subscription_not_billable',
  /** ПК не больше включённых в тариф: платить не за что. */
  InvoiceNothingToBill: 'invoice_nothing_to_bill',
  InvoicePeriodAlreadyBilled: 'invoice_period_already_billed',
  /** Счёт уже оплачен. */
  InvoiceAlreadyPaid: 'invoice_already_paid',
  /** Счёт уже аннулирован. */
  InvoiceAlreadyVoid: 'invoice_already_void',
  /** Оплаченный счёт не аннулируют — на него выписывают кредит-ноту. */
  PaidInvoiceCannotBeVoided: 'paid_invoice_cannot_be_voided',
  /** Кредит-ноту не оплачивают: она учитывается в балансе. */
  CreditNoteNotPayable: 'credit_note_not_payable',
  /** Номер счёта занял параллельный запрос — можно повторить. */
  InvoiceNumberingConflict: 'invoice_numbering_conflict',
  /** Конец оплаченного периода не позже его начала. */
  SubscriptionPeriodEndNotAfterStart: 'subscription_period_end_not_after_start',
  /** Отсрочку ставят на будущее: прошедшая дата ничего не отсрочит. */
  SubscriptionGraceNotInFuture: 'subscription_grace_not_in_future',
  /** Перевод на пробный период без даты его окончания. */
  SubscriptionTrialNeedsPeriodEnd: 'subscription_trial_needs_period_end',
  /** Выбранного тарифа нет в каталоге. */
  SubscriptionPlanNotFound: 'subscription_plan_not_found',
  /** Такой адрес организации уже занят другим клубом. */
  OrganizationSlugTaken: 'organization_slug_taken',
  /** Такой адрес филиала уже занят в этой организации. */
  BranchSlugTaken: 'branch_slug_taken',
  /** Логин владельца уже занят в этой организации. */
  OwnerUserNameTaken: 'owner_username_taken',
  /** У приглашения нет адреса почты — отправлять письмо некуда. */
  OwnerInviteNoEmail: 'owner_invite_no_email',
  /** Срок приглашения истёк — повторная отправка ничего не решит. */
  OwnerInviteExpired: 'owner_invite_expired',
} as const;
export type PlatformErrorCodeName = (typeof PlatformErrorCodeNames)[keyof typeof PlatformErrorCodeNames];

/**
 * Ключи фич, которые платформа умеет включать и выключать клубу. Каждый ключ обязан иметь
 * точку проверки в коде: флаг без потребителя — мусор, который невозможно опознать через месяц.
 *
 * Словарь: Platform/Features/PlatformFeatureNames.cs
 */
export const PlatformFeatureNames = {
  /** Код отказа, когда фича выключена. Фразу собирает клиент. */
  DisabledCode: 'feature_disabled',
  /**
   * Тот же отказ в поле `error`: его читает приложение игрока, где сообщение отказа — это
   * поле, а DisabledCode едет рядом в `code`.
   */
  DisabledError: 'FeatureDisabled',
  OnlineBooking: 'online_booking',
  Loyalty: 'loyalty',
  OnlineTopUp: 'online_topup',
  PlayerShop: 'player_shop',
  Tournaments: 'tournaments',
  /** Реклама платформы в витрине свободного ПК. Её включает бесплатный тариф. */
  PlatformAds: 'platform_ads',
} as const;
export type PlatformFeatureName = (typeof PlatformFeatureNames)[keyof typeof PlatformFeatureNames];

/**
 * Почему картинку платформы не приняли — машинным словом, фразу строит экран.
 *
 * Словарь: Media/MediaPurposeNames.cs
 */
export const PlatformMediaErrorCodeNames = {
  UnknownPurpose: 'media_unknown_purpose',
  FileRequired: 'media_file_required',
  StorageNotConfigured: 'media_storage_not_configured',
  TooLarge: 'media_too_large',
  NotAnImage: 'media_not_an_image',
  SteamAppIdInvalid: 'steam_app_id_invalid',
  SteamCoverNotFound: 'steam_cover_not_found',
} as const;
export type PlatformMediaErrorCodeName = (typeof PlatformMediaErrorCodeNames)[keyof typeof PlatformMediaErrorCodeNames];

/**
 * Картинки, которые грузит сама платформа (Platform Control), а не клуб: обложки каталога игр и
 * картинки рекламы. Лежат в том же хранилище, в папке `platform/`.
 *
 * Словарь: Media/MediaPurposeNames.cs
 */
export const PlatformMediaPurposeNames = {
  CatalogCover: 'catalog-cover',
  AdCreative: 'ad-creative',
} as const;
export type PlatformMediaPurposeName = (typeof PlatformMediaPurposeNames)[keyof typeof PlatformMediaPurposeNames];

/** Словарь: Media/MediaPurposeNames.cs */
export const PlatformMediaRoutes = {
  Upload: '/api/platform/media',
  SteamCover: '/api/platform/games/steam-cover',
} as const;
export type PlatformMediaRoute = (typeof PlatformMediaRoutes)[keyof typeof PlatformMediaRoutes];

/** Словарь: Platform/Health/PlatformHealthContracts.cs */
export const PlatformQueueNames = {
  Notifications: 'notifications',
  BillingOutbox: 'billing_outbox',
} as const;
export type PlatformQueueName = (typeof PlatformQueueNames)[keyof typeof PlatformQueueNames];

/**
 * Машинные коды отказа. Фразу для человека собирает панель: конкретная причина, доехавшая до
 * экрана, — это разница между «почини вот это» и «что-то пошло не так».
 *
 * Словарь: Platform/Auth/PlatformRoleContracts.cs
 */
export const PlatformRoleErrorCodes = {
  RoleNameTaken: 'role_name_taken',
  UnknownPermission: 'unknown_permission',
  PermissionNotHeldByActor: 'permission_not_held_by_actor',
  SelfLockout: 'self_lockout',
  BuiltInRole: 'built_in_role',
  RoleInUse: 'role_in_use',
  Conflict: 'conflict',
  InvalidRole: 'invalid_role',
} as const;
export type PlatformRoleErrorCode = (typeof PlatformRoleErrorCodes)[keyof typeof PlatformRoleErrorCodes];

/** Словарь: Platform/Updates/PlatformUpdateContracts.cs */
export const PlatformUpdateTargetKindNames = {
  Organization: 'organization',
  Branch: 'branch',
  Device: 'device',
  /**
   * Все клубы канала, включая заведённые после публикации. Целей в таблице нет: раскатка
   * с этим видом подходит любому устройству, чей канал совпадает с каналом раскатки.
   */
  All: 'all',
} as const;
export type PlatformUpdateTargetKindName = (typeof PlatformUpdateTargetKindNames)[keyof typeof PlatformUpdateTargetKindNames];

/**
 * Отказы входа игрока в клуб: запрос не дошёл до ручки.
 *
 * Словарь: Players/PlayerAccessErrorCodeNames.cs
 */
export const PlayerAccessErrorCodeNames = {
  /** У игрока нет карточки в этом клубе. */
  ClubNotSelected: 'club_not_selected',
  /** Сеть клубов закрыла игроку вход. */
  NetworkBanned: 'network_banned',
} as const;
export type PlayerAccessErrorCodeName = (typeof PlayerAccessErrorCodeNames)[keyof typeof PlayerAccessErrorCodeNames];

/**
 * Почему игрок пока не может удалить аккаунт.
 *
 * Словарь: Players/PlayerAccountDeletionBlockerNames.cs
 */
export const PlayerAccountDeletionBlockerNames = {
  ActiveSession: 'active_session',
  OutstandingDebt: 'outstanding_debt',
  RemainingBalance: 'remaining_balance',
} as const;
export type PlayerAccountDeletionBlockerName = (typeof PlayerAccountDeletionBlockerNames)[keyof typeof PlayerAccountDeletionBlockerNames];

/** Словарь: Players/PlayerAchievementsDto.cs */
export const PlayerAchievementCodes = {
  FirstVisit: 'first_visit',
  Regular: 'regular',
  Veteran: 'veteran',
  NightOwl: 'night_owl',
  Marathon: 'marathon',
  Reviewer: 'reviewer',
} as const;
export type PlayerAchievementCode = (typeof PlayerAchievementCodes)[keyof typeof PlayerAchievementCodes];

/**
 * Отказы игроку в брони из приложения.
 *
 * Словарь: Reservations/PlayerBookingErrorCodeNames.cs
 */
export const PlayerBookingErrorCodeNames = {
  /** Филиал не принимает брони из приложения. */
  BookingDisabled: 'booking_disabled',
  /** Клуб просит незнакомого гостя выбрать тариф и заморозить деньги. */
  PrepaymentRequired: 'prepayment_required',
  /** У новичка уже есть столько активных броней, сколько клуб ему позволяет. */
  ActiveReservationLimit: 'active_reservation_limit',
  InvalidSeatCount: 'invalid_seat_count',
  /** Свободных ПК на это время не осталось. */
  NoSeatsAvailable: 'no_seats_available',
  /** Клуб в это время закрыт. */
  OutsideWorkingHours: 'outside_working_hours',
} as const;
export type PlayerBookingErrorCodeName = (typeof PlayerBookingErrorCodeNames)[keyof typeof PlayerBookingErrorCodeNames];

/**
 * Отказы правки карточки гостя на стойке.
 *
 * Словарь: Players/PlayerCardErrorCodeNames.cs
 */
export const PlayerCardErrorCodeNames = {
  /**
   * Карточка подшита к аккаунту AFK4, и её номер принадлежит человеку: он доказан SMS, а клуб
   * его сменить не может. Сменить номер может только сам человек.
   */
  PhoneOwnedByPerson: 'phone_owned_by_person',
} as const;
export type PlayerCardErrorCodeName = (typeof PlayerCardErrorCodeNames)[keyof typeof PlayerCardErrorCodeNames];

/** Словарь: Players/PlayerClubMembershipErrors.cs */
export const PlayerClubMembershipErrors = {
  PersonNotFound: 'person_not_found',
  OrganizationNotFound: 'organization_not_found',
  BranchRequired: 'branch_required',
  BranchNotFound: 'branch_not_found',
  /**
   * Клуб закрыл человеку карточку. Оператору при деактивации обещано, что денежные операции и
   * вход на место станут недоступны, — значит ни первое действие, ни PIN у ПК не имеют права
   * открыть эту дверь заново.
   */
  ClubAccountClosed: 'club_account_closed',
} as const;
export type PlayerClubMembershipError = (typeof PlayerClubMembershipErrors)[keyof typeof PlayerClubMembershipErrors];

/**
 * Отборы справочника клиентов; пустой отбор — все, включая неактивных.
 *
 * Словарь: Operator/PlayerDirectorySegments.cs
 */
export const PlayerDirectorySegments = {
  Debt: 'debt',
  Inactive: 'inactive',
} as const;
export type PlayerDirectorySegment = (typeof PlayerDirectorySegments)[keyof typeof PlayerDirectorySegments];

/**
 * Отказы игроку на старт, продление и расчёт цены.
 *
 * Словарь: Players/PlayerOfferErrorCodeNames.cs
 */
export const PlayerOfferErrorCodeNames = {
  InvalidTariff: 'invalid_tariff',
  InvalidDuration: 'invalid_duration',
  /** ПК не привязан к месту. */
  DeviceNotAssigned: 'device_not_assigned',
} as const;
export type PlayerOfferErrorCodeName = (typeof PlayerOfferErrorCodeNames)[keyof typeof PlayerOfferErrorCodeNames];

/** Словарь: Players/PlayerOfferContracts.cs */
export const PlayerOfferUnavailableReasonNames = {
  /** Сессия начата по пакету: её продлевают новым стартом по пакету, а не деньгами. */
  PackageSession: 'package_session',
  /** Сессия не предоплаченная — у стойки или открытым счётом; продлевает администратор. */
  NotPrepaid: 'not_prepaid',
  /** ПК забронирован другим гостем раньше, чем кончилось бы даже самое короткое продление. */
  SeatReserved: 'seat_reserved',
  /** ПК заблокировал администратор: пока не откроет, игрок время не докупает. */
  LockedByStaff: 'locked_by_staff',
} as const;
export type PlayerOfferUnavailableReasonName = (typeof PlayerOfferUnavailableReasonNames)[keyof typeof PlayerOfferUnavailableReasonNames];

/**
 * Отказы правки профиля игрока.
 *
 * Словарь: Players/PlayerProfileErrorCodeNames.cs
 */
export const PlayerProfileErrorCodeNames = {
  InvalidDisplayName: 'invalid_display_name',
  UnsupportedLocale: 'unsupported_locale',
  InvalidBirthDate: 'invalid_birth_date',
  InvalidPin: 'invalid_pin',
  /** PIN уже задан: сменить его можно нынешним PIN или кодом из SMS на номер аккаунта. */
  CurrentPinRequired: 'current_pin_required',
  /** Нынешний PIN неверный или заперт после пяти промахов. */
  CurrentPinRefused: 'current_pin_refused',
} as const;
export type PlayerProfileErrorCodeName = (typeof PlayerProfileErrorCodeNames)[keyof typeof PlayerProfileErrorCodeNames];

/**
 * Почему за место нельзя сесть. Значения уходят в приложение как есть.
 *
 * Словарь: Players/PlayerSeatDto.cs
 */
export const PlayerSeatUnavailableReasons = {
  Session: 'session',
  Reservation: 'reservation',
  Offline: 'offline',
  /** ПК на обслуживании: техник его открыл, сесть за него нельзя. */
  Maintenance: 'maintenance',
  /** ПК сверх предела бесплатного тарифа: новые сессии на нём не запускаются. */
  OutsidePlan: 'outside_plan',
} as const;
export type PlayerSeatUnavailableReason = (typeof PlayerSeatUnavailableReasons)[keyof typeof PlayerSeatUnavailableReasons];

/**
 * Группы «Моих настроек», которые клуб разрешает применять на своих ПК.
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const PlayerSettingNames = {
  /** Скорость указателя, повышенная точность, кнопки мыши, двойной щелчок. */
  Mouse: 'mouse',
  /** Громкость и микрофон в начале сессии. */
  Sound: 'sound',
  /** Раскладка клавиатуры и язык оболочки. */
  Keyboard: 'keyboard',
} as const;
export type PlayerSettingName = (typeof PlayerSettingNames)[keyof typeof PlayerSettingNames];

/** Словарь: Players/PlayerShellPreferencesContracts.cs */
export const PlayerShellPreferencesErrorCodeNames = {
  InvalidPreferences: 'invalid_shell_preferences',
} as const;
export type PlayerShellPreferencesErrorCodeName = (typeof PlayerShellPreferencesErrorCodeNames)[keyof typeof PlayerShellPreferencesErrorCodeNames];

/** Словарь: Players/PlayerShellPreferencesContracts.cs */
export const PlayerShellPreferencesRoutes = {
  Preferences: '/api/me/shell-preferences',
} as const;
export type PlayerShellPreferencesRoute = (typeof PlayerShellPreferencesRoutes)[keyof typeof PlayerShellPreferencesRoutes];

/** Словарь: Shell/PlayerShellStateNames.cs */
export const PlayerShellStateNames = {
  Locked: 'locked',
  Active: 'active',
  Grace: 'grace',
  Ending: 'ending',
  Maintenance: 'maintenance',
  Offline: 'offline',
  Error: 'error',
} as const;
export type PlayerShellStateName = (typeof PlayerShellStateNames)[keyof typeof PlayerShellStateNames];

/** Словарь: Shell/PlayerShellWarningKinds.cs */
export const PlayerShellWarningKinds = {
  None: 'none',
  LowTime: 'low_time',
  LowBalance: 'low_balance',
  CreditLimit: 'credit_limit',
  Connectivity: 'connectivity',
} as const;
export type PlayerShellWarningKind = (typeof PlayerShellWarningKinds)[keyof typeof PlayerShellWarningKinds];

/** Словарь: Devices/PlayerSignInClaimDeviceContracts.cs */
export const PlayerSignInClaimErrorCodeNames = {
  /** Заявки нет или она для другого ПК. */
  NotFound: 'claim_not_found',
  /** ПК не успел забрать заявку за отведённое время. */
  Expired: 'claim_expired',
  /** Заявку уже забрали: одна заявка — один вход. */
  AlreadyRedeemed: 'claim_already_redeemed',
  /** Клуб закрыл этот ПК на обслуживание, пока заявка ждала. */
  DeviceInMaintenance: 'device_in_maintenance',
} as const;
export type PlayerSignInClaimErrorCodeName = (typeof PlayerSignInClaimErrorCodeNames)[keyof typeof PlayerSignInClaimErrorCodeNames];

/** Словарь: Players/PlayerSignInClaimContracts.cs */
export const PlayerSignInClaimStatusNames = {
  /** ПК ещё не забрал заявку. */
  Pending: 'pending',
  /** ПК забрал заявку — человек вошёл. */
  Redeemed: 'redeemed',
  /** ПК не забрал заявку за отведённое время. */
  Expired: 'expired',
} as const;
export type PlayerSignInClaimStatusName = (typeof PlayerSignInClaimStatusNames)[keyof typeof PlayerSignInClaimStatusNames];

/**
 * Машинные имена отказов по кассе. См. Sessions.SessionErrorCodeNames — та же
 * причина: чек мог измениться между тем, что кассир видит на экране, и тем, что уже случилось
 * на сервере.
 *
 * Словарь: Pos/PosErrorCodeNames.cs
 */
export const PosErrorCodeNames = {
  /** Аннулировать можно только черновик или ожидающий оплаты чек — этот уже оплачен или аннулирован. */
  NotVoidable: 'pos_sale_not_voidable',
  /** Кассир возвращает не свой или не свежий чек: это делает старший смены. */
  SelfRefundWindowClosed: 'pos_sale_self_refund_window_closed',
  /** Вернуть деньги можно только за оплаченный чек — этот уже возвращён или ещё не оплачен. */
  NotRefundable: 'pos_sale_not_refundable',
  /** Категорию товара скрыли, пока чек уже собирали, — продать его нельзя. */
  CategoryHidden: 'product_category_hidden',
  InvalidPaymentSplit: 'invalid_payment_split',
  MixedCurrency: 'mixed_currency',
  PlayerRequiredForWallet: 'player_required_for_wallet',
  OutOfStock: 'out_of_stock',
  /** Внутренний отказ склада; наружу уходит как OutOfStock. */
  InsufficientStock: 'insufficient_stock',
  SaleNotPayable: 'sale_not_payable',
  SaleNotFound: 'sale_not_found',
  ProductUnavailable: 'product_unavailable',
  SettlementFailed: 'settlement_failed',
  PaymentSnapshotInvalid: 'payment_snapshot_invalid',
  SaleSnapshotInvalid: 'sale_snapshot_invalid',
} as const;
export type PosErrorCodeName = (typeof PosErrorCodeNames)[keyof typeof PosErrorCodeNames];

/** Словарь: Pos/PosSaleStateNames.cs */
export const PosSaleStateNames = {
  Draft: 'draft',
  PendingPayment: 'pending_payment',
  Paid: 'paid',
  Refunded: 'refunded',
  Voided: 'voided',
} as const;
export type PosSaleStateName = (typeof PosSaleStateNames)[keyof typeof PosSaleStateNames];

/**
 * Что именно агент запрещает на ПК — по пункту на строку отчёта.
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const ProtectionItemNames = {
  /** Постоянная основа киоска: меню Ctrl+Alt+Del без блокировки, выхода, смены пользователя и данных входа. */
  KioskBaseline: 'kiosk-baseline',
  RemovableStorage: 'removable-storage',
  BrowserDownloads: 'browser-downloads',
  BrowserIncognito: 'browser-incognito',
  BrowserUrlBlocklist: 'browser-url-blocklist',
  RunDialog: 'run-dialog',
  HiddenDrives: 'hidden-drives',
} as const;
export type ProtectionItemName = (typeof ProtectionItemNames)[keyof typeof ProtectionItemNames];

/**
 * Что получилось с пунктом. Скрытие дисков — отдельный исход: диск пропал из Проводника, но
 * программа откроет его по пути, и называть это «запрещено» было бы неправдой (§6.3).
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const ProtectionItemStatusNames = {
  Applied: 'applied',
  /** Действует только в Проводнике: это не запрет. */
  ExplorerOnly: 'explorer-only',
  Failed: 'failed',
  /** Здесь не применить: ПК не на Windows или агент без доступа к политикам машины. */
  Unsupported: 'unsupported',
  /** Снято на время обслуживания. */
  Released: 'released',
} as const;
export type ProtectionItemStatusName = (typeof ProtectionItemStatusNames)[keyof typeof ProtectionItemStatusNames];

/** Словарь: Devices/ProtectionProfileContracts.cs */
export const ProtectionProfileErrorCodeNames = {
  /** Профиль успели сохранить после того, как его открыли: нужно перечитать. */
  VersionConflict: 'protection_profile_version_conflict',
  /** Неизвестное действие после сессии, лаунчер или группа настроек игрока. */
  InvalidSessionPolicy: 'protection_profile_invalid_session_policy',
} as const;
export type ProtectionProfileErrorCodeName = (typeof ProtectionProfileErrorCodeNames)[keyof typeof ProtectionProfileErrorCodeNames];

/** Словарь: Platform/Pulse/PlatformPulseContracts.cs */
export const PulseAlertKindNames = {
  AgentSilent: 'agent_silent',
  ShiftNotClosed: 'shift_not_closed',
  PaymentOverdue: 'payment_overdue',
  RolloutFailed: 'rollout_failed',
  /** Клуб приостановлен платформой. */
  ClubSuspended: 'club_suspended',
  /** Клуб уходит: помечен на удаление. */
  ClubLeaving: 'club_leaving',
} as const;
export type PulseAlertKindName = (typeof PulseAlertKindNames)[keyof typeof PulseAlertKindNames];

/** Словарь: Platform/Pulse/PlatformPulseContracts.cs */
export const PulseAlertLevelNames = {
  Normal: 'normal',
  Attention: 'attention',
  Critical: 'critical',
} as const;
export type PulseAlertLevelName = (typeof PulseAlertLevelNames)[keyof typeof PulseAlertLevelNames];

/**
 * Коды отказа. Машинные: их переводят интерфейсы, а не сервер.
 *
 * Словарь: Loyalty/ReferralErrorCodes.cs
 */
export const ReferralErrorCodes = {
  Disabled: 'referral_disabled',
  UnknownCode: 'referral_unknown_code',
  OwnCode: 'referral_own_code',
  AlreadyClaimed: 'referral_already_claimed',
  WindowClosed: 'referral_window_closed',
} as const;
export type ReferralErrorCode = (typeof ReferralErrorCodes)[keyof typeof ReferralErrorCodes];

/**
 * Почему клуб отказал в заявке. Код, а не свободный текст: его читает игрок на своём языке, и
 * по нему же видно, отказывает ли филиал по одной и той же причине третий вечер подряд.
 * Причин намеренно мало и они про вечер, а не про человека. «Клиент нам не нужен» здесь нет и не
 * будет: локальный запрет игроку — отдельная работа и отдельный разговор, и смешивать его с
 * отказом в конкретной заявке значит прятать запрет за словом «нет мест».
 *
 * Словарь: Reservations/RejectReasonCodes.cs
 */
export const RejectReasonCodes = {
  /** Мест на это время не осталось. */
  NoSeats: 'no_seats',
  /** Зал закрыт: техработы, уборка, ремонт. */
  Maintenance: 'maintenance',
  /** В это время в зале закрытое мероприятие. */
  Event: 'event',
  /** Причина своими словами. Без слов бессмысленна — их требует и сервер. */
  Other: 'other',
} as const;
export type RejectReasonCode = (typeof RejectReasonCodes)[keyof typeof RejectReasonCodes];

/**
 * How often a report schedule fires and the size of the window each run covers.
 *
 * Словарь: Reports/ReportScheduleNames.cs
 */
export const ReportScheduleFrequencyNames = {
  Daily: 'daily',
  Weekly: 'weekly',
  Monthly: 'monthly',
} as const;
export type ReportScheduleFrequencyName = (typeof ReportScheduleFrequencyNames)[keyof typeof ReportScheduleFrequencyNames];

/**
 * Почему бронь изменилась. Отдельно от состояния: «отменена» бывает решением игрока и молчанием
 * клуба, и полоса на экране показывает их по-разному.
 *
 * Словарь: Reservations/ReservationChangedDto.cs
 */
export const ReservationChangeKinds = {
  Created: 'created',
  Confirmed: 'confirmed',
  Rejected: 'rejected',
  Cancelled: 'cancelled',
  Seated: 'seated',
  NoShow: 'no_show',
  /** Клуб не ответил в обещанный срок — решение принял таймер, а не человек. */
  Expired: 'expired',
} as const;
export type ReservationChangeKind = (typeof ReservationChangeKinds)[keyof typeof ReservationChangeKinds];

/**
 * Машинные имена отказов по броням. См. Shifts.ShiftErrorCodeNames — та же причина:
 * стойка работает на трёх языках, а английская фраза сервера в интерфейс попадать не должна.
 * Почти все эти отказы — про состояние брони, которое успело измениться: сосед подтвердил её
 * раньше, гость уже сидит, заявку уже отклонили. Отличать их друг от друга оператору нужно
 * именно потому, что дальше он делает разное.
 *
 * Словарь: Reservations/ReservationErrorCodeNames.cs
 */
export const ReservationErrorCodeNames = {
  /** Подтвердить можно только заявку, на которую клуб ещё не ответил. */
  NotPending: 'reservation_not_pending',
  /** Менять можно бронь, которая ещё не отменена и не закрыта. */
  NotChangeable: 'reservation_not_changeable',
  /** Посадить можно только заявку или подтверждённую бронь. */
  NotSeatable: 'reservation_not_seatable',
  /** Бронь без места — сажать некуда. */
  SeatRequired: 'reservation_seat_required',
  /** Отменить можно только заявку или подтверждённую бронь. */
  NotCancellable: 'reservation_not_cancellable',
  /** Отмена без причины: её читает гость и она же уходит в журнал. */
  CancelReasonRequired: 'reservation_cancel_reason_required',
  /** Отказать можно в заявке, на которую клуб ещё не ответил. */
  NotRejectable: 'reservation_not_rejectable',
  /** Отказ «своими словами» без слов. */
  RefusalNoteRequired: 'reservation_refusal_note_required',
  /** Неизвестная причина отказа. */
  RejectReasonUnsupported: 'reservation_reject_reason_unsupported',
  /** Неявку отмечают у подтверждённой брони, время которой уже началось. */
  NoShowNotAllowed: 'reservation_no_show_not_allowed',
  /** На это время место уже занято другой активной бронью. */
  SeatBooked: 'reservation_seat_booked',
  /** Брони с таким номером нет: её успели удалить или номер чужой. */
  NotFound: 'reservation_not_found',
  /** По брони уже начата сессия: второй раз посадить нельзя. */
  AlreadyStarted: 'reservation_already_started',
  /** Посадить можно только подтверждённую бронь. */
  ConfirmationRequired: 'reservation_confirmation_required',
  Expired: 'reservation_expired',
} as const;
export type ReservationErrorCodeName = (typeof ReservationErrorCodeNames)[keyof typeof ReservationErrorCodeNames];

/**
 * Почему холд сняли. Пишется в журнал, чтобы деньги можно было объяснить без догадок.
 *
 * Словарь: Reservations/ReservationHoldCauses.cs
 */
export const ReservationHoldCauses = {
  Cancelled: 'cancelled',
  Seated: 'seated',
  NoShow: 'no_show',
  /** Клуб не ответил на заявку в обещанный срок. Возврат всегда полный. */
  RequestExpired: 'request_expired',
  /** Клуб отказал в заявке. Возврат тоже всегда полный: игрок ничего не нарушал. */
  Rejected: 'rejected',
  /**
   * Бронь перенесли, и её цена пересчитана. Старая заморозка снимается целиком, новая ставится
   * на новую сумму: держать заморозку под вчерашнюю цену значит однажды посадить человека за
   * ПК, за который заморожено меньше, чем он стоит.
   */
  Moved: 'moved',
} as const;
export type ReservationHoldCaus = (typeof ReservationHoldCauses)[keyof typeof ReservationHoldCauses];

/** Словарь: Reservations/ReservationSourceNames.cs */
export const ReservationSourceNames = {
  Operator: 'operator',
  Online: 'online',
} as const;
export type ReservationSourceName = (typeof ReservationSourceNames)[keyof typeof ReservationSourceNames];

/** Словарь: Reservations/ReservationStateNames.cs */
export const ReservationStateNames = {
  Pending: 'pending',
  Confirmed: 'confirmed',
  Seated: 'seated',
  Cancelled: 'cancelled',
  /**
   * Игрок не приехал. Отдельно от отмены намеренно: отменённая бронь — это решение человека
   * или клуба, а неявка — его отсутствие, и стоить она может денег. Пока оба исхода изображала
   * одна «отмена» с пометкой в свободном тексте, отличить их можно было только сравнением строк.
   */
  NoShow: 'no_show',
  /**
   * Клуб отказал в заявке — с причиной. Не отмена: игрок ничего не отменял, и в его репутации
   * чужой отказ появляться не должен.
   */
  Rejected: 'rejected',
} as const;
export type ReservationStateName = (typeof ReservationStateNames)[keyof typeof ReservationStateNames];

/** Словарь: Reviews/ClubReviewDtos.cs */
export const ReviewHideReasonNames = {
  Insult: 'insult',
  /** Телефон, имя сотрудника, чужие данные. */
  PersonalData: 'personal_data',
  /** Реклама, ссылки, спам. */
  Spam: 'spam',
  Other: 'other',
} as const;
export type ReviewHideReasonName = (typeof ReviewHideReasonNames)[keyof typeof ReviewHideReasonNames];

/**
 * The report kinds a schedule can deliver — one per existing report export endpoint.
 *
 * Словарь: Reports/ReportScheduleNames.cs
 */
export const ScheduledReportTypeNames = {
  Shifts: 'shifts',
  Sales: 'sales',
  GameplayTime: 'gameplay_time',
  CashOperations: 'cash_operations',
  OperatorActions: 'operator_actions',
} as const;
export type ScheduledReportTypeName = (typeof ScheduledReportTypeNames)[keyof typeof ScheduledReportTypeNames];

/**
 * Почему код посадки не приняли. Одни и те же у старта с телефона и у заявки на вход.
 *
 * Словарь: Players/PlayerSignInClaimContracts.cs
 */
export const SeatingCodeErrorCodeNames = {
  /**
   * Код не подошёл. Чужой клуб, истёкший код и опечатка снаружи неразличимы: иначе перебор
   * шестизначных цифр становится осмысленным.
   */
  Invalid: 'seating_code_invalid',
  /** Слишком много неверных кодов — у человека или у всего клуба; ответ несёт, когда можно снова. */
  AttemptsExceeded: 'seating_code_attempts_exceeded',
  /** Заявке нужен аккаунт AFK4, а у входа — только клубная карточка старого образца. */
  PlatformAccountRequired: 'platform_account_required',
} as const;
export type SeatingCodeErrorCodeName = (typeof SeatingCodeErrorCodeNames)[keyof typeof SeatingCodeErrorCodeNames];

/**
 * Состояние места на карте зала — то, что сервер кладёт в SeatStatusDto.State.
 * Пишутся с большой буквы, в отличие от состояний сессии: это отдельный словарь карты, а не код
 * сессии. Пока их писали литералами, Панель сравнивала сырое значение с «free» и «ready», которых
 * сервер не присылает никогда, и «Посадить за ПК» из карточки клиента не предлагало ни одного
 * места (#423).
 *
 * Словарь: FloorMap/SeatStateNames.cs
 */
export const SeatStateNames = {
  Free: 'Free',
  /** ПК на связи и заперт: гость может сесть — это то же «свободно». */
  Locked: 'Locked',
  Active: 'Active',
  Paused: 'Paused',
  Ending: 'Ending',
  /** ПК не привязан к месту или не одобрен. */
  Maintenance: 'Maintenance',
  Offline: 'Offline',
} as const;
export type SeatStateName = (typeof SeatStateNames)[keyof typeof SeatStateNames];

/**
 * How a session's billable time is bounded. Open is an open tab
 * (postpaid's natural mode) with no end boundary; Fixed reserves a
 * known duration up front and ends at `StartedAtUtc + DurationMinutes`.
 *
 * Словарь: Sessions/SessionDurationModes.cs
 */
export const SessionDurationModes = {
  Open: 'open',
  Fixed: 'fixed',
} as const;
export type SessionDurationMode = (typeof SessionDurationModes)[keyof typeof SessionDurationModes];

/**
 * Машинные имена отказов по управлению сессией. См. Reservations.ReservationErrorCodeNames
 * — та же причина: карта пола обновляется по SignalR, но между тем, что видит стойка, и тем, что
 * уже случилось на сервере, всегда есть зазор в доли секунды, и отказ в него нужно назвать.
 *
 * Словарь: Sessions/SessionErrorCodeNames.cs
 */
export const SessionErrorCodeNames = {
  /** Место обещано другому гостю по брони: сам игрок садится и продлевает только до её начала. */
  SeatReserved: 'seat_reserved',
  /** ПК заблокировал администратор: сам игрок продлить не может, стойка может. */
  LockedByStaff: 'locked_by_staff',
  /** Продлить можно только идущую или на паузе сессию — эту уже закрыли или отменили. */
  NotExtendable: 'session_not_extendable',
  /** Перенести можно только идущую сессию. */
  NotTransferable: 'session_not_transferable',
  /** На паузу можно поставить только идущую сессию. */
  NotPausable: 'session_not_pausable',
  /** Снять с паузы можно только сессию, которая на паузе. */
  NotResumable: 'session_not_resumable',
  /** Закончить можно только идущую или на паузе сессию. */
  NotEndable: 'session_not_endable',
  /** Завершить без оплаты сессию с долгом можно только с причиной. */
  UnpaidReasonRequired: 'unpaid_reason_required',
  /** Рассчитать и закрыть счёт можно только по идущей сессии — эту уже закрыли. */
  NotCheckoutable: 'session_not_checkoutable',
  /** Сумма разбивки по способам оплаты не сходится со счётом — счёт успел измениться. */
  CheckoutSplitMismatch: 'checkout_split_mismatch',
  /** Тариф успел измениться: сумма, которую оператор назвал гостю, уже не та. */
  PriceChanged: 'price_changed',
  /** Наличными платит гость без аккаунта; клиенту клуба этот режим не подходит. */
  CashBillingGuestOnly: 'cash_billing_guest_only',
  /** На этом месте или ПК уже идёт сессия: перенос и посадка по брони некуда. */
  SeatUnavailable: 'seat_unavailable',
  /** Сессию изменили с тех пор, как экран её прочитал. */
  StaleVersion: 'stale_version',
  /** На месте или ПК уже идёт сессия. */
  SeatOccupied: 'seat_occupied',
  StartInvalid: 'session_start_invalid',
  StartConflict: 'session_start_conflict',
  /** Клуб закрыл ПК этого места на обслуживание. */
  DeviceInMaintenance: 'device_in_maintenance',
} as const;
export type SessionErrorCodeName = (typeof SessionErrorCodeNames)[keyof typeof SessionErrorCodeNames];

/**
 * Как платформа подписывает аренду сессии: этим именем сервер помечает подпись, а агент её принимает.
 *
 * Словарь: Sessions/SessionLeaseSigning.cs
 */
export const SessionLeaseSigning = {
  Algorithm: 'ECDSA-P256-SHA256',
} as const;
export type SessionLeaseSigningValue = (typeof SessionLeaseSigning)[keyof typeof SessionLeaseSigning];

/** Словарь: Sessions/SessionLifecycleChangedDto.cs */
export const SessionLifecycleKinds = {
  Started: 'started',
  Extended: 'extended',
  Transferred: 'transferred',
  Ended: 'ended',
  Paused: 'paused',
  Resumed: 'resumed',
  Checkout: 'checkout',
} as const;
export type SessionLifecycleKind = (typeof SessionLifecycleKinds)[keyof typeof SessionLifecycleKinds];

/**
 * С чего началась сессия. Раньше на этот вопрос отвечали догадкой по косвенным признакам —
 * «раз есть бронь, значит по брони», — и догадка врала на любом нестандартном вечере.
 * Пустая строка — законный ответ «неизвестно» для строк, заведённых до того, как вопрос начали
 * задавать. Подставлять вместо неё Operator нельзя: это уже утверждение, а не факт.
 *
 * Словарь: Sessions/SessionOriginNames.cs
 */
export const SessionOriginNames = {
  /** Посадил администратор за стойкой. */
  Operator: 'operator',
  /**
   * Игрок сел сам. Именно «сам», а не «по PIN»: самопосадка идёт и из приложения, где никакого
   * PIN человек не набирал, — имя по механизму врало бы в самом поле, заведённом ради правды.
   */
  SelfService: 'self_service',
  /** Сессия выросла из брони: человек пришёл на забронированное время. */
  Reservation: 'reservation',
  /**
   * Посадил администратор без интернета: Панель открыла ПК офлайн-арендой, а сервер узнал о сессии
   * из журнала кассы, когда связь вернулась (docs/roadmap/offline-front-desk.md).
   */
  Offline: 'offline',
} as const;
export type SessionOriginName = (typeof SessionOriginNames)[keyof typeof SessionOriginNames];

/**
 * Почему сессия на паузе, если не по кнопке администратора.
 *
 * Словарь: Sessions/SessionStateNames.cs
 */
export const SessionPauseReasonNames = {
  /**
   * В клубе отключали свет дольше получаса: время гостя возвращено, сессия ждёт его. Такую паузу не
   * закрывает правило долгой паузы — гость мог уйти переждать.
   */
  Power: 'power',
  /**
   * Игрок закончил сам или вышла долгая пауза, а за сессию не заплачено: время остановлено, ПК заперт,
   * сессия ждёт расчёта на кассе. Сама не закрывается.
   */
  Checkout: 'checkout',
} as const;
export type SessionPauseReasonName = (typeof SessionPauseReasonNames)[keyof typeof SessionPauseReasonNames];

/**
 * Что сервер велит ПК после сверки сессии. Запереть и отпереть совпадают с типами команд
 * (`DeviceCommandTypeNames`): сервер тут же отправляет ПК команду того же типа.
 *
 * Словарь: Sessions/SessionReconciliationActionNames.cs
 */
export const SessionReconciliationActionNames = {
  Lock: 'lock',
  Unlock: 'unlock',
  /** ПК прав, менять нечего. */
  Continue: 'continue',
} as const;
export type SessionReconciliationActionName = (typeof SessionReconciliationActionNames)[keyof typeof SessionReconciliationActionNames];

/** Словарь: Sessions/SessionStateNames.cs */
export const SessionStateNames = {
  Requested: 'requested',
  Active: 'active',
  Paused: 'paused',
  Ending: 'ending',
  Ended: 'ended',
  Failed: 'failed',
  Reconciled: 'reconciled',
} as const;
export type SessionStateName = (typeof SessionStateNames)[keyof typeof SessionStateNames];

/**
 * Следы, которые агент стирает, когда сессия кончилась и ПК заперт (спека оболочки, §6.4). Пути
 * у каждого пункта точные и зашиты в агента: из Панели приезжает только «стирать или нет», а не
 * путь — иначе профиль защиты стал бы пультом удаления любых файлов на ПК зала. Сохранения игр в
 * этих путях не лежат.
 *
 * Словарь: Devices/ProtectionProfileContracts.cs
 */
export const SessionTraceNames = {
  /** Вход в Steam: запомненные аккаунты, автовход, кэш входа, куки магазина. */
  Steam: 'steam',
  /** Профили браузеров целиком: пароли, куки, история, открытые вкладки. */
  Browsers: 'browsers',
  /** Вход в Epic, Battle.net, Riot и Ubisoft Connect. */
  Launchers: 'launchers',
  /** Discord и Telegram Desktop: вход и переписка. */
  Messengers: 'messengers',
} as const;
export type SessionTraceName = (typeof SessionTraceNames)[keyof typeof SessionTraceNames];

/** Словарь: Shell/ShellBridgeContracts.cs */
export const ShellBridgeErrorCodeNames = {
  /** Номер или ПИН-код не подошли. */
  SignInRefused: 'sign_in_refused',
  /** С этого ПК слишком много неудачных входов. */
  TooManyAttempts: 'too_many_attempts',
  /** На ПК идёт чужая сессия. */
  SessionNotYours: 'session_not_yours',
  /** Агента нет на связи — войти и запустить игру сейчас нельзя. */
  AgentUnavailable: 'agent_unavailable',
  /** Агент на месте, а до сервера клуба не достучался. */
  PlatformUnreachable: 'platform_unreachable',
  /** Такого хост пока не умеет: запрос из более новой страницы или раздел следующего этапа. */
  NotSupported: 'not_supported',
  /** Windows не дала поменять звук, микрофон или раскладку — например, нет устройства. */
  SystemUnavailable: 'system_unavailable',
  /** У запущенной игры нет окна, которое можно вывести вперёд: оно ещё не открылось или уже закрыто. */
  AppWindowNotFound: 'app_window_not_found',
} as const;
export type ShellBridgeErrorCodeName = (typeof ShellBridgeErrorCodeNames)[keyof typeof ShellBridgeErrorCodeNames];

/** Словарь: Shell/ShellBridgeContracts.cs */
export const ShellBridgeEventTypeNames = {
  /** Состояние ПК от агента — PlayerShellStateDto. */
  StateChanged: 'state.changed',
  /** Вошёл ли игрок на этом ПК — ShellAuthStateDto. */
  AuthChanged: 'auth.changed',
  /** Мышь или клавиатура тронуты: витрина уступает место окну входа. */
  InputActivity: 'input.activity',
  /** Тишина дольше порога: окно входа закрывается, вошедший выходит. */
  InputIdle: 'input.idle',
  /** Громкость, микрофон, раскладка — ShellSystemStateDto. */
  SystemChanged: 'system.changed',
  /** Игрок нажал сочетание клавиш «Мои приложения»: страница открывает панель. */
  AppsPanelRequested: 'apps.panelRequested',
} as const;
export type ShellBridgeEventTypeName = (typeof ShellBridgeEventTypeNames)[keyof typeof ShellBridgeEventTypeNames];

/**
 * Мост хост ↔ интерфейс оболочки, версия 2 (спека оболочки, §4.4). Конверт запроса и ответа —
 * общий, из @afk4/host-bridge; здесь — имена и тела. Записи C# дают типы и хосту, и странице:
 * две руками написанные копии однажды разошлись бы.
 *
 * Словарь: Shell/ShellBridgeContracts.cs
 */
export const ShellBridgeRequestTypeNames = {
  /**
   * Страница загрузилась и слушает. Ответ — ShellSnapshotDto: всё, что хост уже знает. Без
   * этого состояние, отправленное до того, как React подписался, терялось бы, и экран ждал бы
   * следующего пульса агента.
   */
  ShellReady: 'shell.ready',
  /** Войти номером и ПИН-кодом — через агента, токены привязаны к этому ПК. */
  AuthSignIn: 'auth.signIn',
  AuthSignOut: 'auth.signOut',
  /**
   * Сервер ответил странице 401 — хост проверяет, кончился ли вход. Доступ игрока на ПК живёт
   * 15 минут и без связи успевает истечь, а обновление живёт 12 часов: хост идёт за новым
   * доступом, и игрок остаётся в своей сессии. Ответ — ShellAuthStateDto; если сервер отказал
   * и обновлению, вход забывается и страница узнаёт об этом событием auth.changed.
   */
  AuthRefresh: 'auth.refresh',
  /** Запустить игру из библиотеки клуба. */
  AppLaunch: 'app.launch',
  /** «Вернуться» в запущенную игру: хост выводит её окно вперёд. В теле — `launchId`. */
  AppFocus: 'app.focus',
  /** «Закрыть» запущенную игру: агент закрывает её с дочерними процессами. В теле — `launchId`. */
  AppClose: 'app.close',
  /** Позвать администратора к этому ПК. */
  AssistCall: 'assist.call',
  SystemSetVolume: 'system.setVolume',
  SystemSetMicMuted: 'system.setMicMuted',
  SystemSetLayout: 'system.setLayout',
  /**
   * Применить «Мои настройки» игрока — ShellApplyPreferencesDto. Хост запоминает, как было у
   * клуба, и возвращает это сам, когда игрок выходит или сессия кончается: страница об этом не
   * просит, иначе зависшая страница оставила бы следующему гостю чужую мышь.
   */
  SystemApplyPreferences: 'system.applyPreferences',
  /** Язык интерфейса выбран на экране: хост запоминает его до выхода игрока. */
  UiSetLocale: 'ui.setLocale',
  /**
   * Рекламная карточка витрины ушла с экрана — ShellShowcaseImpressionDto. Хост передаёт агенту,
   * тот копит суммы и отправляет пачками; карточки клуба не считаются.
   */
  ShowcaseImpression: 'showcase.impression',
  /** Кнопка «Вернуть в зал» на полосе обслуживания. */
  MaintenanceReturn: 'maintenance.return',
} as const;
export type ShellBridgeRequestTypeName = (typeof ShellBridgeRequestTypeNames)[keyof typeof ShellBridgeRequestTypeNames];

/** Словарь: Shell/ShellBridgeContracts.cs */
export const ShellKeyboardLayoutNames = {
  Russian: 'RU',
  English: 'EN',
  Tajik: 'TG',
} as const;
export type ShellKeyboardLayoutName = (typeof ShellKeyboardLayoutNames)[keyof typeof ShellKeyboardLayoutNames];

/** Словарь: Shell/ShellPipeProtocol.cs */
export const ShellPipeErrorCodeNames = {
  ProtocolMismatch: 'protocol_mismatch',
  /**
   * Хост подключился не из консольной сессии — например, по удалённому рабочему столу.
   * Состояние этого ПК и запуск игр принадлежат тому, кто сидит за монитором.
   */
  WrongSession: 'wrong_session',
  InvalidPayload: 'invalid_payload',
  UnknownRequest: 'unknown_request',
  /** Игры запускаются только во время сессии. */
  NoSession: 'no_session',
  AppNotAllowed: 'app_not_allowed',
  /** Игра в списке клуба, но её файла на этом ПК нет. */
  AppMissing: 'app_missing',
  LaunchFailed: 'launch_failed',
  /** Такой запуск уже не числится: игру закрыли сами или сессия кончилась. */
  AppNotRunning: 'app_not_running',
  /** До платформы не достучались — стойка о вызове не узнала. */
  PlatformUnreachable: 'platform_unreachable',
  /** Хосту некуда отправить запрос: агента нет на другом конце канала. */
  AgentUnavailable: 'agent_unavailable',
  /** Номер или ПИН-код не подошли. Те же имена, что у сервера и моста к странице. */
  SignInRefused: 'sign_in_refused',
  TooManyAttempts: 'too_many_attempts',
  /** На ПК идёт чужая сессия: вход верный, но открыть вошедшему нечего. */
  SessionNotYours: 'session_not_yours',
  /** Клуб закрыл этот ПК на обслуживание — вход на нём закрыт. */
  DeviceInMaintenance: 'device_in_maintenance',
} as const;
export type ShellPipeErrorCodeName = (typeof ShellPipeErrorCodeNames)[keyof typeof ShellPipeErrorCodeNames];

/** Словарь: Shell/ShellPipeProtocol.cs */
export const ShellPipeMessageTypeNames = {
  /** Хост представляется первым; без этого агент ничего не шлёт. */
  Hello: 'hello',
  /** Агент прощается: версия протокола не та или хост не из той сессии. */
  Bye: 'bye',
  State: 'state',
  Request: 'request',
  Reply: 'reply',
  /** Агент передаёт хосту команду клуба: выйти из аккаунта игрока или показать сообщение. */
  Command: 'command',
  /**
   * Игрок вошёл: агент отдаёт хосту токены. Один кадр на оба пути — ПИН-код и QR: вход по QR
   * приходит без запроса хоста, и отвечать на него нечем, кроме отдельного кадра.
   */
  Auth: 'auth',
} as const;
export type ShellPipeMessageTypeName = (typeof ShellPipeMessageTypeNames)[keyof typeof ShellPipeMessageTypeNames];

/** Словарь: Shell/ShellPipeProtocol.cs */
export const ShellPipeRequestTypeNames = {
  /** Запустить игру из списка клуба. В теле — `appId`. */
  Launch: 'launch',
  /** Позвать администратора к этому ПК. */
  Assist: 'assist',
  /**
   * Войти номером и ПИН-кодом. В теле — `phone` и `pin`. Удачный ответ пуст: токены
   * приходят кадром ShellPipeMessageTypeNames.Auth.
   */
  SignInPin: 'signIn.pin',
  /**
   * «Вернуть в зал» с самого ПК (спека оболочки, §6.5): агент говорит серверу и закрывает
   * рабочий стол техника. Тело пустое.
   */
  MaintenanceReturn: 'maintenance.return',
  /**
   * За ПК кто-то есть: тронуты мышь или клавиатура. Не чаще раза в 20 секунд; по нему агент не
   * выключает простаивающий ПК под рукой человека и отменяет уже назначенное выключение. Тело пустое.
   */
  Activity: 'activity',
  /**
   * Рекламная карточка витрины отстояла на экране. В теле — `cardId` и `shownMs`.
   * Агент считает только рекламу и только на свободном ПК.
   */
  ShowcaseImpression: 'showcase.impression',
  /**
   * Закрыть запущенную игроком игру вместе с дочерними процессами. В теле — `launchId` из
   * LaunchedAppDto. Закрываются только запуски из библиотеки в этой сессии.
   */
  CloseApp: 'app.close',
} as const;
export type ShellPipeRequestTypeName = (typeof ShellPipeRequestTypeNames)[keyof typeof ShellPipeRequestTypeNames];

/**
 * Картинки для экрана игрока — обложки игр и витрина. Агент кладёт их в общую папку ПК,
 * хост отдаёт её странице отдельным виртуальным хостом, только на чтение: без сети экран
 * показывает то, что уже скачано.
 *
 * Словарь: Shell/ShellShowcaseAssets.cs
 */
export const ShellShowcaseAssets = {
  VirtualHost: 'showcase.afk4.local',
  CoversFolder: 'covers',
  CardsFolder: 'cards',
} as const;
export type ShellShowcaseAsset = (typeof ShellShowcaseAssets)[keyof typeof ShellShowcaseAssets];

/**
 * Машинные имена отказов по сменам и кассе. См. Tariffs.TariffErrorCodeNames — та же
 * причина: у кассы эти отказы самые частые, а без кода до кассира доезжала английская фраза
 * сервера вместе с сырым телом ответа.
 *
 * Словарь: Shifts/ShiftErrorCodeNames.cs
 */
export const ShiftErrorCodeNames = {
  /** В филиале уже открыта смена — вторую открыть нельзя. */
  AlreadyOpen: 'shift_already_open',
  /** Смену уже закрыли: скорее всего, это сделал сосед по кассе. */
  AlreadyClosed: 'shift_already_closed',
  /** Валюта операции не совпадает с валютой смены. */
  CurrencyMismatch: 'shift_currency_mismatch',
  /** Расхождение по кассе больше допуска — нужна подпись старшего. */
  SignOffRequired: 'shift_sign_off_required',
  /** Подписать расхождение должен не тот, кто смену открыл или закрывает. */
  SignOffMustDiffer: 'shift_sign_off_must_differ',
  /** У выбранного сотрудника нет права подписывать расхождение. */
  SignOffNotAuthorized: 'shift_sign_off_not_authorized',
  /** Подписант не ввёл свой ПИН. Старая Панель поля для него не имеет: её надо обновить. */
  SignOffPinRequired: 'shift_sign_off_pin_required',
  /** ПИН подписанта не подошёл. */
  SignOffPinInvalid: 'shift_sign_off_pin_invalid',
  /** Свою подпись без причины не принимаем. */
  SignOffReasonRequired: 'shift_sign_off_reason_required',
  /** Внесение и изъятие наличных возможны только при открытой смене. */
  CashMovementNeedsOpenShift: 'cash_movement_needs_open_shift',
  /** Изъять просят больше, чем лежит в ящике смены. */
  CashOutExceedsDrawer: 'cash_out_exceeds_drawer',
  /** Операция с наличными без открытой смены. */
  OpenShiftRequired: 'open_shift_required',
} as const;
export type ShiftErrorCodeName = (typeof ShiftErrorCodeNames)[keyof typeof ShiftErrorCodeNames];

/**
 * Причины подписи, которые пишет не человек: экраны и выгрузки переводят их сами.
 *
 * Словарь: Shifts/ShiftSignOffReasonNames.cs
 */
export const ShiftSignOffReasonNames = {
  /** Смену сдали без связи сверх допуска: подписать было некому. */
  OfflineUnsigned: 'offline: closed without connection, no manager sign-off',
} as const;
export type ShiftSignOffReasonName = (typeof ShiftSignOffReasonNames)[keyof typeof ShiftSignOffReasonNames];

/** Словарь: Shifts/ShiftStateNames.cs */
export const ShiftStateNames = {
  Open: 'open',
  Closed: 'closed',
} as const;
export type ShiftStateName = (typeof ShiftStateNames)[keyof typeof ShiftStateNames];

/**
 * Машинные имена отказов по заказам бара. Английская фраза сервера в интерфейс не попадает: игрок
 * читает текст на своём языке, выбранный по этому коду.
 *
 * Словарь: Shop/ShopOrderErrorCodeNames.cs
 */
export const ShopOrderErrorCodeNames = {
  /**
   * Заказ уже не в том состоянии, из которого можно сделать это действие: его принял бар или
   * отменили раньше. Игрок отменяет только то, что бар ещё не взял в работу.
   */
  InvalidTransition: 'invalid_transition',
  PlacementContextInvalid: 'placement_context_invalid',
  NoActiveSession: 'no_active_session',
} as const;
export type ShopOrderErrorCodeName = (typeof ShopOrderErrorCodeNames)[keyof typeof ShopOrderErrorCodeNames];

/** Словарь: Shop/ShopOrderStatusNames.cs */
export const ShopOrderStatusNames = {
  Placed: 'placed',
  Accepted: 'accepted',
  Delivered: 'delivered',
  Cancelled: 'cancelled',
} as const;
export type ShopOrderStatusName = (typeof ShopOrderStatusNames)[keyof typeof ShopOrderStatusNames];

/** Словарь: Showcase/ShowcaseContracts.cs */
export const ShowcaseCardKindNames = {
  News: 'news',
  Tariff: 'tariff',
  Product: 'product',
  Tournament: 'tournament',
  Packages: 'packages',
  BarHit: 'bar_hit',
  /** Реклама платформы: только на свободном ПК и с меткой «Реклама · рекламодатель». */
  Ad: 'ad',
} as const;
export type ShowcaseCardKindName = (typeof ShowcaseCardKindNames)[keyof typeof ShowcaseCardKindNames];

/**
 * Машинные причины отказа на входе сотрудника. Клиент по ним и подбирает слова: текст сервера
 * английский, а мастер и приложение клуба работают на трёх языках.
 *
 * Словарь: Identity/StaffAuthErrorCodeNames.cs
 */
export const StaffAuthErrorCodeNames = {
  /**
   * Пять промахов подряд — вход в эту учётную запись закрыт на четверть часа. Отдельно от
   * обычного «неверно»: там человек ищет опечатку, здесь ждёт.
   */
  TooManyPasswordAttempts: 'too_many_password_attempts',
} as const;
export type StaffAuthErrorCodeName = (typeof StaffAuthErrorCodeNames)[keyof typeof StaffAuthErrorCodeNames];

/**
 * Пути входа сотрудника **до** того, как известна организация. По той же причине, что
 * Install.InstallRoutes и StaffRoutes: строка, живущая в двух
 * местах, однажды уже развела мастер и сервер.
 * Здесь она разводила их прямо сейчас: мастер слал на эти корневые адреса, а сервер отвечал
 * только под `/api/organizations/{id}/auth/staff/*`. Обе стороны были покрыты зелёными
 * тестами — каждая проверяла себя, — а на живом API мастер получал 404 на первом же экране.
 * Почему корень, а не канонический префикс организации: мастер ставит первый ПК в клубе и
 * узнаёт организацию **из ответа на вход**. Требовать её в пути — значит требовать знать
 * ответ до вопроса. Тот же довод уже принят для сброса пароля
 * (`/api/auth/staff/forgot-password*`), который живёт в корне с самого начала.
 * Организационные копии этих маршрутов остаются: их знают установленные в поле сборки
 * Organization Admin, которые организацию как раз знают — она записана на машине.
 *
 * Словарь: Identity/StaffAuthRoutes.cs
 */
export const StaffAuthRoutes = {
  /** Вход в названную организацию: она приходит в теле запроса. */
  SignIn: '/api/auth/staff/sign-in',
  /**
   * Вход по логину или почте без организации. Один ответ — токен; несколько — 409 со списком
   * клубов, из которого человек выбирает и возвращается сюда через SignIn.
   */
  SignInByLogin: '/api/auth/staff/sign-in-by-login',
  /**
   * Вход по подтверждённому телефону. Номер уникален по сети, поэтому организация выводится
   * из него самого и в пути не нужна.
   */
  SignInByPhone: '/api/auth/staff/sign-in-by-phone',
  /**
   * Первый шаг входа по номеру: что спросить дальше — ПИН или код первого входа. Номер уникален
   * по сети, поэтому организация не нужна и здесь.
   */
  NextStep: '/api/auth/staff/next-step',
  /** Забытый пароль: код сброса на почту. */
  ForgotPassword: '/api/auth/staff/forgot-password',
  /** Новый пароль по коду из письма. */
  ResetPassword: '/api/auth/staff/reset-password',
  /** Забытый пароль: код сброса на подтверждённый телефон. */
  ForgotPasswordByPhone: '/api/auth/staff/forgot-password-by-phone',
  /** Новый пароль по коду из сообщения. */
  ResetPasswordByPhone: '/api/auth/staff/reset-password-by-phone',
  /** Проверить код первого входа, не принимая приглашение. */
  CheckInvite: '/api/staff/invites/check',
  /** Принять приглашение: код первого входа и новый ПИН. Ответ сразу несёт вход. */
  AcceptInvite: '/api/staff/invites/accept',
} as const;
export type StaffAuthRoute = (typeof StaffAuthRoutes)[keyof typeof StaffAuthRoutes];

/**
 * Машинные имена отказов при приглашении сотрудника. См.
 * Install.InstallErrorCodeNames — та же причина: отказ нужно назвать на языке того,
 * кто его читает.
 *
 * Словарь: Identity/StaffInviteErrorCodeNames.cs
 */
export const StaffInviteErrorCodeNames = {
  /** Номер не похож на телефон — приглашение уходит SMS, слать его некуда. */
  InvalidPhone: 'invalid_phone',
  /** Логин уже занят другим сотрудником клуба. */
  UserNameTaken: 'staff_username_taken',
  /** Номер уже принадлежит сотруднику клуба. */
  PhoneTaken: 'staff_phone_taken',
} as const;
export type StaffInviteErrorCodeName = (typeof StaffInviteErrorCodeNames)[keyof typeof StaffInviteErrorCodeNames];

/** Словарь: Identity/StaffInviteDto.cs */
export const StaffInviteStatusNames = {
  /** Код действует: сотрудник может войти. */
  Pending: 'pending',
  /** Сутки прошли — нужен новый код. */
  Expired: 'expired',
  /** Три неверных кода — этот больше не пустит. */
  Exhausted: 'exhausted',
} as const;
export type StaffInviteStatusName = (typeof StaffInviteStatusNames)[keyof typeof StaffInviteStatusNames];

/**
 * Почему сервер не дал изменить сотрудника: роли, филиалы, отключение. Отказы по правилу, а не
 * по сбою, поэтому Панель называет причину и того, кто может сделать это вместо человека.
 *
 * Словарь: Identity/StaffManagementErrorCodeNames.cs
 */
export const StaffManagementErrorCodeNames = {
  /** Себя из филиала не убирают: так легко остаться без доступа. */
  RemoveSelf: 'staff_remove_self',
  /** Владельца клуба из филиала не убирают. */
  RemoveOwner: 'staff_remove_owner',
  /** Владельца и управляющего филиалом меняет только владелец клуба. */
  TargetOutranks: 'staff_target_outranks',
  /** Свою учётную запись не отключают: выйти из неё обратно будет нельзя. */
  DeactivateSelf: 'staff_deactivate_self',
} as const;
export type StaffManagementErrorCodeName = (typeof StaffManagementErrorCodeNames)[keyof typeof StaffManagementErrorCodeNames];

/**
 * Второй шаг входа по номеру. Код первого входа нужен, потому что номер — не секрет: без него
 * ПИН новому сотруднику успел бы назначить любой, кто знает его номер.
 *
 * Словарь: Identity/StaffSignInNextStepContracts.cs
 */
export const StaffSignInStepNames = {
  /** У номера есть ПИН — спросить его. */
  Pin: 'pin',
  /** Руководитель добавил сотрудника, тот ещё не входил: спросить код первого входа, потом новый ПИН. */
  InviteCode: 'invite-code',
  /** Код первого входа истёк или исчерпал попытки — нужен новый от руководителя. */
  InviteExpired: 'invite-expired',
  /** Номер не заведён ни в одном клубе. */
  Unknown: 'unknown',
} as const;
export type StaffSignInStepName = (typeof StaffSignInStepNames)[keyof typeof StaffSignInStepNames];

/** Словарь: Identity/StaffTelegramContracts.cs */
export const StaffTelegramErrorCodeNames = {
  /** У платформы нет бота (не задан Telegram__BotToken). */
  NotConfigured: 'telegram_not_configured',
  /** Telegram не ответил, когда спросили имя бота для ссылки. */
  Unreachable: 'telegram_unreachable',
} as const;
export type StaffTelegramErrorCodeName = (typeof StaffTelegramErrorCodeNames)[keyof typeof StaffTelegramErrorCodeNames];

/** Словарь: Inventory/StockMovementTypeNames.cs */
export const StockMovementTypeNames = {
  Purchase: 'purchase',
  Sale: 'sale',
  Refund: 'refund',
  Adjustment: 'adjustment',
} as const;
export type StockMovementTypeName = (typeof StockMovementTypeNames)[keyof typeof StockMovementTypeNames];

/** Словарь: Platform/Organizations/SubscriptionStatusNames.cs */
export const SubscriptionStatusNames = {
  Trial: 'trial',
  Active: 'active',
  PastDue: 'past_due',
  Cancelled: 'cancelled',
} as const;
export type SubscriptionStatusName = (typeof SubscriptionStatusNames)[keyof typeof SubscriptionStatusNames];

/**
 * Языки, на которых система разговаривает с человеком. Список один на весь продукт: язык, который
 * можно выбрать в профиле, но нельзя отрендерить в SMS, — это молчаливая подмена выбора на русский.
 *
 * Словарь: Localization/SupportedLocales.cs
 */
export const SupportedLocales = {
  Russian: 'ru',
  English: 'en',
  Tajik: 'tg',
} as const;
export type SupportedLocale = (typeof SupportedLocales)[keyof typeof SupportedLocales];

/**
 * Машинные имена отказов по тарифам. См. Install.InstallErrorCodeNames — та же
 * причина: отказ нужно назвать на языке того, кто его читает.
 *
 * Словарь: Tariffs/TariffErrorCodeNames.cs
 */
export const TariffErrorCodeNames = {
  /** Тариф с таким именем в филиале уже есть. */
  NameTaken: 'tariff_name_taken',
  /** Эту версию тарифа уже использовали сессии — редактировать нельзя, только новую версию. */
  VersionInUse: 'tariff_version_in_use',
  /** Выбранный тариф сняли с публикации или он принадлежит другому филиалу. */
  NotAvailable: 'tariff_not_available',
  /** Тариф существует, но на это время не действует: окно «с» и «по» закрыто. */
  OutsideItsHours: 'tariff_outside_its_hours',
} as const;
export type TariffErrorCodeName = (typeof TariffErrorCodeNames)[keyof typeof TariffErrorCodeNames];

/** Словарь: Tips/TipContracts.cs */
export const TipErrorCodeNames = {
  /** Вернуть чаевые можно только из открытой смены. */
  ShiftClosed: 'tip_shift_closed',
  AlreadyReversed: 'tip_already_reversed',
  /** Всё, что пришло за смену, уже выдано. */
  NothingToPay: 'tip_nothing_to_pay',
  /** Эти чаевые уже выданы из кассы — вернуть их игроку значит заплатить дважды. */
  AlreadyPaidOut: 'tip_already_paid_out',
  /** Чаевые закрытой смены выдают из кассы открытой — а открытой смены в филиале нет. */
  NoOpenShift: 'tip_no_open_shift',
} as const;
export type TipErrorCodeName = (typeof TipErrorCodeNames)[keyof typeof TipErrorCodeNames];

/** Словарь: Tips/TipContracts.cs */
export const TipUnavailableReasonNames = {
  Disabled: 'disabled',
  /** В филиале нет открытой смены — деньги некому отдать. */
  NoShift: 'no_shift',
  NotEnded: 'not_ended',
  TooLate: 'too_late',
  AlreadyTipped: 'already_tipped',
  NotEnoughBalance: 'not_enough_balance',
  InvalidAmount: 'invalid_amount',
} as const;
export type TipUnavailableReasonName = (typeof TipUnavailableReasonNames)[keyof typeof TipUnavailableReasonNames];

/**
 * Чем платят по заявке на пополнение.
 *
 * Словарь: Players/PlayerTopUpIntentDto.cs
 */
export const TopUpMethodNames = {
  /** Деньги вносят на стойке, заявку подтверждает кассир. Способ по умолчанию. */
  Counter: 'counter',
  /** Платят из приложения банка Эсхата; деньги зачисляет подтверждение банка. */
  Eskhata: 'eskhata',
  /** Перевод по ссылке DC, которую заводит кассир; подтверждает он же на стойке. */
  Dc: 'dc',
} as const;
export type TopUpMethodName = (typeof TopUpMethodNames)[keyof typeof TopUpMethodNames];

/**
 * Коды отказов, по которым клиент собирает фразу. Текст отказа — дело клиента, а код — общий
 * язык сервера и приложения.
 *
 * Словарь: Tournaments/TournamentStateNames.cs
 */
export const TournamentRefusalCodes = {
  NotPublished: 'tournament_not_published',
  AlreadyStarted: 'tournament_already_started',
  Full: 'tournament_full',
  AlreadyRegistered: 'tournament_already_registered',
  NotRegistered: 'tournament_not_registered',
  InsufficientFunds: 'insufficient_funds',
  Cancelled: 'tournament_cancelled',
} as const;
export type TournamentRefusalCode = (typeof TournamentRefusalCodes)[keyof typeof TournamentRefusalCodes];

/**
 * Что с записью игрока на событие.
 *
 * Словарь: Tournaments/TournamentStateNames.cs
 */
export const TournamentRegistrationStateNames = {
  Registered: 'registered',
  Cancelled: 'cancelled',
} as const;
export type TournamentRegistrationStateName = (typeof TournamentRegistrationStateNames)[keyof typeof TournamentRegistrationStateNames];

/**
 * Что с событием клуба прямо сейчас.
 *
 * Словарь: Tournaments/TournamentStateNames.cs
 */
export const TournamentStateNames = {
  /** Черновик: клуб составляет событие, игрок его не видит. */
  Draft: 'draft',
  /** Опубликовано: событие видно в приложении и на него записываются. */
  Published: 'published',
  /** Отменено клубом. Взносы возвращены всем записавшимся. */
  Cancelled: 'cancelled',
} as const;
export type TournamentStateName = (typeof TournamentStateNames)[keyof typeof TournamentStateNames];

/** Словарь: Updates/UpdateChannelNames.cs */
export const UpdateChannelNames = {
  Stable: 'stable',
  Beta: 'beta',
  Internal: 'internal',
} as const;
export type UpdateChannelName = (typeof UpdateChannelNames)[keyof typeof UpdateChannelNames];

/** Словарь: Updates/UpdateComponentNames.cs */
export const UpdateComponentNames = {
  OrganizationAdmin: 'organization-admin',
  AgentService: 'agent-service',
  PlayerShell: 'player-shell',
} as const;
export type UpdateComponentName = (typeof UpdateComponentNames)[keyof typeof UpdateComponentNames];

/** Словарь: Updates/UpdatePackageSignatureAlgorithmNames.cs */
export const UpdatePackageSignatureAlgorithmNames = {
  EcdsaP256Sha256IeeeP1363: 'ECDSA-P256-SHA256-IEEE-P1363',
} as const;
export type UpdatePackageSignatureAlgorithmName = (typeof UpdatePackageSignatureAlgorithmNames)[keyof typeof UpdatePackageSignatureAlgorithmNames];

/** Словарь: Updates/UpdatePackageStateNames.cs */
export const UpdatePackageStateNames = {
  Registered: 'registered',
  Validated: 'validated',
  Rejected: 'rejected',
  Retired: 'retired',
} as const;
export type UpdatePackageStateName = (typeof UpdatePackageStateNames)[keyof typeof UpdatePackageStateNames];

/** Словарь: Updates/UpdateRolloutStateNames.cs */
export const UpdateRolloutStateNames = {
  Draft: 'draft',
  Active: 'active',
  Paused: 'paused',
  Completed: 'completed',
  RollbackRequested: 'rollback-requested',
  RolledBack: 'rolled-back',
  Cancelled: 'cancelled',
} as const;
export type UpdateRolloutStateName = (typeof UpdateRolloutStateNames)[keyof typeof UpdateRolloutStateNames];

/** Словарь: Updates/UpdateStatusNames.cs */
export const UpdateStatusNames = {
  NotStarted: 'not-started',
  Offered: 'offered',
  Downloading: 'downloading',
  Downloaded: 'downloaded',
  Installing: 'installing',
  Installed: 'installed',
  /**
   * Пакет лёг, но файлы, занятые работающими процессами, Windows заменит только после
   * перезагрузки машины: до неё устройство работает на прежней сборке.
   */
  PendingRestart: 'pending-restart',
  Superseded: 'superseded',
  Failed: 'failed',
  RollbackStarted: 'rollback-started',
  RolledBack: 'rolled-back',
  Deferred: 'deferred',
  ReadyToInstall: 'ready-to-install',
  AwaitingAppExit: 'awaiting-app-exit',
  HealthChecking: 'health-checking',
  RollbackRequired: 'rollback-required',
} as const;
export type UpdateStatusName = (typeof UpdateStatusNames)[keyof typeof UpdateStatusNames];

/** Словарь: Updates/UpdateTargetKindNames.cs */
export const UpdateTargetKindNames = {
  Branch: 'branch',
  Device: 'device',
} as const;
export type UpdateTargetKindName = (typeof UpdateTargetKindNames)[keyof typeof UpdateTargetKindNames];

/** Правило: Ads/ClubAdsContracts.cs */
export const AdComplaintLimits = {
  CommentMax: 500,
  ResolutionMax: 500,
} as const;

/** Правило: Ads/AdContracts.cs */
export const AdLimits = {
  NameMax: 160,
  ContactMax: 400,
  TitleMax: 120,
  BodyMax: 280,
  ImageUrlMax: 2048,
  MaxCities: 50,
  MaxOrganizations: 200,
  ReasonMax: 400,
  LegalNameMax: 200,
  AddressMax: 300,
  /** ИНН в Таджикистане — девять цифр, единый идентификационный номер — десять; запас на иностранных. */
  TaxIdMinDigits: 9,
  TaxIdMaxDigits: 14,
  PermitMax: 120,
  /** Копия картинки, которую сервер хранит и отдаёт ПК вместо чужого адреса. */
  ImageMaxBytes: 2097152,
  /** Больше в пачке с одного ПК за час не бывает: карточка стоит 9 секунд. */
  MaxBatchItems: 500,
  MaxImpressionsPerItem: 10000,
  ReportMaxDays: 92,
} as const;

/** Правило: Platform/Billing/BillingTermsContracts.cs */
export const BillingTermsLimits = {
  MaxTrialDays: 90,
  MaxPromisedPaymentDays: 30,
  MaxFallbackAfterOverdueDays: 60,
} as const;

/** Правило: Ads/ClubAdsContracts.cs */
export const ClubAdsLimits = {
  WindowDays: 30,
} as const;

/**
 * Значения по умолчанию; действующие условия платформа меняет в BillingTermsDto.
 *
 * Правило: Platform/Billing/ClubPlanContracts.cs
 */
export const ClubPlanLimits = {
  TrialDays: 30,
  PromisedPaymentDays: 7,
  /** Сколько дней после срока оплаты клуб живёт на своём тарифе, прежде чем уйти на бесплатный. */
  FallbackAfterOverdueDays: 14,
  FreeDevices: 10,
  PricePerDeviceMinorUnits: 1000,
} as const;

/** Правило: Consoles/ConsoleSeatContracts.cs */
export const ConsoleSeatLimits = {
  DisplayNameMax: 80,
} as const;

/**
 * Блокировка после неверных попыток: пароль сотрудника и администратора платформы, PIN игрока,
 * второй фактор. Одно правило, чтобы подсказка «попробуйте через 15 минут» была верна везде.
 * Порог не про подбор, а про человека, промахнувшегося раскладкой: исправиться он успевает.
 *
 * Правило: Identity/CredentialLockoutLimits.cs
 */
export const CredentialLockoutLimits = {
  /** Сколько неверных попыток подряд до блокировки. */
  MaxFailedAttempts: 5,
  /** На сколько минут вход закрывается после последней неверной попытки. */
  LockoutMinutes: 15,
} as const;

/** Правило: Games/GameLibraryContracts.cs */
export const GameLibraryLimits = {
  MaxGamesPerBranch: 300,
  MaxNameLength: 120,
  MaxDescriptionLength: 2000,
  MaxGenreLength: 60,
  MaxLaunchTargetLength: 200,
  MaxPathLength: 512,
  MaxArgumentsLength: 512,
  MaxCoverUrlLength: 1024,
  MaxAge: 21,
  /**
   * Возрастные отметки, которые формы предлагают на выбор. Отметка только видна игроку — даты
   * рождения у него нет, — поэтому мелкая сетка не нужна. Сервер принимает любое число от 0 до
   * MaxAge: значение вне списка, заведённое раньше, форма показывает как есть.
   */
  AgeMarks: [0, 6, 12, 16, 18],
} as const;

/** Правило: Players/GuestImportContracts.cs */
export const GuestImportLimits = {
  MaxRows: 5000,
  NameMax: 120,
  SourceMax: 60,
  /** Больше миллиона сомони на карточке гостя — почти наверняка ошибка выгрузки. */
  MaxAmountMinorUnits: 100000000,
} as const;

/** Правило: Install/InstallCodeContracts.cs */
export const InstallCodeLimits = {
  MinLifetimeHours: 1,
  /** Неделя: столько живёт образ диска, который раскатывают на зал. */
  MaxLifetimeHours: 168,
  MinDevices: 1,
  MaxDevices: 200,
} as const;

/** Правило: Players/LauncherSignInContracts.cs */
export const LauncherSignInLimits = {
  /** Вход Steam — несколько файлов VDF, это килобайты; предел с запасом. */
  MaxPayloadBytes: 262144,
  CaptureWindowMinutes: 15,
} as const;

/**
 * Длины имён, общие для сервера, колонок базы и форм. Раньше число жило в каждом сервисе и
 * в схеме отдельно: поправили бы одно, и форма пропускала бы то, что сервер отклоняет.
 *
 * Правило: Common/NameLimits.cs
 */
export const NameLimits = {
  /** Название клуба, филиала, тарифа и отображаемое имя человека. */
  NameMax: 160,
  /** Логин сотрудника. */
  UserNameMax: 256,
  /** Название зала. */
  ZoneNameMax: 120,
  /** Название ПК или места. */
  SeatNameMax: 80,
  /** Заголовок турнира и новости. */
  TitleMax: 200,
} as const;

/**
 * Форма PIN — ровно шесть цифр, и это единственное правило входа во всей системе: им садится за
 * ПК гость, им же входят сотрудник клуба, владелец и администратор платформы. Раньше у каждой
 * двери было своё представление о длине, и совпадали они только на бумаге.
 * Цифры именно ASCII: «٦٦٦٦٦٦» — тоже цифры, но набрать их второй раз на чужой раскладке человек
 * не сможет, а `char.IsDigit` их пропускает.
 * Живёт в контрактах, потому что то же правило показывают экраны, прежде чем звать сервер: два
 * разных представления о длине разъехались бы на первой правке.
 *
 * Правило: Identity/PinContracts.cs
 */
export const PinFormat = {
  Length: 6,
} as const;

/**
 * Возраст по дню рождения, который сервер принимает. Младше — это ошибка ввода, а не игрок клуба;
 * старше — тоже. Календарь в приложении не даёт выбрать то, что сервер отвергнет как
 * PlayerProfileErrorCodeNames.InvalidBirthDate.
 *
 * Правило: Players/PlayerBirthDateLimits.cs
 */
export const PlayerBirthDateLimits = {
  MinAge: 5,
  MaxAge: 110,
} as const;

/**
 * Границы брони на компанию.
 * Верхняя граница не про вместимость клуба — её проверяет не эта величина, — а про то, что каждое
 * место группы замораживает деньги отдельной записью журнала. Без потолка одна кнопка в приложении
 * умеет разом заморозить весь кошелёк и наплодить строк, а компания больше восьми человек в
 * киберклубе договаривается голосом, а не через форму.
 *
 * Правило: Reservations/PlayerReservationGroupLimits.cs
 */
export const PlayerReservationGroupLimits = {
  MinSeats: 1,
  MaxSeats: 8,
} as const;

/** Правило: Players/PlayerShellPreferencesContracts.cs */
export const PlayerShellPreferencesLimits = {
  MinMouseSpeed: 1,
  MaxMouseSpeed: 20,
  MinDoubleClickMs: 200,
  MaxDoubleClickMs: 900,
  MaxVolume: 100,
  MaxFavoriteGames: 60,
  MaxRecentGames: 12,
  MaxGameKeyLength: 64,
} as const;

/** Правило: Devices/ProtectionProfileContracts.cs */
export const ProtectionProfileLimits = {
  MinIdleShutdownMinutes: 5,
  MaxIdleShutdownMinutes: 720,
  MaxClubRulesLength: 2000,
  MinutesPerDay: 1440,
} as const;

/** Правило: Reviews/ClubReviewDtos.cs */
export const ReviewLimits = {
  ReplyMax: 1000,
  /** Отзыв игрока после визита. */
  CommentMax: 1000,
} as const;

/**
 * Как выглядит код посадки с монитора ПК и как его читают из набранного. Шесть цифр — столько
 * человек удерживает в голове между экраном и телефоном. Набранное принимается как есть:
 * пробелы и дефисы («123 456») к делу не относятся и отбрасываются.
 * Живёт в контрактах, потому что то же правило применяют экраны, прежде чем звать сервер:
 * приложение, которое требует «ровно шесть цифр подряд», отвергнет код, который сервер принял бы.
 *
 * Правило: Devices/SeatingCodeFormat.cs
 */
export const SeatingCodeFormat = {
  Length: 6,
} as const;

/**
 * Сроки офлайн-аренды, о которых договариваются сервер и агент на ПК.
 *
 * Правило: Sessions/SessionLeaseLimits.cs
 */
export const SessionLeaseLimits = {
  /** Окно офлайна в минутах, пока ни клуб, ни сервер не сказали иного. */
  DefaultGraceMinutes: 15,
  /** Нижняя граница окна офлайна: меньше минуты ПК запирался бы при любой заминке сети. */
  MinGraceMinutes: 1,
  /** Верхняя граница окна офлайна: без связи ПК не работает бесплатно дольше двух часов. */
  MaxGraceMinutes: 120,
  /**
   * За сколько секунд до конца аренды сервер выдаёт новую, а агент при сбое сердцебиения
   * начинает стучаться чаще.
   */
  RefreshThresholdSeconds: 300,
} as const;

/** Правило: Showcase/ShowcaseContracts.cs */
export const ShowcaseLimits = {
  MaxCards: 14,
  MaxNews: 6,
  MaxTariffs: 3,
  MaxProducts: 4,
  MaxPackages: 4,
  /** Экран крупный: длинная новость целиком не влезет, а на ПК её дочитают в приложении. */
  MaxBodyLength: 280,
  TournamentHorizonDays: 14,
  BarHitWindowDays: 30,
  /** Одна продажа за месяц — не хит, а случайность. */
  BarHitMinimumUnits: 3,
  /** Реклама — после каждых двух карточек клуба; без карточек клуба — не больше трёх. */
  ClubCardsPerAd: 2,
  MaxAdsWithoutClubCards: 3,
} as const;

/** Правило: Tips/TipContracts.cs */
export const TipLimits = {
  /** Суммы чаевых в минорных единицах валюты кошелька: 5, 10 и 20. */
  PresetMinorUnits: [500, 1000, 2000],
} as const;

/**
 * Шаблоны цели запуска. Из этих строк сервер строит свои проверки, а экраны получают их
 * генератором: форма называет ошибку у поля, а не отказом после «Сохранить».
 *
 * Шаблоны: Games/GameLibraryContracts.cs
 */
export const GameLibraryPatterns = {
  /**
   * Что подставится в командную строку лаунчера. Только буквы, цифры и немногие знаки: из
   * Панели не должен приехать аргумент, который сломает строку запуска на всём зале.
   */
  LauncherTarget: /^[A-Za-z0-9_.:-]{1,200}$/,
  /** AppID игры в Steam: только цифры. */
  SteamAppId: /^[0-9]{1,10}$/,
  /** Полный путь Windows к exe: `C:\Games\Game\game.exe`. */
  WindowsExe: /^[A-Za-z]:\\[^"<>|?*\r\n]+\.exe$/i,
} as const;

/** Контракт: Identity/AccountActivation/AcceptOrganizationOwnerInviteRequest.cs */
export interface AcceptOrganizationOwnerInviteRequest {
  code: string;
  userName: string;
  displayName: string;
  password: string;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface AcceptPlatformAdminInvitationRequest {
  code: string;
  userName: string;
  displayName: string;
  password: string;
}

/**
 * Приём приглашения: номер, код первого входа от руководителя (SMS его только дублирует) и ПИН,
 * который человек придумывает себе сам.
 *
 * Контракт: Identity/AcceptStaffInviteRequest.cs
 */
export interface AcceptStaffInviteRequest {
  phoneNumber: string;
  code: string;
  password: string;
}

/**
 * Кем человек стал — клуб и логин — и сразу вход: придумав ПИН, он не вводит его второй раз.
 *
 * Контракт: Identity/AcceptStaffInviteRequest.cs
 */
export interface AcceptStaffInviteResponse {
  organizationId: Guid;
  userName: string;
  signIn: StaffSignInResponse;
}

/** Контракт: Players/ActiveSessionDto.cs */
export interface ActiveSessionDto {
  sessionId: Guid;
  seatId: Guid;
  seatName: string;
  startedAtUtc: IsoDateTime;
  /**
   * Режим сессии. "fixed" — оплачена наперёд, показывается остаток; "open" — счётчик времени и
   * накопленная стоимость.
   * "open" | "fixed"
   */
  durationMode: string;
  /** fixed only */
  remainingSeconds: number | null;
  /** open only */
  accruedCostMinorUnits: number | null;
  currencyCode: string;
  /**
   * По какой цене идёт счёт и где человек сидит. Растущая сумма без ставки — это число, которое
   * нечем проверить: видно, что платишь, и не видно, за что. Цена — за час, а не за минуту:
   * клуб продаёт часы, и в них же человек считает.
   * Пусто там, где тарифа у сессии нет вовсе (гостевая, заведённая на стойке руками) — врать
   * подставленной ставкой хуже, чем честно промолчать.
   */
  tariffName?: string | null;
  pricePerHourMinorUnits?: number | null;
  zoneName?: string | null;
  /**
   * Почему игрок не может продлить сам (PlayerOfferUnavailableReasonNames); null — может.
   * Без этого приложение предлагало «Продлить», а внутри отвечало «продлевает администратор».
   */
  extendUnavailableReason?: PlayerOfferUnavailableReasonName | null;
}

/**
 * Что кампания обязана сказать на карточке по закону РТ «О рекламе» (спека рекламы, §8):
 * номер разрешения Минздрава, продажа на расстоянии, обязательная сертификация, условия сделки.
 *
 * Контракт: Ads/AdContracts.cs
 */
export interface AdCampaignComplianceDto {
  /** Разрешение или лицензия Минздрава — обязательно для «Здоровья и красоты» (ст. 17). */
  permitNumber?: string | null;
  /** Продажа на расстоянии: карточка печатает наименование, ИНН и адрес продавца (ст. 14(1)). */
  distanceSelling?: boolean;
  /** Товар подлежит обязательной сертификации: карточка печатает пометку (ст. 5). */
  requiresCertification?: boolean;
  /** В рекламе цена или условия сделки: карточка печатает срок предложения — конец кампании (ст. 26). */
  containsOffer?: boolean;
}

/** Контракт: Ads/AdContracts.cs */
export interface AdCampaignDto {
  campaignId: Guid;
  advertiserId: Guid;
  advertiserName: string;
  name: string;
  /** Одно из AdCategoryNames */
  category: AdCategoryName;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  /** Пусто — все города. */
  cities: string[];
  /** Пусто — все клубы. */
  organizationIds: Guid[];
  /** Одно из AdCampaignStateNames */
  state: AdCampaignStateName;
  creatives: AdCreativeDto[];
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  compliance?: AdCampaignComplianceDto | null;
}

/** Контракт: Ads/ClubAdsContracts.cs */
export interface AdComplaintDto {
  complaintId: Guid;
  organizationId: Guid;
  organizationName: string;
  campaignId: Guid;
  campaignName: string;
  creativeId: Guid;
  creativeTitle: string;
  advertiser: string;
  /** Одно из AdComplaintReasonNames */
  reason: AdComplaintReasonName;
  comment: string | null;
  reportedBy: string;
  createdAtUtc: IsoDateTime;
  resolvedAtUtc: IsoDateTime | null;
  resolution: string | null;
  /** Креатив уже снят с показа. */
  creativeArchived: boolean;
}

/** Контракт: Ads/AdContracts.cs */
export interface AdCreativeDto {
  creativeId: Guid;
  campaignId: Guid;
  /**
   * Заголовок и текст на государственном языке — таджикском (ст. 5 закона о рекламе, закон о
   * госязыке): обязательны и идут на карточке первыми.
   */
  title: string;
  body: string | null;
  imageUrl: string | null;
  /** Одно из AdModerationNames */
  moderation: AdModerationName;
  rejectedReason: string | null;
  moderatedAtUtc: IsoDateTime | null;
  createdAtUtc: IsoDateTime;
  /** Русский — второй строкой по желанию рекламодателя. */
  titleRu?: string | null;
  bodyRu?: string | null;
  /**
   * Слова, которые закон разрешает только с документом («лучший», «№ 1», ст. 7): модератору —
   * подсказка, а не запрет.
   */
  wordingFlags?: string[] | null;
  /** Снят с показа. Показанный креатив не правится и не удаляется: игроки видели именно его. */
  archivedAtUtc?: IsoDateTime | null;
}

/** Контракт: Inventory/AddProductBarcodeRequest.cs */
export interface AddProductBarcodeRequest {
  organizationId: Guid;
  code: string;
  isPrimary?: boolean;
}

/**
 * Строка отчёта показов: креатив в филиале за день. Игрока в строке нет и быть не может.
 *
 * Контракт: Ads/AdContracts.cs
 */
export interface AdImpressionRowDto {
  day: string;
  campaignId: Guid;
  campaignName: string;
  creativeId: Guid;
  creativeTitle: string;
  organizationId: Guid;
  organizationName: string;
  branchId: Guid;
  branchName: string;
  city: string;
  impressions: number;
  shownSeconds: number;
}

/**
 * Реклама платформы в витрине свободного ПК (спека `2026-09-25-platform-ads-design.md`). Продаёт
 * её AFK4, показывается она только клубам с фичей `platform_ads` — это бесплатный тариф.
 *
 * Контракт: Ads/AdContracts.cs
 */
export interface AdvertiserDto {
  advertiserId: Guid;
  /** Имя на карточке: «Реклама · {Name}». */
  name: string;
  contact: string;
  createdAtUtc: IsoDateTime;
  /**
   * Реквизиты для договора и рекламы с продажей на расстоянии (закон РТ «О рекламе», ст. 14(1)):
   * наименование, ИНН (единый идентификационный номер) и место нахождения.
   */
  legalName?: string;
  taxId?: string;
  address?: string;
}

/**
 * Точка помесячного ряда. Год и месяц едут числами: название месяца — дело клиента,
 * у которого есть язык пользователя.
 *
 * Контракт: Platform/Analytics/PlatformAnalyticsContracts.cs
 */
export interface AnalyticsMonthDto {
  year: number;
  month: number;
  recurringMinorUnits: number;
  oneOffMinorUnits: number;
  joined: number;
  left: number;
  payingAtMonthEnd: number;
}

/**
 * Анонс глазами клуба: только то, что ему показывают, плюс прочитал ли ЭТОТ сотрудник.
 *
 * Контракт: Platform/Announcements/AnnouncementContracts.cs
 */
export interface AnnouncementFeedItemDto {
  announcementId: Guid;
  title: string;
  body: string;
  severity: string;
  showFromUtc: IsoDateTime;
  showUntilUtc: IsoDateTime;
  publishedAtUtc: IsoDateTime;
  isRead: boolean;
}

/** Контракт: Devices/AssignDeviceSeatRequest.cs */
export interface AssignDeviceSeatRequest {
  organizationId: Guid;
  seatId: Guid;
}

/** Контракт: Audit/AuditRecordDto.cs */
export interface AuditRecordDto {
  auditRecordId: Guid;
  organizationId: Guid;
  branchId: Guid | null;
  actorStaffUserId: Guid | null;
  action: string;
  targetType: string;
  targetId: string | null;
  outcome: string;
  sourceApp: string;
  detailsJson: string;
  createdAtUtc: IsoDateTime;
  actorPlatformAdminUserId: Guid | null;
  /**
   * Имя клуба-клиента, к которому относится запись. Панель платформы смотрит журнал
   * поверх всей сети, и опознавательный знак «кто» там — имя, а не идентификатор: наизусть их
   * не знает никто. Пусто, если организация к моменту чтения журнала уже удалена.
   */
  organizationName: string | null;
  amountMinorUnits: number | null;
  /**
   * Кто сделал — по имени: сотрудник клуба, сотрудник платформы или служебный
   * исполнитель. Журнал открывают, чтобы ответить «кто трогал подписку», и столбец GUID на этот
   * вопрос не отвечает. Пусто — действие системы без исполнителя.
   */
  actorDisplayName: string | null;
}

/** Контракт: Audit/AuditSearchResultDto.cs */
export interface AuditSearchResultDto {
  records: AuditRecordDto[];
  limit: number;
}

/**
 * Create-seat request for the authenticated (phone sign-in) install path. Org/staff come from the bearer token, so there is no owner code.
 *
 * Контракт: Install/AuthenticatedInstallRequests.cs
 */
export interface AuthenticatedInstallCreateSeatRequest {
  branchId: Guid;
  zoneId: Guid;
  name: string;
}

/**
 * Device-enroll request for the authenticated (phone sign-in) install path. Org/staff come from the bearer token, so there is no owner code.
 *
 * Контракт: Install/AuthenticatedInstallRequests.cs
 */
export interface AuthenticatedInstallEnrollRequest {
  branchId: Guid;
  seatId: Guid | null;
  role: string;
  displayName: string;
  machineName: string;
  devicePublicKey: string;
}

/**
 * Ответ на вопрос «что с оплатой в банке».
 *
 * Контракт: Players/PlayerTopUpIntentDto.cs
 */
export interface BankPaymentStatusDto {
  /** Одно из BankPaymentStatusNames. */
  payment: BankPaymentStatusName;
}

/**
 * Условия оплаты для клубов (спека тарифов клуба, §3–§5): сколько длится пробный период,
 * обещанный платёж и льгота после срока счёта до перехода на бесплатный тариф. Задаёт платформа.
 *
 * Контракт: Platform/Billing/BillingTermsContracts.cs
 */
export interface BillingTermsDto {
  trialDays: number;
  promisedPaymentDays: number;
  fallbackAfterOverdueDays: number;
  /** Пусто — условия ещё не меняли, действуют значения по умолчанию. */
  updatedAtUtc: IsoDateTime | null;
}

/**
 * Подарок на день рождения: сумма на баланс в сам день и кому он положен.
 *
 * Контракт: Loyalty/BirthdayGiftContracts.cs
 */
export interface BirthdayGiftSettingsDto {
  enabled: boolean;
  amountMinorUnits: number;
  /** Только тем, кто был в клубе за столько дней; 0 — всем. */
  recentVisitDays: number;
}

/**
 * Правило закрытия окна: часть заголовка, класс окна или оба сразу.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface BlockedWindowRuleDto {
  titleContains: string | null;
  className: string | null;
}

/**
 * Настройки приёма гостей у филиала — то, что видит и правит клуб.
 * UpdatedAtUtc пуст, пока филиал ничего не настраивал: значения в этом случае
 * не «нулевые», а по умолчанию, и админу полезно отличать одно от другого.
 *
 * Контракт: Branches/BranchBookingSettingsDto.cs
 */
export interface BranchBookingSettingsDto {
  organizationId: Guid;
  branchId: Guid;
  acceptanceMode: string;
  respondWithinMinutes: number;
  requirePrepaymentFromNewGuests: boolean;
  maxActiveReservationsForNewGuests: number;
  regularAfterVisits: number;
  holdSeatAfterStartMinutes: number;
  keepPrepaymentOnNoShow: boolean;
  updatedAtUtc: IsoDateTime | null;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface BranchDiagnosticsDto {
  organizationId: Guid;
  branchId: Guid;
  generatedAtUtc: IsoDateTime;
  deviceSummary: DeviceDiagnosticsSummaryDto;
  commandSummary: CommandDiagnosticsSummaryDto;
  updateSummary: UpdateDiagnosticsSummaryDto;
  staleDevices: StaleDeviceDiagnosticsDto[];
}

/**
 * Одни свёрнутые сутки клуба. `AgentAlive == null` — «неизвестно», не «мёртв».
 *
 * Контракт: Platform/Analytics/BranchDynamicsContracts.cs
 */
export interface BranchDynamicsDayDto {
  date: IsoDate;
  sessionCount: number;
  revenue: MoneyDto;
  shiftOpenedCount: number;
  agentAlive: boolean | null;
}

/** Контракт: Platform/Analytics/BranchDynamicsContracts.cs */
export interface BranchDynamicsDto {
  organizationId: Guid;
  branchId: Guid;
  fromDate: IsoDate;
  toDate: IsoDate;
  totalRevenue: MoneyDto;
  totalSessionCount: number;
  daysWithoutAgent: number;
  daysWithUnknownAgent: number;
  /** Сутки окна, за которые снимка нет вовсе. Нулями они НЕ дорисовываются. */
  missingDayCount: number;
  days: BranchDynamicsDayDto[];
}

/**
 * Кеш игр клуба: качает игру из интернета один раз и раздаёт её остальным ПК по локальной сети. По умолчанию
 * он встроен в агента ПК администратора — клубу ничего не ставить; большой клуб может указать свой сервер
 * LANCache. Агент направляет к кешу ПК через файл hosts — роутер клуба не трогаем
 * (docs/operations/game-cache-lancache.md).
 * <param name="Address">Свой сервер LANCache клуба (IPv4 в сети клуба); null — кеш встроенный, на ПК администратора.</param>
 * <param name="DevicesSeeing">Сколько ПК филиала при последней проверке достучались до кеша.</param>
 * <param name="DevicesReporting">Сколько ПК вообще сообщили о проверке (агенты прежних версий молчат).</param>
 * <param name="Enabled">Кеш включён. По умолчанию — да: клубу ничего настраивать не нужно.</param>
 * <param name="HostName">Имя ПК администратора со встроенным кешем; null — такого ПК на связи нет или задан свой сервер.</param>
 * <param name="EffectiveAddress">Куда сейчас идут игровые ПК; null — некуда, качают напрямую.</param>
 * <param name="StoredBytes">Сколько лежит во встроенном кеше.</param>
 *
 * Контракт: Games/GameCacheContracts.cs
 */
export interface BranchGameCacheDto {
  address: string | null;
  devicesSeeing: number;
  devicesReporting: number;
  enabled?: boolean;
  hostName?: string | null;
  effectiveAddress?: string | null;
  storedBytes?: number;
}

/**
 * Игра в библиотеке филиала — то, что увидит игрок на ПК.
 *
 * Контракт: Games/GameLibraryContracts.cs
 */
export interface BranchGameDto {
  branchGameId: Guid;
  /** Из каталога — тогда обложка и возраст берутся оттуда; null — своя игра клуба. */
  catalogGameId: Guid | null;
  name: string;
  genre: string | null;
  minAge: number | null;
  coverUrl: string | null;
  /** Одно из GameLaunchKindNames. */
  launchKind: GameLaunchKindName;
  launchTarget: string | null;
  /** Свой путь к exe вместо лаунчера — когда игра стоит не там, где её ищет агент. */
  executablePath: string | null;
  arguments: string | null;
  /** Запускается и без сессии: лаунчер для пополнения Steam, например. */
  availableWithoutSession: boolean;
  isEnabled: boolean;
  sortOrder: number;
  /** Запускается сам в начале сессии: Discord, клиент Steam. */
  launchOnSessionStart?: boolean;
  /** У игры из каталога — каталожный признак; у своей игры клуба — свой. */
  hasAntiCheat?: boolean;
  /** Выбор клуба (одно из InGameAccessNames); auto у игры из каталога берёт выбор каталога. */
  inGameAccess?: InGameAccessName;
  /** Что на самом деле будет на ПК — InGameAccess.Resolve, без auto. Панель показывает его рядом с выбором. */
  effectiveInGameAccess?: string;
}

/**
 * Название филиала для шапки Панели: доступно любому сотруднику филиала.
 *
 * Контракт: Branches/BranchNameDto.cs
 */
export interface BranchNameDto {
  branchId: Guid;
  name: string;
}

/** Контракт: Sessions/OfflineLeaseContracts.cs */
export interface BranchOfflineLeaseKeyDto {
  keyId: string;
  registeredByStaffUserId: Guid;
  registeredAtUtc: IsoDateTime;
  revokedAtUtc: IsoDateTime | null;
}

/**
 * Одно фото зала. MediaId нужен, чтобы удалить объект из хранилища вместе со
 * строкой галереи; у фото, добавленного ссылкой, его нет.
 *
 * Контракт: Branches/BranchPhotoDto.cs
 */
export interface BranchPhotoDto {
  url: string;
  mediaId: Guid | null;
}

/** Контракт: Branches/BranchProfileDto.cs */
export interface BranchProfileDto {
  organizationId: Guid;
  branchId: Guid;
  name: string;
  city: string;
  description: string | null;
  address: string | null;
  phone: string | null;
  telegram: string | null;
  website: string | null;
  instagram: string | null;
  logoUrl: string | null;
  logoMediaId: Guid | null;
  coverImageUrl: string | null;
  coverMediaId: Guid | null;
  photos: BranchPhotoDto[];
  latitude: number | null;
  longitude: number | null;
  timeZone: string;
  locale: string;
  workingHours: BranchWorkingHoursDayDto[];
  createdAtUtc: IsoDateTime;
}

/**
 * Профиль защиты филиала для Панели: сам профиль и кто его менял последним.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface BranchProtectionProfileDto {
  organizationId: Guid;
  branchId: Guid;
  profile: ProtectionProfileDto;
  updatedAtUtc: IsoDateTime | null;
}

/**
 * Отзыв для клуба: кто, за каким ПК и когда — чтобы «мышь липкая» можно было найти на ПК 07,
 * а не гадать, о каком из тридцати речь.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface BranchReviewDto {
  reviewId: Guid;
  playerAccountId: Guid;
  authorName: string;
  rating: number;
  comment: string | null;
  createdAtUtc: IsoDateTime;
  sessionId: Guid;
  seatName: string | null;
  reply?: string | null;
  repliedAtUtc?: IsoDateTime | null;
  /** Текст скрыт от игроков; клуб его по-прежнему видит, чтобы вернуть, если ошибся. */
  commentHiddenAtUtc?: IsoDateTime | null;
  /** Одно из ReviewHideReasonNames */
  commentHiddenReason?: ReviewHideReasonName | null;
}

/**
 * Отзывы филиала для Панели: итог по всем оценкам и страница списка.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface BranchReviewsPageDto {
  /** Пусто — оценок пока нет. Это не ноль звёзд. */
  rating: number | null;
  reviewCount: number;
  /** Сколько оценок на каждую звезду: [1★, 2★, 3★, 4★, 5★]. */
  countsByRating: number[];
  items: BranchReviewDto[];
  /** Следующая страница — отзывы раньше этого времени; null — дальше нет. */
  nextBefore: IsoDateTime | null;
}

/**
 * Одна находка палитры: чем это открыть (Kind и Id) и как
 * узнать глазами (остальное).
 * <param name="Subtitle">
 * То, чем различают похожие строки: зал у места, телефон у клиента и у брони. Пусто там, где
 * различать нечем.
 * </param>
 * <param name="OccursAtUtc">
 * К какому моменту относится находка: начало брони, дата чека. Сырое время, а не готовая
 * подпись, — язык и часовой пояс знает клиент, а не сервер.
 * </param>
 * <param name="Status">
 * Где находка сейчас, если у неё есть ход жизни: у заказа — новый, готовится, выдан или отменён.
 * Код, а не подпись: подпись на своём языке ставит клиент.
 * </param>
 * <param name="Number">
 * Номер, по которому её называют, когда он не в заголовке: у заказа — номер его чека. По нему
 * человек и узнаёт, что нашлось именно то, что он набирал.
 * </param>
 *
 * Контракт: Operator/BranchSearchResultDto.cs
 */
export interface BranchSearchResultDto {
  kind: string;
  id: Guid;
  title: string;
  subtitle: string | null;
  occursAtUtc?: IsoDateTime | null;
  amountMinorUnits?: number | null;
  currencyCode?: string | null;
  status?: string | null;
  number?: string | null;
}

/** Контракт: Branches/BranchSettingsDto.cs */
export interface BranchSettingsDto {
  organizationId: Guid;
  branchId: Guid;
  requireManualDeviceApproval: boolean;
  preferredLocale: string;
  /**
   * Допустимое расхождение кассы при закрытии смены, в минорных единицах. Больше него смену
   * закрывают только с причиной, и стойка должна знать порог заранее: спросить её до отправки
   * честнее, чем отказать после.
   * Отдаётся уже разрешённым — с подставленным умолчанием, если у филиала своего нет.
   */
  shiftDiscrepancyToleranceMinorUnits?: number;
}

/**
 * Один день расписания клуба. DayOfWeek по ISO-8601: 1=Пн … 7=Вс.
 * Время — строка "HH:mm" (24ч); при IsClosed времена игнорируются.
 *
 * Контракт: Branches/BranchWorkingHoursDayDto.cs
 */
export interface BranchWorkingHoursDayDto {
  dayOfWeek: number;
  isClosed: boolean;
  openTime: string | null;
  closeTime: string | null;
}

/** Контракт: Tariffs/CalculateTariffRequest.cs */
export interface CalculateTariffRequest {
  organizationId: Guid;
  tariffVersionId: Guid;
  durationMinutes: number;
}

/** Контракт: Reservations/ReservationRequests.cs */
export interface CancelReservationRequest {
  organizationId: Guid;
  reason: string;
  expectedVersion: number;
}

/** Контракт: Tournaments/TournamentDtos.cs */
export interface CancelTournamentRequest {
  reason: string;
}

/**
 * Агент снял входы после сессии. Принимается только от ПК этой сессии, у владельца-игрока, в первые
 * LauncherSignInLimits.CaptureWindowMinutes минут после её конца.
 *
 * Контракт: Players/LauncherSignInContracts.cs
 */
export interface CaptureDeviceLauncherSignInsRequest {
  organizationId: Guid;
  branchId: Guid;
  sessionId: Guid;
  items: DeviceLauncherSignInUploadDto[];
}

/**
 * Начисление кешбэка: сколько, когда и за что.
 *
 * Контракт: Loyalty/CashbackEntryDto.cs
 */
export interface CashbackEntryDto {
  amountMinorUnits: number;
  currencyCode: string;
  /**
   * Служебная причина вида `cashback:topup` или `cashback:shop:{id}`; вторая часть — источник
   * начисления, словарь источников лежит рядом. Разбирается на экране в
   * человеческую подпись: показывать игроку внутреннее имя события незачем.
   */
  reason: string;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Shifts/CashMovementDto.cs */
export interface CashMovementDto {
  cashMovementId: Guid;
  organizationId: Guid;
  branchId: Guid;
  shiftId: Guid;
  createdByStaffUserId: Guid;
  movementType: string;
  amount: MoneyDto;
  reason: string;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Reports/CashOperationReportResultDto.cs */
export interface CashOperationReportResultDto {
  rows: CashOperationReportRowDto[];
  limit: number;
  cashInTotal: MoneyDto;
  cashOutTotal: MoneyDto;
  netCashTotal: MoneyDto;
  totalRows?: number;
}

/** Контракт: Reports/CashOperationReportRowDto.cs */
export interface CashOperationReportRowDto {
  operationId: Guid;
  organizationId: Guid;
  branchId: Guid;
  shiftId: Guid | null;
  createdByStaffUserId: Guid;
  sourceType: string;
  operationType: string;
  cashImpact: MoneyDto;
  reason: string;
  createdAtUtc: IsoDateTime;
  /**
   * Кто провёл операцию. Журнал кассы отвечает на вопрос «кто взял деньги», а идентификатор
   * сотрудника на этот вопрос не отвечает: показывать кассиру GUID — то же, что не показывать.
   */
  createdByDisplayName?: string;
}

/**
 * Сверка ящика. Ожидаемое складывается из старта, наличных за бар (за вычетом возвратов), пополнений,
 * погашенных долгов и внесений минус изъятия: по этим строкам его и проверяют по отчёту.
 *
 * Контракт: Shifts/ShiftRevenueDto.cs
 */
export interface CashReconciliationDto {
  starting: MoneyDto;
  expected: MoneyDto;
  counted: MoneyDto | null;
  difference: MoneyDto | null;
  cashSales: MoneyDto;
  topUps: MoneyDto;
  debtPayments: MoneyDto;
  cashIn: MoneyDto;
  cashOut: MoneyDto;
  /** Часть CashSales, взятая за игру; остаток — бар. Ожидаемое от разбивки не зависит. */
  gameSales?: MoneyDto | null;
}

/**
 * Игра в каталоге платформы — из него клубы добавляют игры себе.
 *
 * Контракт: Games/GameLibraryContracts.cs
 */
export interface CatalogGameDto {
  catalogGameId: Guid;
  name: string;
  description: string | null;
  genre: string | null;
  /** Возрастная отметка: 0, 12, 16, 18. Даты рождения у игрока нет — отметка только видна. */
  minAge: number | null;
  /** Одно из GameLaunchKindNames. */
  launchKind: GameLaunchKindName;
  /** AppID Steam, имя приложения Epic, продукт Riot, код Battle.net; для exe — путь по умолчанию. */
  launchTarget: string | null;
  coverUrl: string | null;
  isPublished: boolean;
  updatedAtUtc: IsoDateTime;
  /** В игре античит (VAC, Easy Anti-Cheat, BattlEye, Vanguard, FACEIT): поверх неё не рисуем своё окно. */
  hasAntiCheat?: boolean;
  /** Одно из InGameAccessNames: как игрок попадает в оболочку из игры. */
  inGameAccess?: InGameAccessName;
}

/**
 * Смена номера поддержкой, когда SIM потеряна и подтвердить смену самому нечем. Причина
 * обязательна, а IdentityConfirmed — явная отметка сотрудника, что личность
 * он проверил: без неё сервер смену не делает.
 *
 * Контракт: Platform/People/NetworkPeopleContracts.cs
 */
export interface ChangeNetworkPersonPhoneRequest {
  phoneNumber: string;
  reason: string;
  identityConfirmed: boolean;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface ChangePlatformUpdatePackageStateRequest {
  state: string;
  reason: string;
}

/**
 * Расширение волны: доля устройств только растёт, сузить можно паузой.
 *
 * Контракт: Platform/Updates/PlatformUpdateContracts.cs
 */
export interface ChangePlatformUpdateRolloutBatchRequest {
  batchPercent: number;
  reason: string;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface ChangePlatformUpdateRolloutStateRequest {
  state: string;
  reason: string;
}

/**
 * Проверка кода первого входа до того, как человек придумывает ПИН.
 *
 * Контракт: Identity/StaffSignInNextStepContracts.cs
 */
export interface CheckStaffInviteRequest {
  phoneNumber: string;
  code: string;
}

/** Контракт: Loyalty/ReferralContracts.cs */
export interface ClaimReferralCodeRequest {
  code: string;
}

/** Контракт: Shifts/CloseShiftRequest.cs */
export interface CloseShiftRequest {
  organizationId: Guid;
  countedCash: MoneyDto;
  closingNote: string;
  idempotencyKey: string;
  /**
   * Нужна, только когда расхождение больше допуска филиала: сам закрывающий с причиной (решение владельца
   * 2026-12-29) или другой сотрудник со своим ПИН.
   */
  managerSignOffStaffUserId?: Guid | null;
  signOffReason?: string | null;
  /** ПИН другого подписанта: имени из списка мало. Проверяется тем же путём и с тем же пределом попыток, что вход. */
  signOffPin?: string | null;
}

/** Контракт: Ads/ClubAdsContracts.cs */
export interface ClubAdDto {
  creativeId: Guid;
  advertiser: string;
  /** Одно из AdCategoryNames */
  category: AdCategoryName;
  /** Таджикский текст — первым; русский — по желанию рекламодателя. */
  title: string;
  body: string | null;
  titleRu: string | null;
  bodyRu: string | null;
  imageUrl: string | null;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  /** Идёт на ПК клуба сейчас. */
  running: boolean;
  /** Показы и секунды на экране на ПК клуба за окно From–To. */
  impressions: number;
  shownSeconds: number;
  lastShownDay: string | null;
  seller?: ShowcaseSellerDto | null;
  requiresCertification?: boolean;
  offerUntilUtc?: IsoDateTime | null;
  /** Клуб уже пожаловался, и платформа ещё не ответила. */
  complaintOpen?: boolean;
  /** Ответ платформы на последнюю закрытую жалобу клуба на эту рекламу. */
  complaintAnswer?: string | null;
}

/**
 * Реклама платформы на ПК клуба — глазами клуба (спека рекламы, §8.4): клуб по закону тоже
 * распространитель рекламы и должен видеть, что идёт на его ПК, и уметь ответить проверяющему.
 *
 * Контракт: Ads/ClubAdsContracts.cs
 */
export interface ClubAdsDto {
  /** Реклама платформы включена клубу — это бесплатный тариф. */
  adsEnabled: boolean;
  /** Показы считаются за эти дни по UTC, «2026-09-01». */
  from: string;
  to: string;
  ads: ClubAdDto[];
}

/**
 * Пакет часов в витрине: название, цена и сколько времени в нём, бонус отдельно.
 *
 * Контракт: Branding/OrganizationDirectoryEntryDto.cs
 */
export interface ClubPackageDto {
  name: string;
  currencyCode: string;
  priceMinorUnits: number;
  includedSeconds: number;
  bonusSeconds?: number;
  expiresAfterDays?: number;
  /**
   * Часы действия по времени клуба, минуты от полуночи. Оба пусты — круглые сутки, начало
   * больше конца — переход через полночь.
   */
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/**
 * A physical club of the network: what the card shows and where the map puts its pin.
 *
 * Контракт: Branding/OrganizationDirectoryEntryDto.cs
 */
export interface ClubPlaceDto {
  branchId: Guid;
  name: string;
  city: string;
  address: string | null;
  description: string | null;
  coverImageUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  /**
   * Расписание клуба: игрок хочет знать не только где клуб, но и открыт ли он сейчас.
   * Пустой список — расписание не задано.
   */
  workingHours?: BranchWorkingHoursDayDto[] | null;
  /** Залы этого клуба: сколько мест и на чём играют. По железу клубы и сравнивают. */
  zones?: ClubZoneDto[] | null;
  /** Фото зала по порядку: обложка первой, дальше галерея. Пусто — клуб фото не прислал. */
  photoUrls?: string[] | null;
  /** Всего мест в зале — сумма по его зонам. */
  seatCount?: number;
  /**
   * Сколько из них не занято прямо сейчас: ни сессии, ни чужой брони на ближайший час.
   * Считается независимо от расписания — «открыт ли зал» решает тот, кто показывает число.
   */
  freeSeatCount?: number;
  /**
   * Действующие тарифы филиала, дешёвые первыми. Гость видит цены до входа (решение
   * владельца 20.12): «от 6 сомони» не отвечает, сколько стоит ночь. Пусто — тарифов нет.
   */
  tariffs?: ClubTariffDto[] | null;
  /** Пакеты часов, которые филиал продаёт сейчас, дешёвые первыми. Пусто — пакетов нет. */
  packages?: ClubPackageDto[] | null;
}

/** Контракт: Platform/Billing/ClubPlanContracts.cs */
export interface ClubPlanDeviceDto {
  deviceId: Guid;
  name: string;
  branchName: string;
  /** Новые сессии на нём запускаются. */
  works: boolean;
  /** Владелец отметил его работающим на бесплатном тарифе. */
  kept: boolean;
}

/**
 * Игровые ПК клуба глазами тарифа: какие работают на бесплатном и какие отметил владелец.
 *
 * Контракт: Platform/Billing/ClubPlanContracts.cs
 */
export interface ClubPlanDevicesDto {
  /** Предел ПК на клуб; пусто — у тарифа предела нет, работают все. */
  limit: number | null;
  devices: ClubPlanDeviceDto[];
}

/**
 * Тариф клуба словами (спека `2026-09-25-club-plans-per-pc-design.md`): сколько ПК, сколько из них
 * платных, во что выйдет месяц и что клуб может сделать сам. Цену прежней сетки клуб не видит.
 *
 * Контракт: Platform/Billing/ClubPlanContracts.cs
 */
export interface ClubPlanDto {
  planCode: string;
  /** Одно из ClubPlanKindNames */
  kind: ClubPlanKindName;
  devices: number;
  includedDevices: number;
  billableDevices: number;
  pricePerDevice: MoneyDto;
  /** Счёт за месяц при сегодняшнем числе ПК. У бесплатного и пробного — ноль. */
  estimatedMonthly: MoneyDto;
  trialEndsAtUtc: IsoDateTime | null;
  trialAvailable: boolean;
  canSwitchToPerPc: boolean;
  promisedPaymentAvailable: boolean;
  promisedPaymentUntilUtc: IsoDateTime | null;
  /** Просроченное; пусто — долга нет. */
  overdue: MoneyDto | null;
  /** «Приведи клуб»: код клуба и сколько бесплатных месяцев накоплено за приведённых. */
  referralCode?: string | null;
  freeMonths?: number;
  referredClubs?: number;
  /** ПК, на которых новые сессии не запускаются: сверх предела бесплатного тарифа (§5a). */
  devicesOutsidePlan?: number;
  /** Когда клуб перейдёт на бесплатный тариф, если не оплатит просроченное. Пусто — не грозит. */
  fallbackAtUtc?: IsoDateTime | null;
  /** Условия, которые задала платформа: экран не должен обещать свои числа. */
  trialDays?: number;
  promisedPaymentDays?: number;
  /**
   * Предел ПК бесплатного тарифа, как его задала платформа: на него клуб уходит без оплаты, и
   * условия называют его числом, а не зашитой «десяткой».
   */
  freeDeviceLimit?: number;
}

/**
 * A review as the club's shop window shows it: who, how many stars, and what they wrote.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface ClubReviewDto {
  reviewId: Guid;
  authorName: string;
  rating: number;
  /** Пусто и при скрытом клубом тексте — тогда CommentHidden. */
  comment: string | null;
  createdAtUtc: IsoDateTime;
  /** Ответ клуба — виден всем, как и сам отзыв. */
  clubReply?: string | null;
  clubRepliedAtUtc?: IsoDateTime | null;
  /** Клуб скрыл текст (оскорбления, чужие данные, реклама). Звёзды остаются в оценке. */
  commentHidden?: boolean;
}

/**
 * The reviews page of a club: the average is what a player reads first, the reviews are why.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface ClubReviewsPageDto {
  /** Пусто — оценок пока нет. Это не ноль звёзд. */
  rating: number | null;
  reviewCount: number;
  items: ClubReviewDto[];
}

/**
 * Тариф филиала в витрине: название, цена часа и когда действует. Только то, что видно у кассы:
 * минимальное время и шаг округления считает биллинг при оплате.
 * Расписание как у тарифа в Панели: `AppliesOnDaysMask` — биты с понедельника (1) по
 * воскресенье (64), `0` — каждый день; часы — минуты от полуночи по времени филиала, оба
 * `null` — круглые сутки, начало больше конца — окно через полночь.
 *
 * Контракт: Branding/OrganizationDirectoryEntryDto.cs
 */
export interface ClubTariffDto {
  name: string;
  currencyCode: string;
  pricePerHourMinorUnits: number;
  appliesOnDaysMask?: number;
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/**
 * Зал клуба в витрине: название, сколько в нём мест, чем оснащён и сколько мест свободно.
 *
 * Контракт: Branding/OrganizationDirectoryEntryDto.cs
 */
export interface ClubZoneDto {
  name: string;
  seatCount: number;
  hardwareSummary: string | null;
  freeSeatCount?: number;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface CommandDiagnosticsSummaryDto {
  pendingCommands: number;
  failedCommands: number;
  recentFailures: FailedCommandDiagnosticsDto[];
}

/** Контракт: Updates/ComponentUpdateInstructionDto.cs */
export interface ComponentUpdateInstructionDto {
  updateRolloutId: Guid;
  updatePackageId: Guid;
  component: string;
  version: string;
  channel: string;
  artifactUri: string;
  sha256: string;
  signature: string;
  signatureAlgorithm: string;
  sizeBytes: number;
  releaseNotes: string;
  manifest?: UpdateManifestDto | null;
}

/**
 * Шаг второй: код с нового номера и сетевой PIN. Код доказывает, что новый номер в руках, PIN, что
 * это владелец аккаунта, а не тот, кто подобрал открытое приложение.
 *
 * Контракт: Identity/PhoneChangeContracts.cs
 */
export interface ConfirmPhoneChangeRequest {
  phone: string;
  code: string;
  pin: string;
}

/** Контракт: Reservations/ReservationRequests.cs */
export interface ConfirmReservationRequest {
  organizationId: Guid;
  expectedVersion: number;
}

/**
 * Заявка на добавление филиала существующему клубу.
 *
 * Контракт: Platform/Organizations/CreateBranchRequest.cs
 */
export interface CreateBranchRequest {
  slug: string;
  name: string;
  city: string;
  preferredTimeZone: string | null;
}

/** Контракт: Reviews/ClubReviewDtos.cs */
export interface CreateClubReviewRequest {
  sessionId: Guid;
  rating: number;
  comment: string | null;
}

/**
 * Консоль на месте — без агента (план `2026-09-25-console-seats.md`): администратор сам начинает и
 * заканчивает сессию, тарифы, касса и отчёты — как у ПК. Снимается консоль тем же «Снять
 * устройство», что и ПК.
 *
 * Контракт: Consoles/ConsoleSeatContracts.cs
 */
export interface CreateConsoleSeatRequest {
  organizationId: Guid;
  seatId: Guid;
  displayName: string;
}

/**
 * <param name="IdempotencyKey">
 * Ключ попытки. Повтор после оборванного ответа с тем же ключом отдаёт уже созданную заявку, а не
 * заводит вторую. Пусто — старый клиент: защиты от повтора нет, но и отказа тоже.
 * </param>
 *
 * Контракт: Payments/DcTopUpDtos.cs
 */
export interface CreateDcTopUpRequest {
  playerAccountId: Guid;
  amountMinorUnits: number;
  currencyCode: string | null;
  idempotencyKey?: string | null;
}

/**
 * Команда ПК из Панели и между службами платформы. IdempotencyKey — ключ одного нажатия: связь
 * оборвалась до ответа, и Панель шлёт команду снова с тем же ключом — сервер вернёт уже записанную
 * команду, а не пошлёт на ПК вторую перезагрузку. Null — повтор не распознаётся.
 *
 * Контракт: Devices/CreateDeviceCommandRequest.cs
 */
export interface CreateDeviceCommandRequest {
  type: string;
  payload: Record<string, string>;
  idempotencyKey?: string | null;
}

/**
 * Код установки: техник ставит AFK4 на ПК зала без мастера —
 * `afk4-client.exe /quiet AFK4_INSTALL_CODE=…`. Код многоразовый, но ограничен сроком и
 * числом новых ПК; сервер хранит его хешем, открытым он виден один раз — при выдаче.
 *
 * Контракт: Install/InstallCodeContracts.cs
 */
export interface CreateInstallCodeRequest {
  lifetimeHours: number;
  maxDevices: number;
}

/** Контракт: Platform/Billing/CreateInvoiceRequest.cs */
export interface CreateInvoiceRequest {
  kind: string;
  amountMinorUnits: number;
  description: string;
  dueAtUtc: IsoDateTime | null;
}

/** Контракт: News/CreateNewsItemRequest.cs */
export interface CreateNewsItemRequest {
  branchId: Guid | null;
  title: string;
  body: string;
  imageUrl: string | null;
  isPublished: boolean;
  publishAtUtc: IsoDateTime | null;
  expiresAtUtc: IsoDateTime | null;
  showOnPcs?: boolean;
}

/** Контракт: Identity/AccountActivation/CreateOrganizationOwnerInviteRequest.cs */
export interface CreateOrganizationOwnerInviteRequest {
  branchId: Guid;
  ownerUserName: string | null;
  ownerDisplayName: string | null;
  lifetime: IsoDuration | null;
  ownerEmail?: string | null;
}

/** Контракт: Platform/Organizations/CreateOrganizationRequest.cs */
export interface CreateOrganizationRequest {
  organizationSlug: string;
  organizationName: string;
  branchSlug: string;
  branchName: string;
  branchCity: string;
  planCode: string;
  subscriptionStatus: string;
  limits: OrganizationLimitsDto | null;
  ownerUserName: string | null;
  ownerDisplayName: string | null;
  organizationOwnerInviteLifetime: IsoDuration | null;
  /** Код «Приведи клуб» того, кто привёл этот клуб. Пусто — клуб пришёл сам. */
  referralCode?: string | null;
}

/** Контракт: Platform/Organizations/CreateOrganizationResponse.cs */
export interface CreateOrganizationResponse {
  organization: OrganizationDetailDto;
  organizationOwnerInvite: OrganizationOwnerInviteDto;
}

/** Контракт: Platform/SupportNotes/CreateOrganizationSupportNoteRequest.cs */
export interface CreateOrganizationSupportNoteRequest {
  body: string;
}

/**
 * `Hours` не передан — новый пакет действует круглые сутки.
 *
 * Контракт: Packages/CreatePackageDefinitionRequest.cs
 */
export interface CreatePackageDefinitionRequest {
  organizationId: Guid;
  name: string;
  price: MoneyDto;
  includedSeconds: number;
  bonusSeconds: number;
  expiresAfterDays: number;
  idempotencyKey: string;
  hours?: PackageHoursDto | null;
}

/** Контракт: Platform/Billing/CreatePlanRequest.cs */
export interface CreatePlanRequest {
  planCode: string;
  name: string;
  priceMinorUnits: number;
  currencyCode: string;
  billingInterval: string;
  maxBranches: number | null;
  maxDevicesPerBranch: number | null;
  maxConcurrentSessions: number | null;
  maxStaffUsersPerBranch: number | null;
  sortOrder: number;
  pricePerDeviceMinorUnits?: number;
  includedDevices?: number;
  maxDevices?: number | null;
  /** Ключи функций, которые тариф включает; пусто — решают значения функций по умолчанию. */
  includedFeatures?: string[] | null;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface CreatePlatformAdminInvitationRequest {
  role: string;
  lifetimeHours: number;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface CreatePlatformAdminInvitationResponse {
  invitation: PlatformAdminInvitationDto;
  code: string;
}

/** Контракт: Platform/Auth/PlatformRoleContracts.cs */
export interface CreatePlatformRoleRequest {
  roleName: string;
  displayName: string;
  description: string;
  permissions: string[];
}

/** Контракт: Platform/Support/PlatformSupportAccessContracts.cs */
export interface CreatePlatformSupportAccessGrantRequest {
  organizationId: Guid;
  reason: string;
  lifetimeMinutes: number;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface CreatePlatformUpdatePackageRequest {
  component: string;
  version: string;
  channel: string;
  artifactUri: string;
  sha256: string;
  signature: string;
  signatureAlgorithm: string;
  sizeBytes: number;
  releaseNotes: string;
  manifest?: UpdateManifestDto | null;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface CreatePlatformUpdateRolloutRequest {
  updatePackageId: Guid;
  channel: string;
  targetKind: string;
  organizationIds: Guid[];
  branchIds: Guid[];
  deviceIds: Guid[];
  batchPercent: number;
  startsAtUtc: IsoDateTime;
  reason: string;
}

/** Контракт: Billing/CreatePlayerAccountRequest.cs */
export interface CreatePlayerAccountRequest {
  organizationId: Guid;
  displayName: string;
  phoneNumber: string | null;
  idempotencyKey: string;
}

/**
 * Бронь на компанию: несколько мест на одно время одним действием.
 * Мест здесь КОЛИЧЕСТВО, а не список. Игрок в приложении конкретную машину не выбирает — её
 * назначает клуб, — поэтому просить его выбрать пять машин было бы просьбой о том, чего он не
 * решает. Операторская групповая бронь наоборот берёт список: там человек тянет мышью по строкам
 * таймлайна и точно знает, какие места отдаёт.
 * Тариф один на всю компанию: сидят вместе, платят по одной цене, и разные тарифы внутри одной
 * брони — это уже не «бронь на компанию», а несколько разных броней.
 * <param name="BranchId">
 * Филиал, в который компания придёт. Нужен только в первом действии в клубе, где счёта ещё нет:
 * у сети с несколькими филиалами сервер не гадает, куда записать счёт.
 * </param>
 * <param name="IdempotencyKey">
 * Ключ одной попытки. Необязателен: установленные приложения его не шлют, и без него всё
 * работает как раньше. С ним повтор после обрыва возвращает уже созданную компанию, а не
 * бронирует вторую и не замораживает деньги второй раз.
 * </param>
 *
 * Контракт: Reservations/CreatePlayerReservationGroupRequest.cs
 */
export interface CreatePlayerReservationGroupRequest {
  seatCount: number;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  note: string | null;
  tariffVersionId?: Guid | null;
  branchId?: Guid | null;
  idempotencyKey?: string | null;
}

/**
 * Player-initiated reservation request.
 * SeatId is optional (unassigned reservation). StartsAtUtc and EndsAtUtc are
 * absolute — the service derives DurationMinutes internally.
 * TariffVersionId carries the player's billing choice made in the app. It is optional so older
 * clients keep working, but a booking without it cannot be priced: the hold slice needs the exact
 * amount the player agreed to, not a branch-default guess. The package path (booking covered by
 * already-purchased time) belongs to that same slice — reserving package minutes is a write on the
 * package, not a field on the request.
 * BranchId — филиал, в который игрок придёт. Нужен только в первом действии в клубе, где счёта
 * ещё нет: у сети с несколькими филиалами сервер не гадает, куда записать счёт. У игрока со
 * счётом филиал уже известен, и присланный его не переписывает.
 * IdempotencyKey — ключ одной попытки. Необязателен: установленные приложения его не шлют, и
 * без него всё работает как раньше. С ним повтор после обрыва находит уже созданное, а не
 * создаёт второе.
 *
 * Контракт: Reservations/CreatePlayerReservationRequest.cs
 */
export interface CreatePlayerReservationRequest {
  seatId: Guid | null;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  note: string | null;
  tariffVersionId?: Guid | null;
  branchId?: Guid | null;
  idempotencyKey?: string | null;
}

/**
 * Войти на ПК с телефона (спека оболочки, §5.4): приложение сканирует QR с монитора — в нём код
 * посадки — и просит сервер впустить своего человека на эту машину. Номер и ПИН-код у ПК при
 * этом не набираются вовсе.
 *
 * Контракт: Players/PlayerSignInClaimContracts.cs
 */
export interface CreatePlayerSignInClaimRequest {
  seatingCode: string;
  idempotencyKey: string;
}

/**
 * Строка чека в запросе на его создание: товар и сколько штук.
 * Это НЕ PosSaleLineDto. Имя товара, цену за штуку и сумму строки сервер берёт из
 * каталога и присланному не верит (см. EfPosService.CreateSaleAsync) — а раз так, требовать их в
 * запросе значит предлагать клиенту назначить цену и делать вид, что она чего-то стоит. Стойка
 * шлёт ровно то, что знает сама.
 *
 * Контракт: Pos/CreatePosSaleRequest.cs
 */
export interface CreatePosSaleLineDto {
  productId: Guid;
  quantity: number;
}

/** Контракт: Pos/CreatePosSaleRequest.cs */
export interface CreatePosSaleRequest {
  organizationId: Guid;
  shiftId: Guid;
  lines: CreatePosSaleLineDto[];
  idempotencyKey: string;
  playerAccountId?: Guid | null;
  /** When set, attaches this sale to an open session tab (settled at checkout). */
  sessionId?: Guid | null;
}

/** Контракт: Pos/CreateProductCategoryRequest.cs */
export interface CreateProductCategoryRequest {
  organizationId: Guid;
  name: string;
  idempotencyKey: string;
}

/** Контракт: Pos/CreateProductRequest.cs */
export interface CreateProductRequest {
  organizationId: Guid;
  categoryId: Guid;
  name: string;
  sku: string;
  price: MoneyDto;
  trackStock: boolean;
  allowNegativeStock: boolean;
  idempotencyKey: string;
  reorderThreshold: number;
  availableInShell: boolean;
  featuredOnPcs: boolean;
  imageUrl: string | null;
}

/**
 * Creates a recurring report delivery for a branch. ReportType is one of
 * ScheduledReportTypeNames; Frequency one of
 * ReportScheduleFrequencyNames.
 *
 * Контракт: Reports/ReportScheduleContracts.cs
 */
export interface CreateReportScheduleRequest {
  organizationId: Guid;
  reportType: string;
  frequency: string;
}

/**
 * Books several seats as one logical reservation (drag across timeline rows). All-or-nothing:
 * if any seat conflicts with an existing reservation or session, the whole group is rejected and
 * the conflicting seats are reported back so the operator can adjust the selection.
 *
 * Контракт: Reservations/ReservationGroup.cs
 */
export interface CreateReservationGroupRequest {
  organizationId: Guid;
  playerAccountId: Guid | null;
  seatIds: Guid[];
  customerName: string;
  phoneNumber: string | null;
  startsAtUtc: IsoDateTime;
  durationMinutes: number;
  source: string;
  note: string | null;
}

/** Контракт: Reservations/ReservationRequests.cs */
export interface CreateReservationRequest {
  organizationId: Guid;
  playerAccountId: Guid | null;
  seatId: Guid | null;
  customerName: string;
  phoneNumber: string | null;
  startsAtUtc: IsoDateTime;
  durationMinutes: number;
  source: string;
  note: string | null;
}

/** Контракт: Layout/CreateSeatRequest.cs */
export interface CreateSeatRequest {
  organizationId: Guid;
  zoneId: Guid;
  name: string;
  sortOrder: number;
}

/**
 * Приглашение сотрудника по номеру телефона: человек принимает его коротким кодом из SMS и сам
 * задаёт себе пароль. Единственный путь завести сотрудника — заведение с готовым паролем убрано
 * намеренно, чтобы пароль знал только его владелец.
 * <param name="Email">Необязательна: назвали — уйдёт и письмо, не назвали — хватит SMS.</param>
 *
 * Контракт: Identity/CreateStaffInviteRequest.cs
 */
export interface CreateStaffInviteRequest {
  organizationId: Guid;
  userName: string;
  displayName: string;
  phoneNumber: string;
  email: string | null;
  roleNames: string[];
}

/** Контракт: Inventory/CreateStockMovementRequest.cs */
export interface CreateStockMovementRequest {
  organizationId: Guid;
  productId: Guid;
  movementType: string;
  quantityDelta: number;
  unitCost: MoneyDto;
  reason: string;
  idempotencyKey: string;
  /** Инвентаризация: учётный остаток, от которого посчитано расхождение. Не совпал с текущим — отказ. */
  expectedStockOnHand?: number | null;
}

/**
 * `Schedule` не передан — новый тариф действует круглосуточно и каждый день.
 *
 * Контракт: Tariffs/CreateTariffRequest.cs
 */
export interface CreateTariffRequest {
  organizationId: Guid;
  name: string;
  idempotencyKey: string;
  schedule?: TariffScheduleDto | null;
}

/** Контракт: Tariffs/CreateTariffVersionRequest.cs */
export interface CreateTariffVersionRequest {
  organizationId: Guid;
  tariffId: Guid;
  currencyCode: string;
  pricePerHourMinorUnits: number;
  minimumBillableMinutes: number;
  roundingIncrementMinutes: number;
  effectiveFromUtc: IsoDateTime;
  idempotencyKey: string;
}

/** Контракт: Tournaments/TournamentDtos.cs */
export interface CreateTournamentRequest {
  branchId: Guid;
  title: string;
  description: string;
  discipline: string;
  startsAtUtc: IsoDateTime;
  entryFeeMinorUnits: number;
  capacity: number;
}

/** Контракт: Updates/CreateUpdatePackageRequest.cs */
export interface CreateUpdatePackageRequest {
  organizationId: Guid;
  component: string;
  version: string;
  channel: string;
  artifactUri: string;
  sha256: string;
  signature: string;
  signatureAlgorithm: string;
  sizeBytes: number;
  releaseNotes: string;
  manifest?: UpdateManifestDto | null;
}

/** Контракт: Updates/CreateUpdateRolloutRequest.cs */
export interface CreateUpdateRolloutRequest {
  organizationId: Guid;
  updatePackageId: Guid;
  channel: string;
  targetKind: string;
  targetDeviceIds: Guid[];
  batchPercent: number;
  startsAtUtc: IsoDateTime;
  reason: string;
}

/** Контракт: Layout/CreateZoneRequest.cs */
export interface CreateZoneRequest {
  organizationId: Guid;
  name: string;
  sortOrder: number;
  hardwareSummary?: string | null;
}

/**
 * A page of results plus the cursor to fetch the next page (null when exhausted).
 * Курсор — это «продолжить отсюда», а не номер страницы: список растёт с одного конца, и смещение
 * съезжало бы на каждой новой записи.
 *
 * Контракт: Common/CursorPage.cs
 */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * GET-ответ: PAN не возвращаем — только факт наличия и last4.
 *
 * Контракт: Payments/DcPayLinkConfigDtos.cs
 */
export interface DcPayLinkConfigDto {
  cardSet: boolean;
  cardLast4: string;
  commentTemplate: string;
  isActive: boolean;
}

/** Контракт: Payments/DcTopUpDtos.cs */
export interface DcTopUpDto {
  intentId: Guid;
  payUrl: string;
  comment: string;
  amountMinorUnits: number;
  currencyCode: string;
  cardLast4: string;
}

/**
 * One club that needs a money decision: either it owes money, or it is still suspended
 * after settling. Days overdue and the dunning stage answer "how long has this been ignored".
 *
 * Контракт: Platform/Billing/DebtRowDto.cs
 */
export interface DebtRowDto {
  organizationId: Guid;
  organizationName: string;
  organizationSlug: string;
  organizationStatus: string;
  subscriptionStatus: string;
  outstandingMinorUnits: number;
  currencyCode: string;
  oldestOverdueInvoiceNumber: number | null;
  oldestOverdueInvoiceId: Guid | null;
  daysOverdue: number;
  dunningStage: number;
  graceUntilUtc: IsoDateTime | null;
  settledButSuspended: boolean;
}

/**
 * Игрок позвал оператора со своей машины. Приходит от агента: устройство известно всегда, а
 * сессии может не быть вовсе — кнопка есть и на запертом экране.
 *
 * Контракт: Devices/AssistanceRequestContracts.cs
 */
export interface DeviceAssistanceRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  requestedAtUtc: IsoDateTime;
}

/**
 * Состояние вызова после обращения: когда позвали. Null — вызова нет.
 *
 * Контракт: Devices/AssistanceRequestContracts.cs
 */
export interface DeviceAssistanceStateDto {
  deviceId: Guid;
  assistanceRequestedAtUtc: IsoDateTime | null;
}

/** Контракт: Devices/DeviceCommandDto.cs */
export interface DeviceCommandDto {
  commandId: Guid;
  type: string;
  createdAtUtc: IsoDateTime;
  payload: Record<string, string>;
}

/** Контракт: Devices/DeviceCommandResultDto.cs */
export interface DeviceCommandResultDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  commandId: Guid;
  status: string;
  message: string;
  observedAtUtc: IsoDateTime;
  outcome?: string;
}

/** Контракт: Devices/DeviceCommandStatusDto.cs */
export interface DeviceCommandStatusDto {
  deviceId: Guid;
  commandId: Guid;
  type: string;
  status: string;
  message: string | null;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  outcome?: string | null;
}

/** Контракт: Updates/DeviceComponentVersionDto.cs */
export interface DeviceComponentVersionDto {
  component: string;
  version: string;
}

/** Контракт: Devices/DeviceConnectionRequest.cs */
export interface DeviceConnectionRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  machineName: string;
  agentVersion: string;
  shellVersion: string;
  credentialSecret: string;
  connectedAtUtc: IsoDateTime;
  activeSessionId: Guid | null;
  activeSessionLeaseExpiresAtUtc: IsoDateTime | null;
  activeSessionLeaseSequence: number | null;
}

/** Контракт: Devices/DeviceDetailDto.cs */
export interface DeviceDetailDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  machineName: string;
  agentVersion: string;
  shellVersion: string;
  enrolledAtUtc: IsoDateTime;
  lastHeartbeatAtUtc: IsoDateTime | null;
  isOnline: boolean;
  isLocked: boolean;
  seatId: Guid | null;
  seatName: string | null;
  zoneId: Guid | null;
  zoneName: string | null;
  activeCredentialCount: number;
  installedAppCount: number;
  recentCommands: DeviceCommandStatusDto[];
  displayName?: string;
  role?: string;
  enrollmentState?: string;
  /** Последний отчёт ПК о защите; null — ПК ещё не докладывал. */
  protectionReport?: DeviceProtectionReportDto | null;
  /** Текущая версия профиля филиала: отчёт со старой версией значит «ПК ещё не применил». */
  branchProtectionVersion?: number;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface DeviceDiagnosticsSummaryDto {
  totalDevices: number;
  onlineDevices: number;
  lockedDevices: number;
  staleDevices: number;
  staleThresholdSeconds: number;
  newestHeartbeatAtUtc: IsoDateTime | null;
}

/**
 * Игра для агента: всё, чтобы найти лаунчер на этом ПК и показать плитку.
 *
 * Контракт: Games/GameLibraryContracts.cs
 */
export interface DeviceGameDto {
  appId: string;
  displayName: string;
  genre: string | null;
  minAge: number | null;
  coverUrl: string | null;
  /** Одно из GameLaunchKindNames. */
  launchKind: GameLaunchKindName;
  launchTarget: string | null;
  executablePath: string | null;
  arguments: string | null;
  availableWithoutSession: boolean;
  launchOnSessionStart?: boolean;
  hasAntiCheat?: boolean;
  /** Уже решённый режим (InGameAccess.Resolve): auto сюда не приходит. */
  inGameAccess?: string;
  /** Игра из каталога платформы: по нему «Избранное» игрока узнаёт игру в любом клубе. */
  catalogGameId?: Guid | null;
}

/**
 * Библиотека филиала для агента. Версия едет в сердцебиении.
 *
 * Контракт: Games/GameLibraryContracts.cs
 */
export interface DeviceGameLibraryDto {
  version: number;
  games: DeviceGameDto[];
}

/**
 * Железо ПК для карточки в Панели: сейчас, принятое и чем они отличаются.
 *
 * Контракт: Devices/DeviceHardwareContracts.cs
 */
export interface DeviceHardwareDto {
  current: HardwareSnapshotDto | null;
  reportedAtUtc: IsoDateTime | null;
  accepted: HardwareSnapshotDto | null;
  acceptedAtUtc: IsoDateTime | null;
  /** Кто принял; null — первый снимок, принятый сам. */
  acceptedByName: string | null;
  changes: HardwareChangeDto[];
  /**
   * Здоровье ПК: последние показатели (раз в пять минут), когда пришли и худшая проблема
   * (DeviceHealthIssueNames). null — агент прежней версии или отчёта ещё не было.
   */
  health?: DeviceHealthDto | null;
  healthReportedAtUtc?: IsoDateTime | null;
  healthIssue?: string | null;
}

/** Контракт: Devices/DeviceHardwareContracts.cs */
export interface DeviceHardwareReportRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  collectedAtUtc: IsoDateTime;
  snapshot: HardwareSnapshotDto;
}

/**
 * Здоровье ПК (docs/operations/pc-health.md): то, что Windows отдаёт без драйвера ядра. Точной температуры
 * процессора и оборотов корпусных вентиляторов среди этого нет — для них нужен драйвер, а его Defender
 * помечает как уязвимый; ставить такое на ПК клубов не будем. Любое поле null — не прочиталось на этом ПК.
 *
 * Контракт: Devices/DeviceHealthContracts.cs
 */
export interface DeviceHealthDto {
  cpuLoadPercent: number | null;
  memoryUsedPercent: number | null;
  /** Самая горячая тепловая зона ACPI — датчик платы, у многих ПК близкий к процессору; у многих его нет. */
  boardTemperatureC: number | null;
  gpus: GpuHealthDto[];
  disks: DiskHealthDto[];
  volumes: VolumeSpaceDto[];
  /** Готов ли ПК включаться по сети; null — агент прежней версии. */
  wakeOnLan?: WakeOnLanReadinessDto | null;
}

/** Контракт: Devices/DeviceHealthContracts.cs */
export interface DeviceHealthReportRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  observedAtUtc: IsoDateTime;
  health: DeviceHealthDto;
}

/** Контракт: Devices/DeviceHeartbeatRequest.cs */
export interface DeviceHeartbeatRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  machineName: string;
  agentVersion: string;
  shellVersion: string;
  observedAtUtc: IsoDateTime;
  isLocked: boolean;
  activeSessionId: Guid | null;
  activeSessionLeaseExpiresAtUtc: IsoDateTime | null;
  activeSessionLeaseSequence: number | null;
  /**
   * MAC проводного адаптера со шлюзом («AA-BB-CC-DD-EE-FF»): по нему этот ПК будит сосед, когда
   * он выключен. Пусто — агент ещё не умеет его сообщать.
   */
  networkMacAddress?: string | null;
  /** Подсеть этого адаптера («192.168.1.0/24»): будить можно только из той же подсети. */
  networkSubnet?: string | null;
  /** Широковещательный адрес подсети — куда сосед шлёт волшебный пакет. */
  networkBroadcastAddress?: string | null;
  /**
   * Есть ли на ПК учётка игрока (киоск). false — киоск снят или не ставился: сервер уводит ПК из
   * зала. null — агент этого не сообщает (прежняя версия): признак не трогаем.
   */
  kioskInstalled?: boolean | null;
  /**
   * IPv4 этого адаптера в сети клуба («192.168.1.23»): по нему Панель без интернета передаёт ПК
   * офлайн-аренду (docs/roadmap/offline-front-desk.md). Пусто — агент прежней версии.
   */
  networkAddress?: string | null;
  /**
   * Аренда, которую держит ПК, подписана ключом ПК администратора, а не платформой: её выдала
   * Панель без интернета, и сервер этой сессии ещё не знает. Такой ПК сервер не запирает, пока
   * аренда не кончилась, — иначе гость, севший без связи, вылетел бы, едва связь вернулась.
   */
  activeSessionLeaseOffline?: boolean | null;
  /**
   * Достучался ли ПК до кеша игр клуба при последней проверке. null — кеш не задан или агент прежней
   * версии: Панель такой ПК не считает.
   */
  gameCacheReachable?: boolean | null;
  /** Встроенный кеш игр на этом ПК поднят и сколько в нём лежит. null — ПК не кеш или агент прежней версии. */
  gameCacheServing?: boolean | null;
  gameCacheStoredBytes?: number | null;
  /**
   * ПК был обесточен: до этого момента (часы платформы) агент последний раз был жив, а потом машина
   * включилась заново без нормального выключения. Когда включилась — сервер считает сам: его «сейчас»
   * минус UptimeSeconds. Шлётся, пока сердцебиение не дойдёт. null — обесточивания не было.
   */
  powerLostFromUtc?: IsoDateTime | null;
  uptimeSeconds?: number | null;
  /**
   * ПК работает от батареи ИБП (Windows видит ИБП как батарею): в клубе пропал свет. null — агент
   * прежней версии или ИБП Windows не видит.
   */
  onBatteryPower?: boolean | null;
}

/** Контракт: Devices/DeviceHeartbeatResponse.cs */
export interface DeviceHeartbeatResponse {
  serverTimeUtc: IsoDateTime;
  heartbeatIntervalSeconds: number;
  commands: DeviceCommandDto[];
  /**
   * Effective offline grace window (minutes) for this device's branch. The agent applies it locally
   * to keep a paying customer playing for this long after the network actually drops (spec §6.1).
   */
  effectiveGraceMinutes?: number;
  /**
   * Код, который простаивающий ПК показывает на мониторе, чтобы человек мог сесть за него из
   * приложения. Едет здесь, а не своим маршрутом: сердцебиение и так стучит раз в десять
   * секунд, а код живёт минуты — вторая труба к тому же серверу за тем же самым ничего бы не
   * добавила, кроме второго места, где это можно сломать.
   * null, когда за ПК уже играют: звать к занятой машине незачем.
   */
  seatingCode?: string | null;
  seatingCodeExpiresAtUtc?: IsoDateTime | null;
  /**
   * Клуб попросил сменить ключ этой машины. Агент меняет его сам и записывает новый — без
   * визита к ПК и без простоя. Едет сердцебиением по той же причине, что и код посадки:
   * вторая труба к тому же серверу за тем же самым ничего не добавила бы.
   */
  rotateCredential?: boolean;
  /**
   * Оформление клуба для экрана игрока: название, логотип, цвет. Едет сердцебиением по той же
   * причине, что код посадки и ротация ключа. Хранить его в конфиге машины было бы хуже: клуб
   * меняет логотип в панели, а не обходом всех ПК с переустановкой.
   * null, когда оформление не задано, — оболочка показывает нейтральный экран.
   */
  branding?: ShellBrandingDto | null;
  /** Место этого ПК: оболочка пишет его в шапке. null — ПК ни к какому месту не привязан. */
  seat?: DeviceSeatDto | null;
  /** Чья сессия идёт на ПК: вошедшему не владельцу оболочка чужую сессию не откроет. */
  sessionOwner?: DeviceSessionOwnerDto | null;
  /**
   * Права организации по тарифу (PlatformFeatureNames): оболочка прячет разделы, которых у клуба
   * нет, — бар без player_shop, кэшбек без loyalty. Тот же расчёт, что у /api/me/features.
   */
  features?: string[] | null;
  /**
   * Заявка на вход с телефона, которую ПК ещё не забрал, — на случай, если сигнал SignalR
   * потерялся. null — ждать нечего.
   */
  pendingSignInClaim?: PlayerSignInClaimedDto | null;
  /**
   * ПК на обслуживании. Команду maintenance-on агент получает сразу, а по этому признаку
   * догоняет, если её пропустил, и выходит из обслуживания, если пропустил maintenance-off.
   */
  maintenance?: boolean;
  /**
   * С какого момента и кто включил обслуживание: оболочка пишет это на полосе поверх рабочего
   * стола, чтобы техник у ПК видел, чей это ПК сейчас и с каких пор.
   */
  maintenanceSinceUtc?: IsoDateTime | null;
  maintenanceByName?: string | null;
  /** Версия профиля защиты филиала (§6.3). Сменилась — агент перечитывает профиль; 0 — профиля нет. */
  policyProfileVersion?: number;
  /** Версия библиотеки игр филиала: по её смене агент перечитывает список игр (спека оболочки, §6.6). */
  gameLibraryVersion?: number;
  /** Идущая сессия: начало и конец для отсчёта на экране. null — сессии нет. */
  liveSession?: DeviceLiveSessionDto | null;
  /**
   * Ключи ПК администраторов этого филиала, которыми Панель без интернета подписывает офлайн-аренды.
   * null — сервер прежней версии, список не трогаем; пустой — доверенных ключей нет.
   */
  offlineLeaseKeys?: OfflineLeaseKeyDto[] | null;
  /**
   * Кеш игр клуба (GameCacheNames): IPv4 сервера в сети клуба. Пусто — кеша нет, агент убирает свои
   * строки из hosts; null — сервер прежней версии, hosts не трогаем.
   */
  gameCacheAddress?: GameCacheName | null;
  /**
   * Этот ПК — кеш игр филиала: ПК администратора, кеш в Панели не выключен и своего сервера LANCache у
   * клуба нет. Агент поднимает встроенный кеш; остальным ПК сервер называет его адрес.
   */
  gameCacheHost?: boolean;
}

/** Контракт: Devices/DeviceInventoryItemDto.cs */
export interface DeviceInventoryItemDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  machineName: string;
  agentVersion: string;
  shellVersion: string;
  enrolledAtUtc: IsoDateTime;
  lastHeartbeatAtUtc: IsoDateTime | null;
  isOnline: boolean;
  isLocked: boolean;
  seatId: Guid | null;
  seatName: string | null;
  zoneId: Guid | null;
  zoneName: string | null;
  activeCredentialCount: number;
  installedAppCount: number;
  pendingCommandCount: number;
  failedCommandCount: number;
  displayName?: string;
  role?: string;
  enrollmentState?: string;
  /** Железо отличается от принятого — в карточке видно, что поменялось, и кнопка «Принять». */
  hardwareChanged?: boolean;
}

/**
 * Вход для агента: тело как агент его и отдал, уже расшифрованное, в base64.
 *
 * Контракт: Players/LauncherSignInContracts.cs
 */
export interface DeviceLauncherSignInDto {
  launcher: string;
  payloadBase64: string;
  capturedAtUtc: IsoDateTime;
}

/**
 * Что вернуть на ПК в начале сессии. Пусто — игрок не согласился, клуб не помнит этот лаунчер или нечего возвращать.
 *
 * Контракт: Players/LauncherSignInContracts.cs
 */
export interface DeviceLauncherSignInsDto {
  sessionId: Guid;
  items: DeviceLauncherSignInDto[];
}

/**
 * <param name="PayloadBase64">Тело агента; null — игрок вышел из лаунчера сам, сохранённое стирается.</param>
 *
 * Контракт: Players/LauncherSignInContracts.cs
 */
export interface DeviceLauncherSignInUploadDto {
  launcher: string;
  payloadBase64: string | null;
}

/**
 * Идущая на ПК сессия: когда началась и когда кончится. Отсчёт «Осталось» считается от конца
 * сессии, а не от срока аренды — у открытого счёта аренда короткая и продлевается, пока сессия идёт.
 *
 * Контракт: Devices/DeviceShellContextContracts.cs
 */
export interface DeviceLiveSessionDto {
  sessionId: Guid;
  startedAtUtc: IsoDateTime | null;
  /** null — открытый счёт: конца нет, экран показывает, сколько уже идёт. */
  endsAtUtc: IsoDateTime | null;
  /**
   * Почему ПК заперт при идущей сессии (DeviceLiveSessionHoldNames): оболочка не должна рисовать
   * на нём витрину свободного места. null — ПК открыт игроку или вот-вот откроется.
   */
  hold?: DeviceLiveSessionHoldName | null;
}

/**
 * «Вернуть в зал» с самого ПК (спека оболочки, §6.5): техник закончил и нажал кнопку на полосе.
 * Агент зовёт сервер ключом устройства, а не ждёт Панель — иначе ПК стоял бы открытым, пока
 * кто-нибудь не дойдёт до стойки.
 *
 * Контракт: Devices/DeviceMaintenanceContracts.cs
 */
export interface DeviceMaintenanceReturnRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
}

/**
 * Отказ входа на ПК. RetryAfterUtc — только у too_many_attempts.
 *
 * Контракт: Devices/DevicePlayerSignInContracts.cs
 */
export interface DevicePlayerSignInErrorDto {
  /** Одно из DevicePlayerSignInErrorCodeNames. */
  error: DevicePlayerSignInErrorCodeName;
  retryAfterUtc?: IsoDateTime | null;
}

/**
 * Игрок входит на самом ПК: номер и ПИН-код. Идёт от агента с ключом устройства, а не с
 * публичного входа: сервер знает, на каком ПК вошли, привязывает токены к этому ПК и считает
 * попытки на устройство, а не на адрес всего клуба за одним роутером.
 *
 * Контракт: Devices/DevicePlayerSignInContracts.cs
 */
export interface DevicePlayerSignInRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  phoneNumber: string;
  pin: string;
}

/**
 * Последний отчёт ПК о защите — для карточки ПК в Панели.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface DeviceProtectionReportDto {
  version: number;
  appliedAtUtc: IsoDateTime;
  items: ProtectionItemReportDto[];
}

/**
 * Агент применил профиль (или снял его на обслуживание) и докладывает, что вышло.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface DeviceProtectionReportRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  version: number;
  appliedAtUtc: IsoDateTime;
  items: ProtectionItemReportDto[];
}

/**
 * ПК забирает заявку ключом устройства — в ответ токены, привязанные к этому ПК.
 *
 * Контракт: Devices/PlayerSignInClaimDeviceContracts.cs
 */
export interface DeviceRedeemSignInClaimRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
}

/** Контракт: Devices/DeviceSeatAssignmentDto.cs */
export interface DeviceSeatAssignmentDto {
  deviceSeatAssignmentId: Guid;
  organizationId: Guid;
  branchId: Guid;
  seatId: Guid;
  deviceId: Guid;
  attachedAtUtc: IsoDateTime;
  detachedAtUtc: IsoDateTime | null;
}

/**
 * Место, к которому привязан ПК, — то, что оболочка пишет в шапке: «ПК 07 · Общий зал». Имя
 * места клуб набирает сам, номера отдельно от имени нет.
 *
 * Контракт: Devices/DeviceShellContextContracts.cs
 */
export interface DeviceSeatDto {
  label: string;
  /** Пусто — место без зоны или зона удалена. */
  zoneName: string | null;
}

/**
 * Чья сессия идёт на ПК. Оболочке это нужно, чтобы не открыть вошедшему чужую сессию: посаженный
 * у стойки гость и игрок со своим счётом выглядят по-разному, а вошедший не владелец видит «эта
 * сессия не ваша».
 *
 * Контракт: Devices/DeviceShellContextContracts.cs
 */
export interface DeviceSessionOwnerDto {
  /** Одно из DeviceSessionOwnerKindNames. */
  kind: DeviceSessionOwnerKindName;
  /** Счёт игрока; только у Kind = player. */
  playerAccountId?: Guid | null;
  /**
   * Полных лет игроку, если он ввёл день рождения: агент запирает игры старше его возраста.
   * null — возраст неизвестен, и ничего не запирается (дата по желанию, владелец 2026-09-26).
   */
  playerAge?: number | null;
}

/** Контракт: Sessions/DeviceSessionSnapshotRequest.cs */
export interface DeviceSessionSnapshotRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  activeSessionId: Guid | null;
  activeLease: SessionLeaseDto | null;
  isLocked: boolean;
  pendingLocalEventCount: number;
  observedAtUtc: IsoDateTime;
}

/**
 * Витрина свободного ПК (спека оболочки, §5.7): что показывает экран, пока за ПК никто не сидит.
 * Тексты — словами клуба, как их написали в Панели; подписи вроде «Турнир» переводит оболочка.
 *
 * Контракт: Showcase/ShowcaseContracts.cs
 */
export interface DeviceShowcaseDto {
  cards: ShowcaseCardDto[];
}

/**
 * Пачка показов с ПК: суммы по карточке за день.
 *
 * Контракт: Ads/AdContracts.cs
 */
export interface DeviceShowcaseImpressionsRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  /** Ключ пачки: повтор той же пачки после обрыва связи не удваивает счёт. */
  batchId: string;
  items: ShowcaseImpressionDto[];
}

/** Контракт: Devices/DeviceStateChangeRequest.cs */
export interface DeviceStateChangeRequest {
  organizationId: Guid;
  reason?: string | null;
}

/** Контракт: Devices/DeviceStatusChangedDto.cs */
export interface DeviceStatusChangedDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  machineName: string;
  isOnline: boolean;
  isLocked: boolean;
  observedAtUtc: IsoDateTime;
  displayName?: string;
  role?: string;
  enrollmentState?: string;
  seatId?: Guid | null;
  /**
   * Киоск на ПК снят (см. SeatStatusDto.IsKioskAbsent): карте оператора надо перезагрузиться,
   * когда признак сменился, — по онлайну и блокировке его не вывести.
   */
  isKioskAbsent?: boolean;
}

/** Контракт: Updates/DeviceUpdateCheckRequest.cs */
export interface DeviceUpdateCheckRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  channel: string;
  checkedAtUtc: IsoDateTime;
  installedComponents: DeviceComponentVersionDto[];
}

/** Контракт: Updates/DeviceUpdateCheckResponse.cs */
export interface DeviceUpdateCheckResponse {
  serverTimeUtc: IsoDateTime;
  updates: ComponentUpdateInstructionDto[];
  organizationAdminPreference?: OrganizationAdminUpdatePreferenceDto | null;
}

/** Контракт: Updates/DeviceUpdateStatusReportRequest.cs */
export interface DeviceUpdateStatusReportRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  updateRolloutId: Guid;
  updatePackageId: Guid;
  component: string;
  installedVersion: string;
  targetVersion: string;
  status: string;
  message: string;
  observedAtUtc: IsoDateTime;
}

/** Контракт: Updates/DeviceUpdateStatusResultDto.cs */
export interface DeviceUpdateStatusResultDto {
  deviceId: Guid;
  updateRolloutId: Guid;
  updatePackageId: Guid;
  component: string;
  status: string;
  message: string;
  updatedAtUtc: IsoDateTime;
}

/** Контракт: Updates/UpdateRolloutStatusDto.cs */
export interface DeviceUpdateStatusSnapshotDto {
  deviceId: Guid;
  updateRolloutId: Guid;
  updatePackageId: Guid;
  component: string;
  installedVersion: string;
  targetVersion: string;
  status: string;
  message: string;
  updatedAtUtc: IsoDateTime;
}

/**
 * <param name="Health">Оценка самой Windows (DiskHealthNames); null — не знает.</param>
 *
 * Контракт: Devices/DeviceHealthContracts.cs
 */
export interface DiskHealthDto {
  model: string;
  health: string | null;
  temperatureC: number | null;
  wearPercent: number | null;
  powerOnHours: number | null;
  readErrorsUncorrected: number | null;
}

/**
 * Почему отклонённую запись убирают из списка: без причины деньги исчезали бы молча.
 *
 * Контракт: Sessions/OfflineJournalContracts.cs
 */
export interface DismissOfflineRecordRequest {
  reason: string;
}

/**
 * Чем смена заработала: проданным временем, товаром, удержанной за неявку предоплатой и турнирами.
 * NoShow стоит отдельно от Time намеренно: удержание — это
 * не проданное время, и сложить их значит показать кассе наигранные часы, которых не было.
 * В Total оно входит — это заработанные деньги, и потерять их в отчёте нельзя.
 * Tournaments — взносы за участие за вычетом возвращённых и выплаченных деньгами призов;
 * тоже не проданное время, поэтому отдельной строкой.
 *
 * Контракт: Shifts/ShiftRevenueDto.cs
 */
export interface EarnedBreakdownDto {
  time: MoneyDto;
  goods: MoneyDto;
  noShow: MoneyDto;
  tournaments: MoneyDto;
  total: MoneyDto;
}

/**
 * Список включённых фич для клубского приложения.
 *
 * Контракт: Platform/Features/FeatureContracts.cs
 */
export interface EnabledFeaturesDto {
  features: string[];
}

/** Контракт: Sessions/EndSessionRequest.cs */
export interface EndSessionRequest {
  reason: string;
  idempotencyKey: string;
  expectedVersion?: number | null;
  /** Почему сотрудник отпускает гостя без оплаты: обязательна, когда по сессии есть долг. */
  unpaidReason?: string | null;
}

/**
 * GET response. The Hash key is never returned — only whether one is stored, so the UI can show
 * "задан" without exposing the secret (mirrors how the dcgate apiKey is never round-tripped).
 *
 * Контракт: Payments/EskhataMerchantConfigDtos.cs
 */
export interface EskhataMerchantConfigDto {
  baseUrl: string;
  companyId: string;
  merchantId: number;
  hashKeySet: boolean;
  status: string;
}

/** Контракт: Sessions/ExtendSessionRequest.cs */
export interface ExtendSessionRequest {
  additionalMinutes: number;
  tariffRuleVersionId: string;
  idempotencyKey: string;
  playerAccountId?: Guid | null;
  billingMode?: string;
  tariffVersionId?: Guid | null;
  playerPackageId?: Guid | null;
  expectedVersion?: number | null;
  /** См. StartGuestSessionRequest.ExpectedChargeMinorUnits: та же защита, когда гость доплачивает. */
  expectedChargeMinorUnits?: number | null;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface FailedCommandDiagnosticsDto {
  deviceId: Guid;
  machineName: string;
  commandId: Guid;
  type: string;
  status: string;
  message: string | null;
  updatedAtUtc: IsoDateTime;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface FailedUpdateDiagnosticsDto {
  deviceId: Guid;
  machineName: string;
  updateRolloutId: Guid;
  component: string;
  targetVersion: string;
  status: string;
  message: string;
  updatedAtUtc: IsoDateTime;
}

/** Контракт: FloorMap/FloorMapDto.cs */
export interface FloorMapDto {
  branchId: Guid;
  branchName: string;
  seats: SeatStatusDto[];
  zones: FloorMapZoneDto[];
}

/** Контракт: FloorMap/FloorMapDto.cs */
export interface FloorMapZoneDto {
  zoneId: Guid;
  name: string;
  sortOrder: number;
}

/**
 * Друг и то, единственное, что о нём видно: имя и «сейчас в зале» — если он сам это показывает.
 * Ни телефона, ни денег, ни истории: дружба не даёт доступа к чужому счёту.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface FriendDto {
  platformPersonId: Guid;
  displayName: string;
  /**
   * Где он сейчас играет. null — не в зале, или он скрыл своё присутствие. Разницы снаружи
   * нет намеренно: иначе «скрыт» читалось бы как «он там, но прячется».
   */
  presence: FriendPresenceDto | null;
}

/**
 * Клуб и зал, в которых друг сейчас за ПК.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface FriendPresenceDto {
  organizationName: string;
  branchName: string;
}

/**
 * Заявка в друзья. Пришедшую можно принять или отклонить, отправленную — только ждать:
 * отзывать её незачем, а кнопка «отозвать» превратила бы список в пульт.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface FriendRequestDto {
  friendRequestId: Guid;
  platformPersonId: Guid;
  displayName: string;
  createdAtUtc: IsoDateTime;
}

/**
 * Друзья целиком: принятые, пришедшие заявки и отправленные. Один ответ на весь экран —
 * три запроса ради трёх списков платили бы сетью за одно открытие.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface FriendsDto {
  friends: FriendDto[];
  incoming: FriendRequestDto[];
  outgoing: FriendRequestDto[];
  /**
   * Видят ли друзья, что человек сейчас в зале. Выключено — список друзей у него остаётся,
   * но его самого в залах никто не видит.
   */
  showsPresence: boolean;
}

/** Контракт: Reports/GameplayTimeReportResultDto.cs */
export interface GameplayTimeReportResultDto {
  rows: GameplayTimeReportRowDto[];
  limit: number;
  /** long: год большого клуба — больше двух миллиардов секунд. */
  totalDurationSeconds: number;
  totalPackageSeconds: number;
  totalBonusSeconds: number;
  gameplayRevenueTotal: MoneyDto;
  /** Сколько строк за период всего: экран пишет «показано N из M». */
  totalRows?: number;
}

/** Контракт: Reports/GameplayTimeReportRowDto.cs */
export interface GameplayTimeReportRowDto {
  sessionId: Guid;
  organizationId: Guid;
  branchId: Guid;
  seatId: Guid;
  deviceId: Guid;
  createdByStaffUserId: Guid;
  playerKind: string;
  playerAccountId: Guid | null;
  state: string;
  durationSeconds: number;
  packageSeconds: number;
  bonusSeconds: number;
  gameplayRevenue: MoneyDto;
  startedAtUtc: IsoDateTime | null;
  endedAtUtc: IsoDateTime | null;
  endsAtUtc: IsoDateTime | null;
  playerName?: string | null;
}

/**
 * Видеокарта NVIDIA (через NVML драйвера). AMD и встроенная графика пока не читаются.
 *
 * Контракт: Devices/DeviceHealthContracts.cs
 */
export interface GpuHealthDto {
  name: string;
  temperatureC: number | null;
  fanPercent: number | null;
  loadPercent: number | null;
}

/** Контракт: Players/GuestImportContracts.cs */
export interface GuestImportIssueDto {
  /** Номер строки в файле, с единицы, без заголовка. */
  row: number;
  /** Одно из GuestImportIssueNames */
  code: GuestImportIssueName;
}

/** Контракт: Players/GuestImportContracts.cs */
export interface GuestImportRequest {
  organizationId: Guid;
  currencyCode: string;
  /** Откуда перенос — «SmartShell», «Langame»: в журнал и в описание остатков. */
  source: string;
  rows: GuestImportRowDto[];
  /** true — только проверить и посчитать, ничего не записывать. */
  dryRun: boolean;
  idempotencyKey: string;
}

/** Контракт: Players/GuestImportContracts.cs */
export interface GuestImportResultDto {
  committed: boolean;
  total: number;
  /** Новых карточек гостей. */
  created: number;
  /** Гость с этим номером уже есть в клубе — остатки легли на его карточку. */
  matched: number;
  /** Строки, которые не переносятся (причина — в Issues). */
  skipped: number;
  balanceTotal: MoneyDto;
  bonusTotal: MoneyDto;
  issues: GuestImportIssueDto[];
}

/**
 * Перенос гостей из прежней программы клуба (план `2026-09-25-guest-import.md`): номер, имя,
 * баланс и бонусы становятся карточкой гостя и начальными остатками в журнале. Выгрузку делает
 * владелец клуба; сначала — пробный прогон без записи, потом перенос.
 *
 * Контракт: Players/GuestImportContracts.cs
 */
export interface GuestImportRowDto {
  phone: string | null;
  name: string | null;
  balanceMinorUnits: number;
  bonusMinorUnits: number;
}

/**
 * Что в железе отличается от принятого: было → стало.
 *
 * Контракт: Devices/DeviceHardwareContracts.cs
 */
export interface HardwareChangeDto {
  /** Одно из HardwareComponentNames. */
  component: HardwareComponentName;
  was: string | null;
  now: string | null;
}

/**
 * <param name="Name">Буква диска: «C:».</param>
 *
 * Контракт: Devices/DeviceHardwareContracts.cs
 */
export interface HardwareDiskDto {
  name: string;
  sizeGb: number;
}

/** Контракт: Devices/DeviceHardwareContracts.cs */
export interface HardwareGpuDto {
  name: string;
  memoryGb: number | null;
}

/** Контракт: Devices/DeviceHardwareContracts.cs */
export interface HardwareMonitorDto {
  /** Модель из EDID монитора; нет её — код производителя и продукта: «SAM0F9A». */
  name: string;
  /** Код производителя PnP: «SAM», «DEL». */
  manufacturer: string | null;
  /** Серийный номер из EDID — отличает подменённый монитор той же модели. */
  serial: string | null;
}

/** Контракт: Devices/DeviceHardwareContracts.cs */
export interface HardwarePhysicalDiskDto {
  /** Модель накопителя: «Samsung SSD 980 PRO 1TB». */
  model: string;
  sizeGb: number;
  /** Шина: «NVMe», «SATA»; null — не определилась. */
  interface: string | null;
}

/**
 * Снимок железа ПК (спека оболочки, P9): что стоит внутри. Сравнивается с принятым — поменяли
 * видеокарту или вынули планку памяти, и клуб видит это в карточке ПК, а не узнаёт от игрока.
 *
 * Контракт: Devices/DeviceHardwareContracts.cs
 */
export interface HardwareSnapshotDto {
  cpu: string | null;
  cpuThreads: number;
  /** Вся память в гигабайтах, округлённо: 15,9 ГБ Windows — это 16 ГБ в корпусе. */
  memoryGb: number;
  gpus: HardwareGpuDto[];
  motherboard: string | null;
  disks: HardwareDiskDto[];
  /** Windows и её сборка — видна, но не считается изменением железа: обновления идут каждый месяц. */
  os: string | null;
  bios: string | null;
  /**
   * Физические накопители внутри корпуса, без флешек. null — агент их не знает (старый агент
   * или не прочиталось), а не «накопителей нет».
   */
  physicalDisks?: HardwarePhysicalDiskDto[] | null;
  /** Подключённые мониторы. null — неизвестно; пустой список — мониторов нет. */
  monitors?: HardwareMonitorDto[] | null;
}

/**
 * Скрыть текст отзыва от игроков. Звёзды остаются в оценке: скрыть плохую оценку нельзя.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface HideReviewCommentRequest {
  /** Одно из ReviewHideReasonNames */
  reason: ReviewHideReasonName;
}

/** Контракт: Platform/Health/PlatformHealthContracts.cs */
export interface IncidentDto {
  incidentId: Guid;
  kind: string;
  dedupKey: string;
  severity: string;
  detailsJson: string;
  openedAtUtc: IsoDateTime;
  lastSeenAtUtc: IsoDateTime;
}

/** Контракт: Shifts/ShiftRevenueDto.cs */
export interface InflowBreakdownDto {
  cash: MoneyDto;
  nonCash: MoneyDto;
  walletTopUps: MoneyDto;
  directTotal: MoneyDto;
}

/** Контракт: Install/InstallDiscoverResponse.cs */
export interface InstallBranchDto {
  branchId: Guid;
  slug: string;
  name: string;
  floorMap: FloorMapDto;
  freeSeatIds: Guid[];
  /** В зале есть хотя бы один действующий тариф — значит платную сессию начать есть чем. */
  hasTariff?: boolean;
  /** В зале есть кто-то кроме владельца: приглашать первого сотрудника уже не нужно. */
  hasStaffBesidesOwner?: boolean;
}

/**
 * Действующий код установки филиала.
 * <param name="Code">Сам код — только в ответе на выдачу; в списке его нет.</param>
 * <param name="UsedDevices">Сколько новых ПК уже встало по коду. Переустановка того же ПК код не тратит.</param>
 *
 * Контракт: Install/InstallCodeContracts.cs
 */
export interface InstallCodeDto {
  installCodeId: Guid;
  branchId: Guid;
  code: string | null;
  createdAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  maxDevices: number;
  usedDevices: number;
}

/**
 * Тихая регистрация ПК по коду.
 * <param name="SeatName">
 * Место по имени. Не названо — ищется место с именем компьютера. Не нашлось или занято другим
 * ПК — ПК встаёт без места, и его привязывают в Панели: отказ из-за опечатки в имени оставил бы
 * ПК вовсе не зарегистрированным, а узнал бы о нём техник только обходом зала.
 * </param>
 *
 * Контракт: Install/InstallCodeContracts.cs
 */
export interface InstallCodeEnrollRequest {
  code: string;
  seatName: string | null;
  displayName: string | null;
  machineName: string;
  devicePublicKey: string;
}

/** Контракт: Install/InstallCreateSeatResponse.cs */
export interface InstallCreateSeatResponse {
  organizationId: Guid;
  branchId: Guid;
  zoneId: Guid;
  seatId: Guid;
  name: string;
  sortOrder: number;
}

/** Контракт: Install/InstallDiscoverResponse.cs */
export interface InstallDiscoverResponse {
  ownerDisplayName: string;
  branches: InstallBranchDto[];
  /**
   * Оформление клуба уже задано. Мастер спрашивает про логотип и цвет только когда их нет:
   * админских ПК в клубе бывает несколько, и на втором это был бы не вопрос, а шанс затереть
   * настроенное. В конце списка и с умолчанием — старый мастер продолжит работать.
   */
  brandingConfigured?: boolean;
}

/** Контракт: Devices/InstalledAppDto.cs */
export interface InstalledAppDto {
  displayName: string;
  version: string | null;
  publisher: string | null;
  installLocation: string | null;
  installedAtUtc: IsoDateTime | null;
}

/** Контракт: Devices/InstalledAppReportRequest.cs */
export interface InstalledAppReportRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  reportedAtUtc: IsoDateTime;
  apps: InstalledAppDto[];
}

/** Контракт: Install/InstallEnrollResponse.cs */
export interface InstallEnrollResponse {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  credentialId: Guid;
  credentialSecret: string;
  enrollmentState: string;
  apiBaseUrl: string;
  updateChannel: string;
  enrolledAtUtc: IsoDateTime;
  leaseSigningPublicKeyPem: string;
  updatePackageSigningPublicKeyPem: string;
  /** На какое место встал ПК. Null — без места: при тихой установке место по имени не нашлось или занято. */
  assignedSeatName: string | null;
}

/** Контракт: Inventory/InventoryStockDto.cs */
export interface InventoryStockDto {
  productId: Guid;
  productName: string;
  sku: string;
  trackStock: boolean;
  stockOnHand: number;
}

/** Контракт: Platform/Billing/InvoiceDto.cs */
export interface InvoiceDto {
  invoiceId: Guid;
  organizationId: Guid;
  number: number;
  kind: string;
  periodStartUtc: IsoDateTime;
  periodEndUtc: IsoDateTime;
  issuedAtUtc: IsoDateTime;
  dueAtUtc: IsoDateTime;
  amountMinorUnits: number;
  currencyCode: string;
  status: string;
  paidAtUtc: IsoDateTime | null;
  voidedAtUtc: IsoDateTime | null;
  voidReason: string | null;
  description: string;
  grossAmountMinorUnits: number;
  discountMinorUnits: number;
}

/** Контракт: Platform/Billing/InvoiceListItemDto.cs */
export interface InvoiceListItemDto {
  invoiceId: Guid;
  organizationId: Guid;
  organizationName: string;
  organizationSlug: string;
  number: number;
  kind: string;
  issuedAtUtc: IsoDateTime;
  dueAtUtc: IsoDateTime;
  amountMinorUnits: number;
  currencyCode: string;
  status: string;
}

/**
 * Состояние одного задания. Kind/JobName едут кодом: клиент никогда не рендерит серверную
 * строку как пользовательский текст — у каждого имени есть перевод в каталоге.
 *
 * Контракт: Platform/Health/PlatformHealthContracts.cs
 */
export interface JobHealthDto {
  jobName: string;
  lastRunAtUtc: IsoDateTime | null;
  lastSuccessAtUtc: IsoDateTime | null;
  lastOutcome: string | null;
  lastItemsProcessed: number;
  lastError: string | null;
  consecutiveFailures: number;
}

/**
 * Запущенная из библиотеки игра, которая ещё работает на этом ПК.
 *
 * Контракт: Shell/LauncherAppDto.cs
 */
export interface LaunchedAppDto {
  /** Номер запуска: по нему «Закрыть» и «Вернуться» находят именно эту копию игры. */
  launchId: Guid;
  appId: string;
  displayName: string;
  /** Процессы игры и её дочерние. Окна ищет по ним оболочка: служба в сессии 0 окон игрока не видит. */
  processIds: number[];
  /** Режим из InGameAccessNames: хост не рисует окно клуба поверх игры в режиме switch_screen. */
  inGameAccess?: InGameAccessName | null;
  hasAntiCheat?: boolean;
}

/** Контракт: Shell/LauncherAppDto.cs */
export interface LauncherAppDto {
  appId: string;
  displayName: string;
  category: string;
  iconUri: string | null;
  isAvailable: boolean;
  /** Возрастная отметка игры (0, 12, 16, 18). */
  minAge?: number | null;
  /**
   * Игрок моложе отметки: плитка заперта, агент игру не запустит. Возраст неизвестен (дата
   * рождения по желанию) — не заперта.
   */
  ageLocked?: boolean;
  /** Ключ игры для «Избранного» и «Недавних»: CatalogGameId из каталога или AppId своей игры клуба. */
  gameKey?: string | null;
  /** Одно из GameLaunchKindNames. */
  launchKind?: GameLaunchKindName | null;
  hasAntiCheat?: boolean;
  /** Решённый режим из InGameAccessNames: оболочка подсказывает на плитке, как вернуться к клубу из игры. */
  inGameAccess?: InGameAccessName | null;
}

/** Контракт: Billing/LedgerEntryDto.cs */
export interface LedgerEntryDto {
  ledgerEntryId: Guid;
  organizationId: Guid;
  branchId: Guid;
  playerAccountId: Guid;
  sessionId: Guid | null;
  playerPackageId: Guid | null;
  entryType: string;
  accountType: string;
  amount: MoneyDto;
  quantitySeconds: number;
  description: string;
  reason: string;
  reversesLedgerEntryId: Guid | null;
  createdByStaffUserId: Guid;
  createdAtUtc: IsoDateTime;
  /** Сколько по записи ещё можно вернуть; только в журнале клиента у стойки (null — не считали). */
  refundableMinorUnits?: number | null;
}

/** Контракт: Updates/LocalUpdateCoordinationMessage.cs */
export interface LocalUpdateCoordinationRequest {
  secret: string;
  operation: string;
  updateRolloutId: Guid | null;
  updatePackageId: Guid | null;
}

/** Контракт: Updates/LocalUpdateCoordinationMessage.cs */
export interface LocalUpdateCoordinationResponse {
  status: string;
  message: string;
}

/** Контракт: Loyalty/LoyaltySettingsDto.cs */
export interface LoyaltySettingsDto {
  topUpEnabled: boolean;
  topUpPercentBasisPoints: number;
  shopEnabled: boolean;
  shopPercentBasisPoints: number;
  sessionEnabled: boolean;
  sessionPercentBasisPoints: number;
  cashbackCapMinorUnits: number;
  minimumSourceMinorUnits: number;
}

/** Контракт: Billing/ManualLedgerCorrectionRequest.cs */
export interface ManualLedgerCorrectionRequest {
  organizationId: Guid;
  accountType: string;
  amount: MoneyDto;
  quantitySeconds: number;
  reason: string;
  idempotencyKey: string;
}

/** Контракт: Platform/Billing/MarkInvoicePaidRequest.cs */
export interface MarkInvoicePaidRequest {
  reference: string | null;
}

/**
 * «Он не приехал» — сказанное человеком за стойкой, а не выведенное таймером.
 * Автоматика ждёт столько, сколько велел филиал, и разбирает только брони с замороженными
 * деньгами. Администратор видит пустое место раньше и знает про бронь без предоплаты то, чего
 * не знает ни один таймер, — поэтому отметить неявку он может сам.
 * <param name="ExpectedVersion">
 * Версия брони, которую видел администратор. Пусто — не спорить о версиях: повторный клик по
 * уже отмеченной неявке не должен выглядеть конфликтом.
 * </param>
 *
 * Контракт: Reservations/MarkReservationNoShowRequest.cs
 */
export interface MarkReservationNoShowRequest {
  organizationId: Guid;
  expectedVersion?: number | null;
}

/**
 * Человек и его клубы одним ответом. Приложение открывается на этом: сначала «кто я», потом
 * «где у меня что». Общей суммы денег здесь нет и не будет — у каждого клуба своя касса, и
 * складывать остатки разных клубов значит показать число, которое ниоткуда нельзя потратить.
 *
 * Контракт: Players/MeDto.cs
 */
export interface MeDto {
  person: MePersonDto;
  clubs: MyClubDto[];
}

/**
 * Личность: то, что принадлежит человеку, а не клубу. PIN сюда не попадает никогда — только
 * признак, задан он или ещё нет.
 *
 * Контракт: Players/MeDto.cs
 */
export interface MePersonDto {
  platformPersonId: Guid;
  phoneNumber: string;
  displayName: string;
  preferredLocale: string | null;
  phoneVerified: boolean;
  pinSet: boolean;
  networkBanned: boolean;
  /**
   * За что закрыт вход. Запрет, о котором человек не может узнать причину, читается как поломка
   * приложения — и он идёт спорить к стойке, которая его не ставила.
   */
  networkBanReason: string | null;
  /** День рождения, если человек его ввёл: по желанию, для подарка клуба и игр с возрастом. */
  birthDate?: IsoDate | null;
}

/** Контракт: Ads/AdContracts.cs */
export interface ModerateAdCreativeRequest {
  approve: boolean;
  /** Причина отказа — рекламодателю через менеджера платформы. Обязательна при отказе. */
  reason: string | null;
  /**
   * Модератор подтверждает то, чего код не проверит, — каждую строку AdModerationCheckNames.
   * Без всех отметок одобрить нельзя.
   */
  confirmed?: string[] | null;
}

/**
 * Approve or reject a pending money action; the optional note is recorded on the request.
 *
 * Контракт: Billing/MoneyActionContracts.cs
 */
export interface MoneyActionDecisionRequest {
  decisionReason: string | null;
}

/**
 * A pending money action for the Manager Review screen (§5.5).
 *
 * Контракт: Billing/MoneyActionContracts.cs
 */
export interface MoneyActionRequestDto {
  moneyActionRequestId: Guid;
  organizationId: Guid;
  branchId: Guid;
  shiftId: Guid;
  actionType: string;
  requestedByStaffUserId: Guid;
  amountMinorUnits: number;
  currencyCode: string;
  reason: string;
  state: string;
  createdAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  /** Чьи деньги, какой счёт и в какую сторону: без этого одобряющий подписывал сумму вслепую. */
  playerDisplayName?: string | null;
  accountType?: string;
  signedAmountMinorUnits?: number;
  quantitySeconds?: number;
}

/**
 * The pending-approvals feed.
 *
 * Контракт: Billing/MoneyActionContracts.cs
 */
export interface MoneyActionRequestListResponse {
  requests: MoneyActionRequestDto[];
}

/**
 * Submit a high-risk money action through the anti-fraud control layer (§5.2). The guard decides
 * whether it executes now, is held for approval, or is refused on a cap breach. `ActionType` is
 * `refund` or `manual_correction`; a debt-reducing correction is classified as a write-off
 * server-side. `SignedAmountMinorUnits` is signed (corrections may be ±); refunds use its magnitude.
 *
 * Контракт: Billing/MoneyActionContracts.cs
 */
export interface MoneyActionSubmitRequest {
  organizationId: Guid;
  actionType: string;
  playerAccountId: Guid;
  ledgerEntryId: Guid | null;
  accountType: string;
  signedAmountMinorUnits: number;
  currencyCode: string;
  quantitySeconds: number;
  reason: string;
  idempotencyKey: string;
}

/**
 * Outcome of a submitted money action: `executed` / `pending_approval` / `rejected`.
 *
 * Контракт: Billing/MoneyActionContracts.cs
 */
export interface MoneyActionSubmitResponse {
  outcome: string;
  resultingLedgerEntryId: Guid | null;
  moneyActionRequestId: Guid | null;
}

/** Контракт: Billing/MoneyDto.cs */
export interface MoneyDto {
  currencyCode: string;
  minorUnits: number;
}

/**
 * Перенос собственной брони игроком: новое время и, если нужно, другое место.
 * Длительности здесь нет намеренно. «Перенести» — это то же самое на другое время; изменить
 * длину — другое решение с другой ценой, и прятать его в ту же кнопку значит однажды удивить
 * человека суммой.
 *
 * Контракт: Reservations/MovePlayerReservationRequest.cs
 */
export interface MovePlayerReservationRequest {
  startsAtUtc: IsoDateTime;
  seatId?: Guid | null;
  expectedVersion?: number | null;
}

/**
 * Один клуб глазами игрока: сколько можно потратить, сколько придержано под брони, сколько
 * он должен и сколько раз приходил.
 * Клуба нет в списке — значит человек в нём ещё ничего не делал, и счёта там пока нет. Это
 * нормальное состояние, а не сбой: показывать его ошибкой значит пугать на ровном месте.
 *
 * Контракт: Players/MeDto.cs
 */
export interface MyClubDto {
  organizationId: Guid;
  organizationName: string;
  playerAccountId: Guid;
  homeBranchId: Guid;
  currencyCode: string;
  walletBalanceMinorUnits: number;
  heldMinorUnits: number;
  debtMinorUnits: number;
  visitCount: number;
}

/**
 * Человек сети глазами платформы: ровно столько, сколько нужно, чтобы решить вопрос о запрете.
 * Ни клубов, ни денег, ни визитов здесь нет — это клубные сведения, и панель платформы не место,
 * где их собирают в одну карточку.
 *
 * Контракт: Platform/People/NetworkPeopleContracts.cs
 */
export interface NetworkPersonDto {
  platformPersonId: Guid;
  phoneNumber: string;
  displayName: string;
  registeredAtUtc: IsoDateTime;
  networkBanAtUtc: IsoDateTime | null;
  networkBanReason: string | null;
}

/**
 * Спрос по точному номеру. Поиска по части номера нет намеренно.
 *
 * Контракт: Platform/People/NetworkPeopleContracts.cs
 */
export interface NetworkPersonLookupRequest {
  phoneNumber: string;
}

/** Контракт: News/NewsItemDto.cs */
export interface NewsItemDto {
  id: Guid;
  branchId: Guid | null;
  title: string;
  body: string;
  imageUrl: string | null;
  isPublished: boolean;
  publishAtUtc: IsoDateTime | null;
  expiresAtUtc: IsoDateTime | null;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  /** Новость крутится и на экране свободного ПК (витрина), а не только в приложении. */
  showOnPcs?: boolean;
}

/**
 * Где сотрудник может публиковать новости: филиалы, где у него есть право на новости, и можно ли
 * писать на всю сеть. На всю сеть — только тому, у кого право во всех филиалах (владелец):
 * управляющий одного филиала не говорит от имени всех.
 *
 * Контракт: News/NewsScopeDto.cs
 */
export interface NewsScopeDto {
  branches: OwnerBranchSummaryDto[];
  canPublishToAllBranches: boolean;
}

/**
 * The outcome of a user-waiting send (OTP / password reset) after its first dispatch attempt.
 *
 * Контракт: Notifications/NotificationContracts.cs
 */
export interface NotificationDeliveryResult {
  handle: NotificationHandle;
  delivered: boolean;
  error: string | null;
}

/**
 * The result of enqueuing a notification: the outbox row id(s) and whether new rows were created
 * (`false` when a duplicate NotificationRequest.IdempotencyKey collapsed the send).
 *
 * Контракт: Notifications/NotificationContracts.cs
 */
export interface NotificationHandle {
  outboxIds: Guid[];
  created: boolean;
}

/**
 * A resolved delivery target. Locale is BCP-47-ish (ru/en/tg) resolved upstream; address fields are
 * channel-specific. Staff/player ids provide audit linkage and a future in-app target.
 *
 * Контракт: Notifications/NotificationContracts.cs
 */
export interface NotificationRecipient {
  locale: string;
  emailAddress?: string | null;
  phoneNumber?: string | null;
  staffUserId?: Guid | null;
  playerAccountId?: Guid | null;
  telegramChatId?: string | null;
}

/**
 * Запись журнала кассы, который Панель вела без интернета (docs/roadmap/offline-front-desk.md). Одна
 * запись — одна операция у стойки: посадить гостя, продлить, закончить, продать товар, закрыть или
 * открыть смену. Деньги — как их взяли на самом деле, время — когда это было.
 * SessionId — только у записей о сессии. ChargeMinorUnits — сколько взяли с
 * гостя (за время или за товар). CashMinorUnits — наличные в ящике: посчитанные при
 * закрытии смены или размен при открытии. ShiftId у открытия — номер новой смены,
 * придуманный Панелью: следующие записи кладут деньги в неё.
 *
 * Контракт: Sessions/OfflineJournalContracts.cs
 */
export interface OfflineJournalRecordDto {
  id: string;
  kind: string;
  sessionId: Guid;
  occurredAtUtc: IsoDateTime;
  shiftId: Guid;
  seatId?: Guid | null;
  deviceId?: Guid | null;
  tariffRuleVersionId?: string | null;
  minutes?: number;
  chargeMinorUnits?: number;
  currencyCode?: string | null;
  lines?: OfflineSaleLineDto[] | null;
  cashMinorUnits?: number;
  note?: string | null;
}

/**
 * Что сервер сделал с записью: принял, уже принимал раньше или отказал (с кодом).
 *
 * Контракт: Sessions/OfflineJournalContracts.cs
 */
export interface OfflineJournalRecordResultDto {
  id: string;
  status: string;
  code: string | null;
}

/** Контракт: Sessions/OfflineJournalContracts.cs */
export interface OfflineJournalUploadRequest {
  records: OfflineJournalRecordDto[];
}

/** Контракт: Sessions/OfflineJournalContracts.cs */
export interface OfflineJournalUploadResponse {
  results: OfflineJournalRecordResultDto[];
}

/**
 * Публичный ключ ПК администратора, которым тот подписывает офлайн-аренды.
 *
 * Контракт: Sessions/OfflineLeaseContracts.cs
 */
export interface OfflineLeaseKeyDto {
  keyId: string;
  publicKeyPem: string;
}

/**
 * Деньги, взятые без связи, которые сервер не принял: что и когда (Description — место или
 * товары) и почему. Их проводят в открытую смену из «Кассы».
 *
 * Контракт: Sessions/OfflineJournalContracts.cs
 */
export interface OfflineRejectedRecordDto {
  id: string;
  kind: string;
  occurredAtUtc: IsoDateTime;
  amountMinorUnits: number;
  currencyCode: string;
  code: string;
  description: string | null;
}

/**
 * Товар, проданный без связи: цена — та, по которой взяли деньги (из кэша Панели).
 *
 * Контракт: Sessions/OfflineJournalContracts.cs
 */
export interface OfflineSaleLineDto {
  productId: Guid;
  quantity: number;
  unitPriceMinorUnits: number;
}

/**
 * Что ПК ответил Панели на офлайн-аренду, присланную по сети клуба. `Reason` пишется для журнала,
 * Панель показывает кассиру `ReasonCode` (OfflineSeatRefusalCodes) на его языке.
 *
 * Контракт: Sessions/OfflineLeaseContracts.cs
 */
export interface OfflineSeatResponse {
  accepted: boolean;
  reason: string | null;
  isLocked: boolean;
  activeSessionId: Guid | null;
  leaseExpiresAtUtc: IsoDateTime | null;
  reasonCode?: string | null;
}

/** Контракт: Shifts/OpenShiftRequest.cs */
export interface OpenShiftRequest {
  organizationId: Guid;
  startingCash: MoneyDto;
  openingNote: string;
  idempotencyKey: string;
}

/** Контракт: Reports/OperatorActionReportResultDto.cs */
export interface OperatorActionReportResultDto {
  rows: OperatorActionReportRowDto[];
  limit: number;
  totalActionCount: number;
  totalRows?: number;
}

/** Контракт: Reports/OperatorActionReportRowDto.cs */
export interface OperatorActionReportRowDto {
  actorStaffUserId: Guid | null;
  actorDisplayName: string;
  action: string;
  outcome: string;
  count: number;
  firstAtUtc: IsoDateTime;
  lastAtUtc: IsoDateTime;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardAlertPressureDto {
  pendingCommands: number;
  failedCommands: number;
  offlineDevices: number;
  endingSessions: number;
  totalAlerts: number;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardQueueItemDto {
  tone: string;
  target: string;
  title: string;
  detail: string;
  seatId: Guid | null;
  deviceId: Guid | null;
  createdAtUtc: IsoDateTime;
  sourceType: string;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardRecentPaymentDto {
  paymentId: Guid;
  posSaleId: Guid | null;
  shiftId: Guid;
  createdByStaffUserId: Guid;
  paymentKind: string;
  paymentMethod: string;
  amount: MoneyDto;
  createdAtUtc: IsoDateTime;
  sessionId?: Guid | null;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardReservationSummaryDto {
  activeReservations: number;
  availableSlots: number;
  source: string;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardRevenueSummaryDto {
  posNetSales: MoneyDto;
  gameplayRevenue: MoneyDto;
  totalRevenue: MoneyDto;
  tournamentRevenue: MoneyDto;
  posCheckCount: number;
  newPlayerCount: number;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardShiftSummaryDto {
  shiftId: Guid | null;
  state: string;
  openedAtUtc: IsoDateTime | null;
  openedByStaffUserId: Guid | null;
  expectedCash: MoneyDto;
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardSummaryDto {
  organizationId: Guid;
  branchId: Guid;
  fromUtc: IsoDateTime;
  toUtc: IsoDateTime;
  generatedAtUtc: IsoDateTime;
  shift: OperatorDashboardShiftSummaryDto;
  revenue: OperatorDashboardRevenueSummaryDto;
  utilization: OperatorDashboardUtilizationSummaryDto;
  alertPressure: OperatorDashboardAlertPressureDto;
  reservations: OperatorDashboardReservationSummaryDto;
  focusQueue: OperatorDashboardQueueItemDto[];
  recentPayments: OperatorDashboardRecentPaymentDto[];
}

/** Контракт: Dashboard/OperatorDashboardSummaryDto.cs */
export interface OperatorDashboardUtilizationSummaryDto {
  totalSeats: number;
  activeSessions: number;
  endingSessions: number;
  onlineDevices: number;
  offlineDevices: number;
  sessionStarts: number;
  utilizationPercent: number;
}

/** Контракт: Players/OperatorTopUpIntentDto.cs */
export interface OperatorTopUpIntentDto {
  paymentIntentId: Guid;
  playerAccountId: Guid;
  displayName: string;
  amountMinorUnits: number;
  currencyCode: string;
  state: string;
  /** Одно из TopUpMethodNames. */
  method: TopUpMethodName;
  createdAtUtc: IsoDateTime;
  seatName: string | null;
  /** Имени у нового игрока может не быть, а гостей с одной суммой различает только номер. */
  phoneNumber?: string | null;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminActiveShiftDto {
  shiftId: Guid;
  openedByStaffUserId: Guid;
  openedAtUtc: IsoDateTime;
  expectedCash: MoneyDto;
  isProvisional: boolean;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminReportAttentionDto {
  kind: string;
  title: string;
  detail: string;
  targetId: Guid | null;
  amount: MoneyDto | null;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminReportFiguresDto {
  netRevenue: MoneyDto;
  gameplayRevenue: MoneyDto;
  posNetSales: MoneyDto;
  gameplaySeconds: number;
  tournamentRevenue: MoneyDto;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminReportPeriodDto {
  fromDate: IsoDate;
  toDate: IsoDate;
  timeZone: string;
  fromUtc: IsoDateTime;
  toUtc: IsoDateTime;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminRevenueBreakdownDto {
  key: string;
  label: string;
  revenue: MoneyDto;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminRevenueComparisonDto {
  previousNetRevenue: MoneyDto;
  differenceMinorUnits: number;
  changePercent: number | null;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminRevenueReportDto {
  period: OrganizationAdminReportPeriodDto;
  grossRevenue: MoneyDto;
  refunds: MoneyDto;
  netRevenue: MoneyDto;
  gameplayRevenue: MoneyDto;
  gameplaySeconds: number;
  posNetSales: MoneyDto;
  tournamentRevenue: MoneyDto;
  comparison: OrganizationAdminRevenueComparisonDto;
  sources: OrganizationAdminRevenueSourceDto[];
  paymentMethods: OrganizationAdminRevenueBreakdownDto[];
  operators: OrganizationAdminRevenueBreakdownDto[];
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminRevenueSourceDto {
  source: string;
  revenue: MoneyDto;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminRevenueTrendPointDto {
  date: IsoDate;
  netRevenue: MoneyDto;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminShiftCashReportDto {
  period: OrganizationAdminReportPeriodDto;
  shifts: ShiftReportRowDto[];
  cashOperations: CashOperationReportRowDto[];
  cashInTotal: MoneyDto;
  cashOutTotal: MoneyDto;
  netCashTotal: MoneyDto;
}

/** Контракт: Reports/OrganizationAdminReportContracts.cs */
export interface OrganizationAdminSummaryReportDto {
  period: OrganizationAdminReportPeriodDto;
  attentionTotalCount: number;
  attentionItems: OrganizationAdminReportAttentionDto[];
  figures: OrganizationAdminReportFiguresDto;
  trend: OrganizationAdminRevenueTrendPointDto[];
  activeShift: OrganizationAdminActiveShiftDto | null;
}

/** Контракт: Updates/OrganizationAdminUpdatePreferenceDto.cs */
export interface OrganizationAdminUpdatePreferenceDto {
  organizationId: Guid;
  branchId: Guid;
  maintenanceWindowStart: IsoTime;
  maintenanceWindowEnd: IsoTime;
  timeZone: string;
}

/**
 * Compact arrears summary for the club's own admin banner: enough to say what is owed and
 * how late it is, without pulling the whole invoice list on every screen load.
 *
 * Контракт: Platform/Billing/OrganizationBillingStatusDto.cs
 */
export interface OrganizationBillingStatusDto {
  inArrears: boolean;
  outstandingMinorUnits: number;
  currencyCode: string;
  oldestOverdueInvoiceNumber: number | null;
  daysOverdue: number;
  graceUntilUtc: IsoDateTime | null;
}

/** Контракт: Platform/Organizations/OrganizationBranchDto.cs */
export interface OrganizationBranchDto {
  branchId: Guid;
  slug: string;
  name: string;
  city: string;
  createdAtUtc: IsoDateTime;
}

/**
 * Клуб, каким его видит мастер установки: как называется и как выглядит.
 *
 * Контракт: Branding/OrganizationBrandingDto.cs
 */
export interface OrganizationBrandingDto {
  organizationId: Guid;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
}

/**
 * Состояние клуба на платформе для его Панели: `OrganizationStatusNames` и причина.
 *
 * Контракт: Platform/Organizations/OrganizationClubStatusDto.cs
 */
export interface OrganizationClubStatusDto {
  status: string;
  reason: string | null;
}

/** Контракт: Platform/Organizations/OrganizationDetailDto.cs */
export interface OrganizationDetailDto {
  organizationId: Guid;
  slug: string;
  name: string;
  status: string;
  statusReason: string | null;
  statusChangedAtUtc: IsoDateTime | null;
  planCode: string;
  subscriptionStatus: string;
  limits: OrganizationLimitsDto;
  branches: OrganizationBranchDto[];
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  referral: OrganizationReferralDto;
  contactEmail?: string | null;
  contactPhone?: string | null;
  legalDetails?: string | null;
  updateChannel?: string | null;
  pinnedClientVersion?: string | null;
}

/**
 * A club as it appears in the public picker: enough to choose it, nothing about how the
 * business is doing. The mobile app has no hostname to derive a club from, so the player picks
 * one from this list before signing in.
 * The showcase fields below (places, price, seats) are what turns a list of names into a
 * shop window: a player picks a club by where it is and what an hour costs, and a name alone
 * answers neither question. They are optional so a club that filled nothing in still appears.
 *
 * Контракт: Branding/OrganizationDirectoryEntryDto.cs
 */
export interface OrganizationDirectoryEntryDto {
  organizationId: Guid;
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  places?: ClubPlaceDto[] | null;
  pricePerHourFromMinorUnits?: number | null;
  currencyCode?: string | null;
  seatCount?: number;
  rating?: number | null;
  reviewCount?: number;
}

/**
 * Состояние фичи для клуба вместе с тем, ЧЕМ оно решено: «не куплено» и «не выкачено» —
 * разные ответы клиенту, и панель обязана их различать.
 *
 * Контракт: Platform/Features/FeatureContracts.cs
 */
export interface OrganizationFeatureStateDto {
  featureKey: string;
  name: string;
  description: string;
  isEnabled: boolean;
  decisionLevel: string;
  overrideValue: boolean | null;
  overrideReason: string | null;
  overrideSetAtUtc: IsoDateTime | null;
  planValue: boolean | null;
  defaultValue: boolean;
}

/** Контракт: Platform/Health/OrganizationHealthDto.cs */
export interface OrganizationHealthDto {
  organizationId: Guid;
  status: string;
  branchCount: number;
  deviceCount: number;
  activeStaffUserCount: number;
  latestStaffSignInAtUtc: IsoDateTime | null;
  latestMigration: string | null;
  recentErrorCount: number;
  recentErrors: OrganizationHealthErrorDto[];
}

/** Контракт: Platform/Health/OrganizationHealthErrorDto.cs */
export interface OrganizationHealthErrorDto {
  createdAtUtc: IsoDateTime;
  source: string;
  action: string;
  outcome: string;
}

/** Контракт: Platform/Organizations/OrganizationLimitsDto.cs */
export interface OrganizationLimitsDto {
  maxBranches: number | null;
  maxDevicesPerBranch: number | null;
  maxConcurrentSessions: number | null;
  maxStaffUsersPerBranch: number | null;
  /**
   * Игровых ПК на весь клуб, без деления по залам: бесплатный тариф — «до десяти ПК», сколько бы
   * залов ни было (спека тарифов клуба, §2). Консоли не считаются.
   */
  maxDevices?: number | null;
}

/**
 * Состояние ухода клуба: где он в цикле «заявка → выгрузка → стирание».
 *
 * Контракт: Platform/Organizations/OffboardingContracts.cs
 */
export interface OrganizationOffboardingDto {
  organizationId: Guid;
  slug: string;
  status: string;
  purgeEligibleAtUtc: IsoDateTime | null;
  purgedAtUtc: IsoDateTime | null;
  canPurge: boolean;
}

/** Контракт: Identity/AccountActivation/OrganizationOwnerAccountActivationResult.cs */
export interface OrganizationOwnerAccountActivationResult {
  organizationId: Guid;
  branchId: Guid;
  nextStep: string;
}

/** Контракт: Identity/AccountActivation/OrganizationOwnerInviteDto.cs */
export interface OrganizationOwnerInviteDto {
  organizationOwnerInviteId: Guid;
  organizationId: Guid;
  branchId: Guid;
  code: string;
  status: string;
  ownerUserName: string | null;
  ownerDisplayName: string | null;
  expiresAtUtc: IsoDateTime;
  acceptedAtUtc: IsoDateTime | null;
  revokedAtUtc: IsoDateTime | null;
  revokedReason: string | null;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Identity/AccountActivation/OrganizationOwnerInviteSummaryDto.cs */
export interface OrganizationOwnerInviteSummaryDto {
  organizationOwnerInviteId: Guid;
  organizationId: Guid;
  branchId: Guid;
  codeSuffix: string;
  status: string;
  ownerUserName: string | null;
  ownerDisplayName: string | null;
  hasEmail: boolean;
  expiresAtUtc: IsoDateTime;
  acceptedAtUtc: IsoDateTime | null;
  revokedAtUtc: IsoDateTime | null;
  revokedReason: string | null;
  createdAtUtc: IsoDateTime;
}

/**
 * Сводка по программе «Приведи клуб» (ClubReferrals, спека тарифов клуба) для карточки клуба в
 * Platform Control. Раньше поддержке нечем было ответить на жалобу «обещали месяц за друга» —
 * OrganizationDetailDto не нёс ни своего кода клуба, ни того, кто его привёл, ни
 * списка приведённых.
 * <param name="Code">
 * Свой код клуба. Сервер выдаёт его лениво при первом обращении к тарифу (см. ClubReferrals.
 * EnsureCodeAsync) — до этого момента null, а не пустая строка.
 * </param>
 * <param name="ReferredByOrganizationId">Кто привёл этот клуб, если он пришёл по чужому коду.</param>
 * <param name="ReferredByOrganizationName">Имя пригласившего клуба — то же условие, что и выше.</param>
 * <param name="RewardedAtUtc">
 * Когда пригласившему начислен месяц за то, что этот клуб оплатил первый счёт подписки. Null —
 * либо клуб пришёл не по коду, либо ещё не оплатил первый счёт (ClubReferrals.RewardIfFirstPaidAsync).
 * </param>
 *
 * Контракт: Platform/Organizations/OrganizationReferralDto.cs
 */
export interface OrganizationReferralDto {
  code: string | null;
  referredByOrganizationId: Guid | null;
  referredByOrganizationName: string | null;
  rewardedAtUtc: IsoDateTime | null;
  referred: ReferredOrganizationDto[];
}

/** Контракт: Platform/Billing/OrganizationSubscriptionDto.cs */
export interface OrganizationSubscriptionDto {
  organizationSubscriptionId: Guid;
  organizationId: Guid;
  planCode: string;
  status: string;
  currentPeriodStartUtc: IsoDateTime;
  currentPeriodEndUtc: IsoDateTime;
  nextInvoiceUtc: IsoDateTime | null;
  amountMinorUnits: number;
  currencyCode: string;
  billingInterval: string;
  cancelAtPeriodEnd: boolean;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  paymentGraceUntilUtc: IsoDateTime | null;
  discountPercent: number | null;
  discountAmountMinorUnits: number | null;
  discountUntilUtc: IsoDateTime | null;
  discountReason: string | null;
}

/** Контракт: Platform/Organizations/OrganizationSummaryDto.cs */
export interface OrganizationSummaryDto {
  organizationId: Guid;
  slug: string;
  name: string;
  status: string;
  planCode: string;
  subscriptionStatus: string;
  branchCount: number;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  recentErrorCount: number;
  expiringOwnerInviteCount: number;
  rolloutAttentionCount: number;
}

/** Контракт: Platform/SupportNotes/OrganizationSupportNoteDto.cs */
export interface OrganizationSupportNoteDto {
  organizationSupportNoteId: Guid;
  organizationId: Guid;
  authorPlatformAdminId: Guid;
  authorDisplayName: string;
  body: string;
  createdAtUtc: IsoDateTime;
}

/**
 * Невыданные чаевые закрытой смены: смену закрыли, а администратор денег не получил. Выдают их
 * из кассы открытой сейчас смены — отметка ставится на ту, где их заработали.
 *
 * Контракт: Tips/TipContracts.cs
 */
export interface OwedShiftTipsDto {
  shiftId: Guid;
  recipientStaffUserId: Guid;
  recipientName: string;
  openedAtUtc: IsoDateTime;
  closedAtUtc: IsoDateTime | null;
  /** Пришло за смену без возвращённых минус уже выданное. */
  owed: MoneyDto;
}

/** Контракт: News/OwnerBranchSummaryDto.cs */
export interface OwnerBranchSummaryDto {
  branchId: Guid;
  name: string;
}

/**
 * Anti-fraud §5.6: the owner's daily "watch the staff" digest — per-actor refunds, comps, manual
 * corrections / debt write-offs, and shift discrepancies for a single branch-day.
 *
 * Контракт: Reports/OwnerDailySummaryResultDto.cs
 */
export interface OwnerDailySummaryActorRowDto {
  actorStaffUserId: Guid | null;
  actorDisplayName: string;
  refundCount: number;
  refundTotalMinorUnits: number;
  compCount: number;
  compValueMinorUnits: number;
  manualCorrectionCount: number;
  manualCorrectionTotalMinorUnits: number;
  writeOffCount: number;
  writeOffTotalMinorUnits: number;
  discrepancyShiftCount: number;
  discrepancyTotalMinorUnits: number;
}

/** Контракт: Reports/OwnerDailySummaryResultDto.cs */
export interface OwnerDailySummaryResultDto {
  date: IsoDate;
  currencyCode: string;
  rows: OwnerDailySummaryActorRowDto[];
  totalRefundMinorUnits: number;
  totalCompCount: number;
  totalCompValueMinorUnits: number;
  totalManualCorrectionMinorUnits: number;
  totalWriteOffMinorUnits: number;
  totalDiscrepancyMinorUnits: number;
}

/**
 * Часы действия — минуты от полуночи по местному времени филиала; оба `null` — круглые сутки,
 * начало больше конца — окно через полночь.
 *
 * Контракт: Packages/PackageDefinitionDto.cs
 */
export interface PackageDefinitionDto {
  packageDefinitionId: Guid;
  organizationId: Guid;
  branchId: Guid;
  name: string;
  price: MoneyDto;
  includedSeconds: number;
  bonusSeconds: number;
  expiresAfterDays: number;
  isActive: boolean;
  createdAtUtc: IsoDateTime;
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/**
 * Часы действия пакета: окно местного времени филиала, минуты от полуночи. Оба `null` —
 * круглые сутки, начало больше конца — окно через полночь («ночной» пакет с 22:00 до 08:00).
 * Проверка та же, что у часов тарифа (Tariffs.TariffScheduleDto), только без дней недели.
 * Отдельным объектом по той же причине, что расписание тарифа: в запросе на изменение пропущенный
 * объект значит «не трогать», и вызывающий, не знающий про часы, их не сотрёт.
 *
 * Контракт: Packages/PackageHoursDto.cs
 */
export interface PackageHoursDto {
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/**
 * Пакет часов в прайсе клуба: предоплата, за которую час выходит дешевле поминутного тарифа.
 *
 * Контракт: Operator/PackageOptionDto.cs
 */
export interface PackageOptionDto {
  packageDefinitionId: Guid;
  name: string;
  currencyCode: string;
  priceMinorUnits: number;
  /**
   * Оплаченное и бонусное время — две величины одного: игрок покупает часы, а не два
   * отдельных счётчика, и складывать их полагается тому, кто показывает.
   */
  includedSeconds: number;
  bonusSeconds: number;
  expiresAfterDays: number;
  /**
   * Часы действия по времени клуба, минуты от полуночи. Оба пусты — круглые сутки, начало
   * больше конца — переход через полночь.
   */
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/**
 * Пауза сессии: счётчик времени встаёт, ПК запирается, место остаётся за игроком. Стоять на
 * паузе бесконечно нельзя — филиал задаёт предел, после которого сессия закрывается сама.
 *
 * Контракт: Sessions/PauseSessionRequest.cs
 */
export interface PauseSessionRequest {
  reason: string;
  idempotencyKey: string;
  expectedVersion?: number | null;
}

/** Контракт: Billing/PayDebtRequest.cs */
export interface PayDebtRequest {
  organizationId: Guid;
  amount: MoneyDto;
  reason: string;
  idempotencyKey: string;
}

/**
 * One part of a split payment: a method and the amount tendered with it.
 *
 * Контракт: Sessions/PaymentPartDto.cs
 */
export interface PaymentPartDto {
  paymentMethod: string;
  amount: MoneyDto;
}

/**
 * A finished visit that has not been reviewed yet — what the app offers to rate.
 * Оценить предлагается один раз и только пока вечер свежий в памяти.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface PendingClubReviewDto {
  sessionId: Guid;
  branchName: string;
  seatName: string;
  endedAtUtc: IsoDateTime;
}

/** Контракт: Shop/PlaceShopOrderRequest.cs */
export interface PlaceShopOrderRequest {
  lines: ShopOrderLineInput[];
  idempotencyKey: string;
}

/** Контракт: Platform/Billing/SubscriptionPlanDto.cs */
export interface PlanFeatureDto {
  featureKey: string;
  name: string;
  isIncluded: boolean;
}

/**
 * Тело отказа по лимиту тарифа. Current и Limit едят
 * клиенту, чтобы отказ читался как «филиалов 2 из 2», а не как «нельзя».
 *
 * Контракт: Platform/Organizations/PlanLimitExceededDto.cs
 */
export interface PlanLimitExceededDto {
  code: string;
  limitName: string;
  limit: number;
  current: number;
  planCode: string;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface PlatformAdminInvitationDto {
  invitationId: Guid;
  role: string;
  status: string;
  expiresAtUtc: IsoDateTime;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface PlatformAdminListItem {
  platformAdminUserId: Guid;
  userName: string;
  displayName: string;
  role: string;
  isActive: boolean;
  twoFactorEnabled: boolean;
  lastSignInAtUtc: IsoDateTime | null;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Platform/Auth/PlatformAdminRefreshTokenRequest.cs */
export interface PlatformAdminRefreshTokenRequest {
  refreshToken: string;
}

/**
 * First step of sign-in: password alone no longer issues a working session. The caller must present
 * this challenge token to one of the /auth/2fa/* routes (setup or verify) to receive the real
 * PlatformAdminSignInResponse above. The token is short-lived and opaque — it authorizes nothing
 * except those 2FA routes.
 *
 * Контракт: Platform/Auth/PlatformAdminSignInResponse.cs
 */
export interface PlatformAdminSignInChallengeResponse {
  challengeToken: string;
  expiresAtUtc: IsoDateTime;
  twoFactorConfigured: boolean;
}

/** Контракт: Platform/Auth/PlatformAdminSignInRequest.cs */
export interface PlatformAdminSignInRequest {
  userName: string;
  password: string;
}

/** Контракт: Platform/Auth/PlatformAdminSignInResponse.cs */
export interface PlatformAdminSignInResponse {
  platformAdminId: Guid;
  userName: string;
  displayName: string;
  accessToken: string;
  accessTokenExpiresAtUtc: IsoDateTime;
  refreshToken: string;
  refreshTokenExpiresAtUtc: IsoDateTime;
  roles: string[];
  permissions: string[];
}

/** Контракт: Platform/Auth/PlatformAdminSignOutRequest.cs */
export interface PlatformAdminSignOutRequest {
  refreshToken: string;
}

/** Контракт: Platform/Analytics/PlatformAnalyticsContracts.cs */
export interface PlatformAnalyticsOverviewDto {
  generatedAtUtc: IsoDateTime;
  currencyCode: string;
  months: AnalyticsMonthDto[];
  currentMrrMinorUnits: number;
  currentPayingClubs: number;
  averageRevenuePerClubMinorUnits: number;
  outstandingMinorUnits: number;
}

/**
 * Анонс глазами платформы: что написано, кому, в каком он состоянии и дошёл ли.
 *
 * Контракт: Platform/Announcements/AnnouncementContracts.cs
 */
export interface PlatformAnnouncementDto {
  announcementId: Guid;
  title: string;
  body: string;
  severity: string;
  showFromUtc: IsoDateTime;
  showUntilUtc: IsoDateTime;
  audienceKind: string;
  audiencePlanCodes: string[];
  audienceOrganizationIds: Guid[];
  status: string;
  publishedAtUtc: IsoDateTime | null;
  emailDispatched: boolean;
  readCount: number;
}

/** Контракт: Platform/Health/PlatformHealthContracts.cs */
export interface PlatformHealthOverviewDto {
  generatedAtUtc: IsoDateTime;
  jobs: JobHealthDto[];
  queues: QueueHealthDto[];
  openIncidents: IncidentDto[];
  recentFailures: QueueFailureDto[];
  /**
   * Хранилище файлов не настроено: логотипы и фото зала загрузить нельзя ни из мастера, ни из
   * панели. Видно здесь, а не при первой попытке загрузки — иначе об этом узнаёт клуб, а не мы.
   */
  mediaStorageConfigured?: boolean;
  /**
   * Резервный канал критических оповещений: SMS уходят только по одобренному шаблону шлюза, и
   * без него канал молчит. Пока это было видно лишь в деталях провалившегося прогона, «почта
   * умерла — придёт SMS» оставалось обещанием, которое некому было проверить.
   */
  alertSmsConfigured?: boolean;
}

/** Контракт: Media/MediaPurposeNames.cs */
export interface PlatformMediaUploadedDto {
  url: string;
}

/**
 * Сессия человека. Первые восемь полей — дословно те же, что в PlayerSignInResponse,
 * поэтому старый клиент читает этот ответ, не заметив разницы. Отличие одно и оно про модель:
 * клуба может не быть вовсе — так выглядит человек, зарегистрировавшийся дома и ещё никуда не
 * зашедший.
 *
 * Контракт: Identity/RegistrationContracts.cs
 */
export interface PlatformPersonSessionResponse {
  playerAccountId: Guid | null;
  organizationId: Guid | null;
  displayName: string;
  phoneVerified: boolean;
  accessToken: string;
  accessTokenExpiresAtUtc: IsoDateTime;
  refreshToken: string;
  refreshTokenExpiresAtUtc: IsoDateTime;
  platformPersonId: Guid;
  preferredLocale: string | null;
  /** Спрошены ли имя и язык. Показывать ли экран «как вас зовут», решает сервер. */
  profileCompleted: boolean;
}

/** Контракт: Platform/Pulse/PlatformPulseContracts.cs */
export interface PlatformPulseDto {
  generatedAtUtc: IsoDateTime;
  organizations: PulseOrganizationDto[];
}

/**
 * Роль платформы вместе с тем, что она даёт и сколько человек её носят.
 *
 * Контракт: Platform/Auth/PlatformRoleContracts.cs
 */
export interface PlatformRoleDto {
  roleName: string;
  displayName: string;
  description: string;
  isBuiltIn: boolean;
  grantsAllPermissions: boolean;
  permissions: string[];
  adminCount: number;
}

/** Контракт: Platform/Search/PlatformSearchResultDto.cs */
export interface PlatformSearchResultDto {
  kind: string;
  id: Guid;
  title: string;
  context: string;
  href: string;
}

/** Контракт: Platform/Support/PlatformSupportAccessContracts.cs */
export interface PlatformSupportAccessGrantDto {
  grantId: Guid;
  organizationId: Guid;
  reason: string;
  issuedAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  revokedAtUtc: IsoDateTime | null;
}

/** Контракт: Platform/Support/PlatformSupportAccessContracts.cs */
export interface PlatformSupportAccessGrantIssue {
  grant: PlatformSupportAccessGrantDto;
  ticket: string;
  adminUrl: string;
}

/**
 * Живой доступ в клуб, каким его видит тот, кто решает — оставить или оборвать. Отдельно от
 * PlatformSupportAccessGrantDto: чтобы понять, кого обрывать, нужно имя выдавшего (Guid ничего не
 * говорит), а чтобы понять, стоит ли, — вошёл ли он вообще. Невостребованный билет означает, что
 * внутрь никто не заходил.
 *
 * Контракт: Platform/Support/PlatformSupportAccessContracts.cs
 */
export interface PlatformSupportAccessGrantListItem {
  grantId: Guid;
  organizationId: Guid;
  reason: string;
  issuedAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  platformAdminUserId: Guid;
  platformAdminDisplayName: string;
  enteredAtUtc: IsoDateTime | null;
}

/**
 * The organization-admin shell is built around branches (it cannot render without at least one) —
 * support needs to see the same list a club's own staff would, not just the organization name.
 *
 * Контракт: Platform/Support/PlatformSupportAccessContracts.cs
 */
export interface PlatformSupportSessionBranchDto {
  branchId: Guid;
  name: string;
}

/** Контракт: Platform/Support/PlatformSupportAccessContracts.cs */
export interface PlatformSupportSessionDto {
  sessionToken: string;
  organizationId: Guid;
  organizationName: string;
  reason: string;
  expiresAtUtc: IsoDateTime;
  writableAreas: string[];
  branches: PlatformSupportSessionBranchDto[];
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface PlatformUpdatePackageDto {
  updatePackageId: Guid;
  component: string;
  version: string;
  channel: string;
  artifactUri: string;
  sha256: string;
  signature: string;
  signatureAlgorithm: string;
  sizeBytes: number;
  state: string;
  releaseNotes: string;
  createdByPlatformAdminUserId: Guid;
  createdAtUtc: IsoDateTime;
  validatedByPlatformAdminUserId: Guid | null;
  validatedAtUtc: IsoDateTime | null;
  retiredAtUtc: IsoDateTime | null;
  manifest?: UpdateManifestDto | null;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface PlatformUpdateRolloutDto {
  updateRolloutId: Guid;
  updatePackageId: Guid;
  component: string;
  version: string;
  channel: string;
  state: string;
  targetKind: string;
  organizationIds: Guid[];
  branchIds: Guid[];
  deviceIds: Guid[];
  batchPercent: number;
  reason: string;
  createdByPlatformAdminUserId: Guid;
  createdAtUtc: IsoDateTime;
  startsAtUtc: IsoDateTime;
  completedAtUtc: IsoDateTime | null;
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface PlatformUpdateRolloutProblemDeviceDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  status: string;
  installedVersion: string;
  message: string;
  updatedAtUtc: IsoDateTime;
}

/**
 * Ход раскатки: сколько ПК подходит под цели и роль, сколько из них попало в волну,
 * сколько уже ответило и чем. «Не ответили» — ПК волны без единого отчёта (выключен или без сети).
 *
 * Контракт: Platform/Updates/PlatformUpdateContracts.cs
 */
export interface PlatformUpdateRolloutProgressDto {
  updateRolloutId: Guid;
  state: string;
  batchPercent: number;
  targetDeviceCount: number;
  inBatchDeviceCount: number;
  reportedDeviceCount: number;
  notReportedDeviceCount: number;
  statuses: PlatformUpdateRolloutStatusCountDto[];
  problemDevices: PlatformUpdateRolloutProblemDeviceDto[];
}

/** Контракт: Platform/Updates/PlatformUpdateContracts.cs */
export interface PlatformUpdateRolloutStatusCountDto {
  status: string;
  deviceCount: number;
}

/** Контракт: Billing/PlayerAccountDto.cs */
export interface PlayerAccountDto {
  playerAccountId: Guid;
  organizationId: Guid;
  homeBranchId: Guid;
  displayName: string;
  phoneNumber: string | null;
  isActive: boolean;
  createdAtUtc: IsoDateTime;
  /**
   * Личность за карточкой — то, чем оператор спрашивает сеть про знакомого ему человека, не
   * диктуя его телефон в запись аудита. Null — нормальный случай: карточку завели на стойке,
   * и никакой личности за ней пока нет.
   */
  platformPersonId?: Guid | null;
  /**
   * Карточка завелась сама, первым действием игрока из приложения. Список клиентов растёт без
   * участия стойки, и это единственное, чем ей объяснить незнакомую строку.
   */
  createdFromApp?: boolean;
}

/**
 * Одно достижение: код, порог и насколько игрок к нему подошёл. Прогресс виден и до
 * получения — иначе список выглядит как набор запертых дверей без замочных скважин.
 *
 * Контракт: Players/PlayerAchievementsDto.cs
 */
export interface PlayerAchievementDto {
  code: string;
  progress: number;
  target: number;
  unlockedAtUtc: IsoDateTime | null;
}

/**
 * Игровой стаж как его видит игрок: уровень, часы за ПК и список достижений.
 * Названия достижений сюда не попадают — только коды: подписи живут в приложении, где у них
 * есть три языка. Сервер, который присылал бы «Ночной житель» строкой, говорил бы с игроком
 * на языке базы данных.
 *
 * Контракт: Players/PlayerAchievementsDto.cs
 */
export interface PlayerAchievementsDto {
  level: number;
  visitCount: number;
  playedMinutes: number;
  /** Сколько минут до следующего уровня; null — уровень последний. */
  minutesToNextLevel: number | null;
  achievements: PlayerAchievementDto[];
}

/**
 * Правила брони этого филиала для этого игрока — то, чем приложение объясняет «так решил клуб».
 * Всё посчитано сервером под конкретного человека: предоплата нужна именно ему, потолок броней
 * именно его. Ни одного поля про других игроков здесь нет и быть не должно — иначе приложение
 * одного клуба становится окном в клиентскую базу.
 * <param name="MaxActiveReservations">
 * Пусто — значит потолка нет: игрок в этом филиале уже свой.
 * </param>
 *
 * Контракт: Reservations/PlayerBookingRulesDto.cs
 */
export interface PlayerBookingRulesDto {
  branchId: Guid;
  /**
   * `auto` — клуб подтверждает сам, `manual` — заявку смотрит администратор, `off` — брони из
   * приложения не принимаются.
   */
  acceptanceMode: string;
  respondWithinMinutes: number;
  prepaymentRequired: boolean;
  activeReservations: number;
  maxActiveReservations: number | null;
  holdSeatAfterStartMinutes: number;
  /**
   * Часы работы, по местному времени клуба: вне их бронь из приложения не принимается. Пусто — клуб их
   * не заполнял.
   */
  workingHours?: BranchWorkingHoursDayDto[] | null;
  /** Смещение пояса филиала от UTC сейчас. Время брони называют и читают по часам клуба, а не телефона. */
  utcOffsetMinutes?: number | null;
}

/**
 * Ответ на просьбу прислать код: сколько он живёт и когда можно просить следующий. Общий для
 * входа-регистрации и для подтверждения номера в профиле.
 *
 * Контракт: Players/PlayerPhoneVerificationContracts.cs
 */
export interface PlayerCodeSignInStartedResponse {
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/**
 * Главный экран игрока: три числа кошелька и текущая сессия, если она идёт.
 * HeldBalance — придержанное под брони; из WalletBalance оно
 * уже вычтено, и это ответ на вопрос «а куда делись мои деньги», а не четвёртое место их хранения.
 *
 * Контракт: Players/PlayerDashboardDto.cs
 */
export interface PlayerDashboardDto {
  walletBalance: MoneyDto;
  heldBalance: MoneyDto;
  debtBalance: MoneyDto;
  activeSession: ActiveSessionDto | null;
  /** Клуб приостановлен: смотреть и закончить сессию можно, начать новое нельзя. */
  clubSuspended?: boolean;
}

/**
 * Гашение долга игроком с собственного кошелька. Сумма приходит явно, а не «весь долг»: человек
 * вправе закрыть часть, а «весь» на момент нажатия и на момент записи — это разные числа.
 *
 * Контракт: Players/PlayerDebtPaymentContracts.cs
 */
export interface PlayerDebtPaymentRequest {
  amount: MoneyDto;
  idempotencyKey: string;
}

/** Контракт: Players/PlayerOfferContracts.cs */
export interface PlayerDurationOfferDto {
  /** Сколько времени берёт игрок. */
  minutes: number;
  /** Сколько минут будет оплачено: минимум и шаг округления тарифа уже применены. */
  billableMinutes: number;
  endsAtUtc: IsoDateTime;
  amount: MoneyDto;
  balanceAfter: MoneyDto;
  affordable: boolean;
}

/**
 * «Сколько вернётся, если встать сейчас» — до нажатия. Тот же расчёт, что у самого выхода: экран
 * не обещает одну сумму, чтобы вернуть другую.
 *
 * Контракт: Players/PlayerSelfEndSessionContracts.cs
 */
export interface PlayerEndQuoteDto {
  /** Сколько минут будет списано: сыгранное за вычетом пауз, с правилами тарифа. */
  billedMinutes: number;
  refund: MoneyDto;
  packageMinutesReturned: number;
  /** За сессию или бар не заплачено: «Закончить» не освободит место, а отправит на кассу. */
  awaitingCheckout?: boolean;
}

/**
 * Чем можно продлить идущую сессию — по тарифу, на котором она началась.
 *
 * Контракт: Players/PlayerOfferContracts.cs
 */
export interface PlayerExtendOffersDto {
  sessionId: Guid;
  balance: MoneyDto;
  options: PlayerDurationOfferDto[];
  /** Одно из PlayerOfferUnavailableReasonNames; пусто, если продлить можно. */
  unavailableReason?: PlayerOfferUnavailableReasonName | null;
  /** С какого времени этот ПК забронирован другим гостем: продления дальше нет. */
  reservedFromUtc?: IsoDateTime | null;
  utcOffsetMinutes?: number;
}

/**
 * Сохранённый вход игрока в лаунчер (docs/design/2026-12-20-player-shell-journey.md, §3). Что
 * внутри, видит только агент: сервер хранит зашифрованным и отдаёт только ПК, на котором этот
 * игрок сейчас сидит в своей сессии.
 *
 * Контракт: Players/LauncherSignInContracts.cs
 */
export interface PlayerLauncherSignInDto {
  /** Одно из LauncherSignInNames. */
  launcher: LauncherSignInName;
  capturedAtUtc: IsoDateTime;
  /** Клуб, где вход сохранён в последний раз. */
  capturedAtClubName: string | null;
}

/**
 * Строка выписки глазами игрока: что случилось с его деньгами и когда.
 * Не то же самое, что LedgerEntryDto у стойки, и не должно им быть: там есть
 * табельный номер проведшего сотрудника и служебная причина вида
 * `reservation_hold:{guid}`. Оператору это нужно — он разбирает спор; игроку это чужая
 * внутренняя кухня, которой в его выписке взяться неоткуда.
 * <param name="EntryType">
 * Что произошло, кодом из LedgerEntryTypeNames. Приложение называет его словами на
 * языке человека — текст с сервера был бы на языке сервера.
 * </param>
 * <param name="QuantitySeconds">
 * Сколько времени принесла или забрала запись: у пакетов и бонусных часов деньги — не вся правда.
 * Ноль у обычных денежных строк.
 * </param>
 * <param name="ReceiptSessionId">
 * Визит, чеком которого объясняется эта строка. Пусто, когда объяснять нечем: у записи нет
 * сессии или по сессии не выбит чек. Без него «Списание за игру −45 с.» — тупик: сумма есть,
 * а из чего она сложилась, видно только в другой вкладке и только по времени на глаз.
 * </param>
 * <param name="HoldReleaseCause">
 * Почему вернулись деньги, придержанные под бронь, — только у строки, которая снимает такое
 * удержание: `seated` (бронь началась, дальше считает сессия), `cancelled`,
 * `rejected`, `request_expired`, `no_show`, `moved`. Без повода строка
 * читалась бы «Отмена операции +15 с.» — и человек не знал бы, что именно отменили.
 * </param>
 * <param name="WalletBalanceAfter">
 * Сколько осталось на кошельке сразу после этой строки. Пусто у строк не про кошелёк — пакетное
 * и бонусное время, долг: они остаток не двигают. Сходится с балансом наверху экрана, потому что
 * удержание под бронь в выписке тоже есть — прятать его значило бы получить остаток, который не
 * складывается из видимых строк.
 * </param>
 *
 * Контракт: Players/PlayerLedgerEntryDto.cs
 */
export interface PlayerLedgerEntryDto {
  ledgerEntryId: Guid;
  entryType: string;
  amount: MoneyDto;
  quantitySeconds: number;
  createdAtUtc: IsoDateTime;
  receiptSessionId?: Guid | null;
  holdReleaseCause?: string | null;
  walletBalanceAfter?: MoneyDto | null;
}

/**
 * Кешбэк игрока: сколько накоплено и по каким правилам начисляется.
 * Кешбэк — не баллы: он приходит на кошелёк обычными деньгами, и тратится так же.
 *
 * Контракт: Loyalty/PlayerLoyaltyDto.cs
 */
export interface PlayerLoyaltyDto {
  topUpEnabled: boolean;
  topUpPercentBasisPoints: number;
  shopEnabled: boolean;
  shopPercentBasisPoints: number;
  sessionEnabled: boolean;
  sessionPercentBasisPoints: number;
  totalEarned: MoneyDto;
  recent: CashbackEntryDto[];
}

/**
 * Новость или акция клуба.
 *
 * Контракт: News/PlayerNewsItemDto.cs
 */
export interface PlayerNewsItemDto {
  id: Guid;
  title: string;
  body: string;
  imageUrl: string | null;
  publishedAtUtc: IsoDateTime;
}

/**
 * Уведомление, каким его видит игрок в приложении.
 * Берётся из той же очереди, что и пуш: отдельного хранилища у центра уведомлений нет и не нужно —
 * текст уже отрисован и сохранён там, где сообщение ставилось в отправку. Поэтому список
 * показывает и то, что до телефона не доехало: пуш, потерянный из-за выключенных уведомлений или
 * переустановленного приложения, до сих пор было невозможно прочитать нигде.
 *
 * Контракт: Notifications/PlayerNotificationContracts.cs
 */
export interface PlayerNotificationDto {
  notificationId: Guid;
  /**
   * Служебное имя события (`player.order_ready` и подобные). Приложение по нему ставит значок —
   * показывать его человеку незачем.
   */
  templateKey: string;
  subject: string;
  body: string;
  branchId: Guid | null;
  createdAtUtc: IsoDateTime;
  isUnread: boolean;
}

/** Контракт: Notifications/PlayerNotificationContracts.cs */
export interface PlayerNotificationsDto {
  notifications: PlayerNotificationDto[];
  unreadCount: number;
}

/**
 * Купленный пакет с остатком времени.
 *
 * Контракт: Packages/PlayerPackageDto.cs
 */
export interface PlayerPackageDto {
  playerPackageId: Guid;
  packageDefinitionId: Guid;
  playerAccountId: Guid;
  name: string;
  purchasedPrice: MoneyDto;
  includedSeconds: number;
  bonusSeconds: number;
  remainingIncludedSeconds: number;
  remainingBonusSeconds: number;
  purchasedAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime | null;
  /** Часы действия из прайса клуба (см. PackageHours), по ним же сервер и отказывает. Оба пусты — круглые сутки. */
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
  /** Действует ли пакет в эту минуту. Пусто: не спрашивали. */
  appliesNow?: boolean | null;
  /** Пакет вернули: деньги отданы, часы погашены. Срок такого пакета — момент возврата. */
  refunded?: boolean;
}

/** Контракт: Players/PlayerOfferContracts.cs */
export interface PlayerPackageOfferDto {
  playerPackageId: Guid;
  name: string;
  remainingMinutes: number;
  expiresAtUtc: IsoDateTime | null;
  /**
   * Сколько минут пакетом можно оплатить прямо сейчас: меньше остатка, когда скоро конец его
   * часов, и ноль вне их. Клиент часы пакета не знает и не считает.
   */
  usableMinutes: number;
}

/** Контракт: Players/PlayerPhoneVerificationContracts.cs */
export interface PlayerPhoneVerificationStartedResponse {
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/**
 * Профиль игрока: как его зовут, чем он подписан и что он разрешил присылать.
 * HomeBranchId is what lets the app ask for the club's price list at all: the catalog endpoints are
 * per-branch, and until now the player had no way to learn which branch the account belongs to —
 * the server resolved it silently on every write. The name comes along so the app can say where it
 * is booking without a second round-trip.
 *
 * Контракт: Players/PlayerProfileDto.cs
 */
export interface PlayerProfileDto {
  playerAccountId: Guid;
  displayName: string;
  phoneNumber: string | null;
  phoneVerified: boolean;
  /** Пусто — игрок не выбирал язык, и письма идут на языке клуба. */
  preferredLocale: string | null;
  marketingOptIn: boolean;
  homeBranchId?: Guid | null;
  homeBranchName?: string | null;
}

/**
 * Покупка в баре: когда, что и на сколько.
 *
 * Контракт: Players/PlayerPurchaseDto.cs
 */
export interface PlayerPurchaseDto {
  posSaleId: Guid;
  createdAtUtc: IsoDateTime;
  totalMinorUnits: number;
  currencyCode: string;
  lines: PlayerPurchaseLineDto[];
}

/**
 * Строка покупки: что, сколько и на какую сумму.
 *
 * Контракт: Players/PlayerPurchaseLineDto.cs
 */
export interface PlayerPurchaseLineDto {
  productName: string;
  quantity: number;
  unitPriceMinorUnits: number;
  lineTotalMinorUnits: number;
}

/**
 * Экран «Приведи друга» глазами игрока: свой код, условия и что уже вышло.
 * Суммы и условия приходят с сервера, а не зашиты в приложение: их назначает клуб, и каждый
 * назначает свои.
 *
 * Контракт: Loyalty/ReferralContracts.cs
 */
export interface PlayerReferralDto {
  /** Клуб платит за приглашения. false — экран честно говорит, что программы нет. */
  enabled: boolean;
  code: string | null;
  referrerBonusMinorUnits: number;
  inviteeBonusMinorUnits: number;
  minimumTopUpMinorUnits: number;
  currencyCode: string;
  invitedCount: number;
  rewardedCount: number;
  earnedMinorUnits: number;
  /** Игрок сам пришёл по чужому коду — второй раз назвать код нельзя. */
  hasClaimedCode: boolean;
  /** Назвать код ещё можно: приглашение не использовано и окно не закрылось. */
  canClaimCode: boolean;
}

/** Контракт: Players/PlayerRefreshRequest.cs */
export interface PlayerRefreshRequest {
  refreshToken: string;
}

/**
 * Единственный факт, который сеть сообщает клубу о незнакомом госте: можно ли ему доверять.
 * Полей ровно четыре, и это граница приватности, а не текущая версия модели. Ни названия чужих
 * клубов, ни даты визитов, ни суммы, ни филиалы, ни тарифы сюда не добавляются: «скрыто в UI» —
 * не защита, операторское приложение ходит в тот же API, что и curl. Состав закреплён
 * рефлексивным тестом, чтобы пятое поле не появилось «на минутку».
 * <param name="NetworkVisits">Завершённых визитов во всей сети — точное число из суточного снимка.</param>
 * <param name="NetworkNoShows">Броней, на которые человек не приехал, — из того же снимка.</param>
 * <param name="NetworkBanned">Закрыт ли человеку вход в сеть решением платформы. Читается вживую: запрет не ждёт суток.</param>
 * <param name="CalculatedAtUtc">На какой момент посчитан снимок. Значение общее для всей сети, а не личное: по личному времени пересчёта можно было бы вычислить, когда человек играл.</param>
 *
 * Контракт: Players/PlayerReputationDto.cs
 */
export interface PlayerReputationDto {
  networkVisits: number;
  networkNoShows: number;
  networkBanned: boolean;
  calculatedAtUtc: IsoDateTime;
}

/**
 * Спрос репутации по точному номеру. Номер едет телом, а не в адресе: адреса оседают в логах
 * прокси и в истории браузера, а это чужой телефон.
 *
 * Контракт: Players/PlayerReputationDto.cs
 */
export interface PlayerReputationLookupRequest {
  phoneNumber: string;
}

/**
 * Player-facing reservation view — no staff-only fields (no CustomerName separate from
 * context, no CreatedByStaffUserId, no UpdatedBy, no ZoneName leak).
 * The tariff and the estimated cost are the player's own choice priced by the server: the app must
 * never re-derive the amount from the price list, because the minimum-billable and rounding rules
 * live in billing and would drift the moment either side changed.
 *
 * Контракт: Reservations/PlayerReservationDto.cs
 */
export interface PlayerReservationDto {
  reservationId: Guid;
  seatId: Guid | null;
  /** Пусто — клуб ещё не назначил конкретное место. */
  seatName: string | null;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  /**
   * Отменить можно то, что ещё не состоялось: `pending` и `confirmed`. Отменённую или уже
   * отыгранную бронь трогать нечего — кнопка там только сбивает с толку. Одно из ReservationStateNames.
   */
  state: ReservationStateName;
  note: string | null;
  tariffVersionId?: Guid | null;
  /**
   * Название выбранного тарифа и стоимость, посчитанная сервером при брони. Пусто — бронь
   * завели на стойке, там же её и посчитают.
   */
  tariffName?: string | null;
  estimatedCostMinorUnits?: number | null;
  currencyCode?: string | null;
  /**
   * Бронь на компанию: у всех мест группы он общий. Без него приложение показало бы компанию из
   * четырёх человек четырьмя одинаковыми строками, между которыми не видно разницы.
   */
  reservationGroupId?: Guid | null;
  /**
   * Докуда клуб обещал ответить на заявку — по нему в приложении идёт обратный отсчёт. У
   * подтверждённой брони его нет: отвечать больше не на что.
   */
  respondByUtc?: IsoDateTime | null;
  /**
   * Почему клуб отказал. Код — чтобы приложение сказало это на языке игрока; слова — то, что
   * администратор добавил от себя. Без них отказ снова стал бы молчаливым исчезновением брони.
   */
  rejectReasonCode?: string | null;
  rejectReasonNote?: string | null;
  /** Зал брони: часы работы у залов разные, и перенос сверяется с часами именно этого. */
  branchId?: Guid | null;
  /**
   * Гость отыграл по этой брони: её сессия кончилась, а у отмеченного без сессии вышло время.
   * Состояние остаётся `seated`: старые приложения не знают другого слова.
   */
  played?: boolean;
}

/**
 * Что получилось из групповой брони: сама группа и её брони. Отдельного состояния у группы нет —
 * оно складывается из состояний броней, а дублировать его значит однажды разойтись с ними.
 *
 * Контракт: Reservations/CreatePlayerReservationGroupRequest.cs
 */
export interface PlayerReservationGroupDto {
  reservationGroupId: Guid;
  reservations: PlayerReservationDto[];
  /**
   * Сумма по всей компании — она же замороженная. Пусто — бронь без тарифа, её посчитают
   * на стойке.
   */
  totalEstimatedCostMinorUnits: number | null;
  currencyCode: string | null;
}

/** Контракт: Operator/PlayerSearchResultDto.cs */
export interface PlayerSearchResultDto {
  playerAccountId: Guid;
  displayName: string;
  phoneNumber: string | null;
  walletBalanceMinorUnits: number;
  debtBalanceMinorUnits: number;
  activePackageCount: number;
  isActive: boolean;
  createdAtUtc: IsoDateTime;
  lastActivityAtUtc: IsoDateTime | null;
  activePackageName: string | null;
  activePackageRemainingMinutes: number;
  /**
   * См. Billing.PlayerAccountDto: те же два ответа на «кто это и откуда он взялся»,
   * потому что в списке клиентов они нужны раньше, чем в карточке.
   */
  platformPersonId?: Guid | null;
  createdFromApp?: boolean;
  /**
   * День рождения, если гость ввёл его в приложении (по желанию): стойка поздравит, а игры с
   * возрастом проверит глазами.
   */
  birthDate?: IsoDate | null;
  /**
   * Имя из аккаунта AFK4 у подшитой карточки. Главным остаётся клубное DisplayName: стойка
   * записала гостя так, как его узнаёт; это имя едет рядом, мелко. Null у карточки без личности.
   */
  accountDisplayName?: string | null;
}

/**
 * Место в зале глазами игрока: как называется, где стоит и свободно ли.
 * Идентификатора устройства здесь больше нет: сессия начинается кодом с монитора, а не выбором из
 * списка. Список остался витриной — «есть ли вообще куда сесть», — и занятое место в нём тоже
 * нужно: «PC-07 занят» это ответ, а исчезнувшее место выглядит сбоем приложения.
 *
 * Контракт: Players/PlayerSeatDto.cs
 */
export interface PlayerSeatDto {
  seatId: Guid;
  seatName: string;
  zoneName: string;
  isAvailable: boolean;
  /**
   * Почему занято: "session" — за ним играют, "reservation" — забронировано на ближайшее время,
   * "offline" — компьютер не на связи. null, когда место свободно.
   */
  unavailableReason: string | null;
}

/**
 * Игрок сам заканчивает свою сессию и освобождает место.
 *
 * Контракт: Players/PlayerSelfEndSessionContracts.cs
 */
export interface PlayerSelfEndSessionRequest {
  idempotencyKey: string;
}

/**
 * Чем закончился ранний выход. Возврат показывается игроку явно: «я встал раньше» и «мне
 * вернули столько-то» — это одно событие, и узнавать вторую половину из истории кошелька
 * человек не должен.
 * <param name="BilledMinutes">
 * Сколько минут списано. Это не фактические минуты, а тарифицируемые: минимальная
 * длительность и шаг округления тарифа уже применены, ровно как у стойки.
 * </param>
 *
 * Контракт: Players/PlayerSelfEndSessionContracts.cs
 */
export interface PlayerSelfEndSessionResponse {
  billedMinutes: number;
  /** Сколько вернулось на кошелёк. Ноль — значит время было отыграно полностью. */
  refunded: MoneyDto;
  /** Сколько минут вернулось в пакет — у сессии, начатой по пакету. */
  packageMinutesReturned?: number;
  /** За сессию или бар не заплачено: она не закрылась, а ждёт расчёта на кассе. */
  awaitingCheckout?: boolean;
}

/** Контракт: Players/PlayerSelfExtendRequest.cs */
export interface PlayerSelfExtendRequest {
  additionalMinutes: number;
  idempotencyKey: string;
}

/**
 * Человек садится сам — назвав код с монитора той машины, перед которой стоит.
 * Раньше здесь был идентификатор устройства, и приложение брало его из списка мест. Это значило,
 * что занять свободный ПК можно было не приходя в клуб: сервер видел «игрок назвал устройство» и
 * доказательства присутствия не имел никакого. Код видно только с экрана — он и есть
 * доказательство, и живёт минуты, чтобы снятая на телефон цифра никому не пригодилась.
 * Оболочка ПК кода не шлёт: её токен привязан к машине и сам доказывает, где человек сидит
 * (спека оболочки, §5.3). Код ей и не годится — вход по QR его гасит.
 *
 * Контракт: Players/PlayerSelfStartRequest.cs
 */
export interface PlayerSelfStartRequest {
  /** Код с монитора; пусто — только с токеном, привязанным к ПК. */
  seatingCode: string;
  tariffRuleVersionId: string;
  durationMinutes: number;
  idempotencyKey: string;
  /**
   * Сесть по своему пакету: минуты списываются из пакета, а не с кошелька. Тариф при этом не
   * нужен — у пакета своя цена, уже заплаченная; минуты — сколько взять из остатка.
   */
  playerPackageId?: Guid | null;
}

/**
 * «Мои настройки» игрока: живут у аккаунта AFK4 и применяются на любом ПК любого клуба сети
 * (docs/design/2026-12-20-player-shell-journey.md, §2). Пустое поле — «как у клуба»: оболочка его
 * не трогает. Когда игрок уходит, хост возвращает каждую тронутую настройку к той, что была до входа.
 *
 * Контракт: Players/PlayerShellPreferencesContracts.cs
 */
export interface PlayerShellPreferencesDto {
  /** Скорость указателя Windows, 1–20 (10 — середина). Пусто — как у клуба. */
  mouseSpeed: number | null;
  /** «Повышенная точность установки указателя» (ускорение мыши). Игроки в шутеры обычно выключают. */
  mouseAcceleration: boolean | null;
  /** Левша: основная кнопка — правая. */
  mouseSwapButtons: boolean | null;
  /** Скорость двойного щелчка, мс (200–900). */
  doubleClickMs: number | null;
  /** Громкость в начале сессии, 0–100. */
  volume: number | null;
  micMuted: boolean | null;
  /** Раскладка в начале сессии — одно из ShellKeyboardLayoutNames. */
  keyboardLayout: ShellKeyboardLayoutName | null;
  /** Язык оболочки — ru, en, tg. */
  locale: string | null;
  /** Избранные игры: CatalogGameId игры из каталога (в любом клубе одна и та же) или AppId своей игры клуба. */
  favoriteGames: string[];
  /** Последние запущенные, новые первыми, те же ключи. */
  recentGames: string[];
  /**
   * Игрок согласился, чтобы его вход в лаунчеры (Steam) хранился зашифрованным за аккаунтом и
   * возвращался на ПК клубов после его входа. Выключение стирает всё сохранённое сразу.
   */
  rememberLauncherSignIns: boolean;
  updatedAtUtc: IsoDateTime | null;
}

/** Контракт: Shell/PlayerShellStateDto.cs */
export interface PlayerShellStateDto {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  state: string;
  sessionId: Guid | null;
  leaseExpiresAtUtc: IsoDateTime | null;
  remainingSeconds: number | null;
  isOnline: boolean;
  isGraceMode: boolean;
  warningThresholdSeconds: number;
  message: string;
  launcherApps: LauncherAppDto[];
  locale?: string;
  warningKind?: string;
  branding?: ShellBrandingDto | null;
  /**
   * Код с этого монитора: человек набирает его в приложении и садится именно за эту машину.
   * Пусто, когда за ПК уже играют или связи с сервером нет — показать старый код значит
   * позвать человека к машине, которую сервер ему не отдаст.
   */
  seatingCode?: string | null;
  /** Когда код сменится: оболочка показывает, сколько ему осталось, а просроченный не рисует. */
  seatingCodeExpiresAtUtc?: IsoDateTime | null;
  /**
   * Время платформы в момент, когда агент собрал это состояние. Срок аренды — тоже время
   * платформы, а часы ПК могут от неё отставать: поправку хост считает по этому полю.
   */
  observedAtUtc?: IsoDateTime | null;
  /** Когда агент в последний раз достучался до платформы. Пусто — ни разу с запуска службы. */
  lastContactUtc?: IsoDateTime | null;
  /** Адрес платформы из настроек агента: хосту больше не нужно угадывать, куда ходить. */
  apiBaseUrl?: string | null;
  /** Место этого ПК — «ПК 07»: первое, что читается на экране, и видно от стойки. */
  seatLabel?: string | null;
  /** Зона места — «Общий зал». */
  zoneName?: string | null;
  /**
   * Чья сессия идёт: none, guest или player. Вошедшему не владельцу экран говорит «эта сессия
   * не ваша» и ничего не открывает.
   */
  sessionOwnerKind?: string | null;
  /** Счёт владельца сессии — только у player. */
  sessionOwnerPlayerAccountId?: Guid | null;
  /** Права организации по тарифу: без player_shop нет вкладки «Бар», без loyalty — кэшбека. */
  features?: string[] | null;
  /**
   * Обслуживание: с какого момента и кто его включил — для полосы «Включено из Панели AFK4.NET
   * в 14:05 · Шерзод». Пусто вне обслуживания; имя пусто, если его включила поддержка без имени.
   */
  maintenanceSinceUtc?: IsoDateTime | null;
  maintenanceByName?: string | null;
  /**
   * Окна, которые хост закрывает, едва они появятся (профиль защиты, §6.3). Служба в сессии 0
   * окон игрока не видит, поэтому правила едут хосту. В обслуживании список пуст.
   */
  blockedWindows?: BlockedWindowRuleDto[] | null;
  /** Правила клуба из настроек ПК: кнопка на экране свободного ПК их открывает. */
  clubRules?: string | null;
  /**
   * Свободный ПК выключится от простоя в это время: экран показывает отсчёт, движение мыши его
   * отменяет. null — выключение не назначено.
   */
  idleShutdownAtUtc?: IsoDateTime | null;
  /** Витрина свободного ПК: карточки клуба с картинками из кэша ПК. Пусто — оформление клуба. */
  showcase?: ShowcaseCardDto[] | null;
  /**
   * Когда идущая сессия началась и когда кончится — отсчёт «Осталось» идёт от конца сессии, а не
   * от срока аренды. Конца нет у открытого счёта: экран показывает, сколько уже идёт.
   */
  sessionStartedAtUtc?: IsoDateTime | null;
  sessionEndsAtUtc?: IsoDateTime | null;
  /**
   * Что игрок запустил из библиотеки в этой сессии и что ещё работает: панель «Мои приложения».
   * Только запущенное им самим — системные процессы, оболочка и агент сюда не попадают.
   */
  launchedApps?: LaunchedAppDto[] | null;
  /**
   * Заперт, хотя на ПК есть чужая сессия (DeviceLiveSessionHoldNames): пауза или блокировка
   * администратора. Экран пишет, что ПК занят, а не зовёт сесть. null — обычный свободный ПК.
   */
  holdKind?: DeviceLiveSessionHoldName | null;
  /** Какие «Мои настройки» клуб разрешает применять (PlayerSettingNames). null — все. */
  playerSettings?: string[] | null;
  /**
   * Входы в какие лаунчеры клуб помнит за аккаунтом (LauncherSignInNames): оболочка предлагает
   * игроку согласие только на них. Пусто — клуб не помнит ничего, и переключателя нет.
   */
  keepLauncherSignIns?: string[] | null;
  /** Вход в лаунчеры этого игрока возвращён на ПК в начале сессии: «Steam уже вошёл». */
  restoredLauncherSignIns?: string[] | null;
}

/**
 * Заявка на вход и что с ней стало: приложение показывает «Вы вошли на ПК 07».
 *
 * Контракт: Players/PlayerSignInClaimContracts.cs
 */
export interface PlayerSignInClaimDto {
  claimId: Guid;
  /** Одно из PlayerSignInClaimStatusNames. */
  status: PlayerSignInClaimStatusName;
  expiresAtUtc: IsoDateTime;
  /** Имя места: «ПК 07». Пусто, если ПК не привязан к месту. */
  seatLabel: string | null;
}

/**
 * ПК должен забрать заявку на вход: человек отсканировал QR с его монитора. Приходит в группу
 * устройства по SignalR и, на случай обрыва, в ответе на сердцебиение.
 *
 * Контракт: Devices/PlayerSignInClaimDeviceContracts.cs
 */
export interface PlayerSignInClaimedDto {
  claimId: Guid;
  expiresAtUtc: IsoDateTime;
}

/**
 * Самопосадка за игровой ПК: клуб, номер и сетевой PIN. Поле называется `Password` с тех
 * времён, когда PIN был клубным паролем, — переименование сломало бы установленные в поле
 * оболочки ради одного слова.
 * <param name="BranchId">
 * Филиал, у ПК которого стоит человек. Нужен ровно в одном случае: клуб с несколькими филиалами,
 * а счёта у человека в нём ещё нет — гадать филиал за него нельзя, в отчётах это выглядело бы как
 * два разных гостя. Клиенты, которые филиала не называют, работают как работали.
 * </param>
 *
 * Контракт: Players/PlayerSignInRequest.cs
 */
export interface PlayerSignInRequest {
  organizationId: Guid;
  phoneNumber: string;
  password: string;
  branchId?: Guid | null;
}

/** Контракт: Players/PlayerSignInResponse.cs */
export interface PlayerSignInResponse {
  playerAccountId: Guid;
  organizationId: Guid;
  displayName: string;
  phoneVerified: boolean;
  accessToken: string;
  accessTokenExpiresAtUtc: IsoDateTime;
  refreshToken: string;
  refreshTokenExpiresAtUtc: IsoDateTime;
}

/** Контракт: Players/PlayerSignOutRequest.cs */
export interface PlayerSignOutRequest {
  refreshToken: string;
}

/**
 * Итоги справочника клиентов по всем подходящим под запрос, а не по открытой странице: шапка
 * «На балансах / Долги» и счётчики отборов. Деньги — сумма положительных остатков по клиентам:
 * минус у одного не гасит плюс у другого.
 *
 * Контракт: Operator/PlayersSummaryDto.cs
 */
export interface PlayersSummaryDto {
  totalCount: number;
  debtorCount: number;
  inactiveCount: number;
  walletTotalMinorUnits: number;
  debtTotalMinorUnits: number;
}

/**
 * Что можно купить, сев за этот ПК, — одним запросом, с готовыми суммами (спека оболочки,
 * §5.5). Клиент цену не считает: суммы считает тот же расчёт, что и списание, иначе экран
 * однажды пообещал бы одну цифру, а касса списала бы другую.
 *
 * Контракт: Players/PlayerOfferContracts.cs
 */
export interface PlayerStartOffersDto {
  seatLabel: string | null;
  zoneName: string | null;
  /** Часовой пояс клуба (IANA): «до скольки» показывается по времени клуба, а не телефона. */
  timeZone: string;
  balance: MoneyDto;
  tariffs: PlayerTariffOfferDto[];
  packages: PlayerPackageOfferDto[];
  /** С какого времени этот ПК забронирован другим гостем: времени длиннее в вариантах нет. */
  reservedFromUtc?: IsoDateTime | null;
  /** Начало своей брони, по которой игрок сейчас садится: придержанное под неё уже входит в Balance. */
  ownReservationStartsAtUtc?: IsoDateTime | null;
  /** Смещение клуба от UTC: по нему приложение называет время броней часами зала. */
  utcOffsetMinutes?: number;
}

/** Контракт: Players/PlayerOfferContracts.cs */
export interface PlayerTariffOfferDto {
  tariffVersionId: Guid;
  /** То, что передаётся в старт как TariffRuleVersionId. */
  tariffRuleVersionId: string;
  name: string;
  pricePerHour: MoneyDto;
  appliesNow: boolean;
  /** Когда тариф откроется, если сейчас он не действует; вариантов у такого тарифа нет. */
  startsAtUtc: IsoDateTime | null;
  options: PlayerDurationOfferDto[];
}

/**
 * Можно ли оставить чаевые за этот визит — и сколько.
 *
 * Контракт: Tips/TipContracts.cs
 */
export interface PlayerTipOfferDto {
  available: boolean;
  /** Одно из TipUnavailableReasonNames; пусто, если можно. */
  unavailableReason: TipUnavailableReasonName | null;
  presets: MoneyDto[];
  balance: MoneyDto;
  /** Имя администратора смены — первое слово: «Чаевые Шерзоду». */
  recipientName: string | null;
  /** Чаевые, уже оставленные за этот визит. */
  given: MoneyDto | null;
}

/** Контракт: Tips/TipContracts.cs */
export interface PlayerTipRequest {
  amount: MoneyDto;
  idempotencyKey: string;
}

/** Контракт: Tips/TipContracts.cs */
export interface PlayerTipResponse {
  amount: MoneyDto;
  balanceAfter: MoneyDto;
  recipientName: string | null;
}

/**
 * Заявка на пополнение кошелька: игрок просит зачислить сумму, клуб подтверждает.
 *
 * Контракт: Players/PlayerTopUpIntentDto.cs
 */
export interface PlayerTopUpIntentDto {
  paymentIntentId: Guid;
  amountMinorUnits: number;
  currencyCode: string;
  /**
   * Одно из PaymentIntentStateNames. Клиент обязан понимать все: незнакомое состояние нельзя
   * показывать как «ждём».
   */
  state: PaymentIntentStateName;
  purpose: string;
  /** Одно из TopUpMethodNames. */
  method: TopUpMethodName;
  createdAtUtc: IsoDateTime;
  fulfilledAtUtc: IsoDateTime | null;
  isExpired: boolean;
  /** Страница оплаты в браузере — запасной путь для телефона без приложения банка. */
  payUrl?: string | null;
  comment?: string | null;
  gatewayExpiresAtUtc?: IsoDateTime | null;
  qr?: string | null;
  /** Ссылка, открывающая приложение банка. Пусто, если платят на стойке или банк её не дал. */
  deepLink?: string | null;
}

/**
 * Player requests a wallet top-up.
 * CurrencyCode defaults to "TJS" when null or blank.
 * Method — TopUpMethodNames.Counter или TopUpMethodNames.Eskhata; null/blank → Counter (operator-confirmed at the desk).
 * BranchId — филиал, в который человек придёт. Он нужен только в первом действии в клубе, где
 * счёта ещё нет: у сети с несколькими филиалами сервер не гадает, куда записать счёт. Поле
 * необязательное — клуб с одним филиалом называть нечего, а у человека со счётом филиал уже
 * известен, и присланный не переписывает его.
 * IdempotencyKey — ключ одной попытки. Необязателен: установленные приложения его не шлют, и
 * без него всё работает как раньше. С ним повтор после обрыва находит уже созданное, а не
 * создаёт второе.
 *
 * Контракт: Players/PlayerTopUpIntentRequest.cs
 */
export interface PlayerTopUpIntentRequest {
  amountMinorUnits: number;
  currencyCode: string | null;
  method?: string | null;
  branchId?: Guid | null;
  idempotencyKey?: string | null;
}

/**
 * Чем клуб принимает деньги прямо сейчас. Стойка — всегда: это наличные в кассе. Онлайн держится
 * на двух вещах сразу — тариф платформы разрешает и у клуба заведён мерчант банка, — и приложение
 * обязано узнать это до того, как предложит человеку кнопку.
 *
 * Контракт: Players/PlayerTopUpIntentDto.cs
 */
export interface PlayerTopUpMethodsDto {
  counter: boolean;
  online: boolean;
}

/**
 * Событие клуба — турнир, ночь игры, чемпионат зала — глазами игрока: только то, по чему решают,
 * идти ли. Черновиков здесь не бывает, а вместо списка участников — сколько мест осталось и
 * записан ли он сам.
 *
 * Контракт: Tournaments/TournamentDtos.cs
 */
export interface PlayerTournamentDto {
  tournamentId: Guid;
  branchId: Guid;
  branchName: string;
  title: string;
  description: string;
  /** Игра словами клуба («Dota 2», «FIFA»). Пусто — клуб не уточнил. */
  discipline: string;
  startsAtUtc: IsoDateTime;
  /**
   * Взнос за участие. 0 — бесплатно, и это обычный случай для вечера, которым клуб просто
   * заполняет будний день.
   */
  entryFee: MoneyDto;
  /** Сколько человек берут. 0 — без ограничения. */
  capacity: number;
  registeredCount: number;
  isRegistered: boolean;
  /** Одно из TournamentStateNames. */
  state: TournamentStateName;
  /** Почему клуб отменил. Пусто, пока событие в силе. */
  cancelReason: string;
}

/**
 * Прошедший визит: где сидел, сколько пробыл и на сколько наиграл.
 *
 * Контракт: Players/PlayerVisitDto.cs
 */
export interface PlayerVisitDto {
  sessionId: Guid;
  seatId: Guid;
  seatName: string;
  startedAtUtc: IsoDateTime;
  /** Пусто — визит ещё не закрыт. */
  endedAtUtc: IsoDateTime | null;
  timeChargeMinorUnits: number;
  posTotalMinorUnits: number;
  grandTotalMinorUnits: number;
  currencyCode: string;
  hasReceipt: boolean;
  /** Сидели по пакету: время оплачено заранее, и ноль в сумме значит не «бесплатно». */
  byPackage?: boolean;
}

/**
 * Чек визита: время, покупки и итог.
 *
 * Контракт: Players/PlayerVisitReceiptDto.cs
 */
export interface PlayerVisitReceiptDto {
  receiptNumber: string;
  createdAtUtc: IsoDateTime;
  sessionId: Guid;
  seatName: string;
  startedAtUtc: IsoDateTime;
  endedAtUtc: IsoDateTime | null;
  timeChargeMinorUnits: number;
  posLines: PlayerPurchaseLineDto[];
  posTotalMinorUnits: number;
  grandTotalMinorUnits: number;
  currencyCode: string;
}

/** Контракт: Pos/PosProductCategoryDto.cs */
export interface PosProductCategoryDto {
  categoryId: Guid;
  organizationId: Guid;
  branchId: Guid;
  name: string;
  isActive: boolean;
  sortOrder: number;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Pos/PosProductDto.cs */
export interface PosProductDto {
  productId: Guid;
  organizationId: Guid;
  branchId: Guid;
  categoryId: Guid;
  name: string;
  sku: string;
  price: MoneyDto;
  trackStock: boolean;
  allowNegativeStock: boolean;
  isActive: boolean;
  stockOnHand: number;
  createdAtUtc: IsoDateTime;
  reorderThreshold?: number;
  availableInShell?: boolean;
  avgCostMinorUnits?: number;
  barcodes?: string[] | null;
  featuredOnPcs?: boolean;
  imageUrl?: string | null;
}

/** Контракт: Pos/PosSaleDto.cs */
export interface PosSaleDto {
  posSaleId: Guid;
  organizationId: Guid;
  branchId: Guid;
  shiftId: Guid;
  state: string;
  lines: PosSaleLineDto[];
  total: MoneyDto;
  createdByStaffUserId: Guid;
  createdAtUtc: IsoDateTime;
  paidAtUtc: IsoDateTime | null;
  refundedAtUtc: IsoDateTime | null;
  voidedAtUtc: IsoDateTime | null;
  latestReceipt?: ReceiptDto | null;
  playerAccountId?: Guid | null;
  shopOrderId?: Guid | null;
  /**
   * Чем за чек заплатили. Пусто у черновика — его ещё не оплачивали.
   * До этого поля стойка рисовала в карточке чека секцию «Оплаты», которая всегда оставалась
   * пустой: она читала поле, которого в контракте не было. Строки оплат в базе лежали всё это
   * время — их просто не клали в ответ.
   */
  payments?: PaymentPartDto[] | null;
}

/** Контракт: Pos/PosSaleLineDto.cs */
export interface PosSaleLineDto {
  productId: Guid;
  productName: string;
  quantity: number;
  unitPrice: MoneyDto;
  lineTotal: MoneyDto;
}

/** Контракт: Inventory/ProductBarcodeDto.cs */
export interface ProductBarcodeDto {
  barcodeId: Guid;
  productId: Guid;
  code: string;
  isPrimary: boolean;
}

/**
 * Строка отчёта: пункт, исход (ProtectionItemStatusNames) и подробность для разбора.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface ProtectionItemReportDto {
  /** Одно из ProtectionItemNames. */
  item: ProtectionItemName;
  /** Одно из ProtectionItemStatusNames. */
  status: ProtectionItemStatusName;
  detail: string | null;
}

/**
 * Профиль защиты ПК филиала (спека оболочки, §6.3): что агент запрещает на игровом ПК. Версия
 * растёт с каждым сохранением и едет в сердцебиении — по её смене агент перечитывает профиль.
 * Версия 0 — клуб профиль не сохранял: действуют умолчания (ProtectionProfileDefaults.Initial)
 * и постоянная основа киоска.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface ProtectionProfileDto {
  version: number;
  /** Флешки и внешние диски — запрет Windows на все съёмные накопители. */
  blockRemovableStorage: boolean;
  /** Скачивание в Chrome и Edge. */
  blockBrowserDownloads: boolean;
  /** Режим инкогнито в Chrome и InPrivate в Edge. */
  blockBrowserIncognito: boolean;
  /** Окно «Выполнить» (Win+R). */
  disableRunDialog: boolean;
  /** Буквы дисков, скрытых в Проводнике. Это не запрет: программа откроет диск по пути. */
  hiddenDrives: string[];
  /** Адреса и шаблоны, которые Chrome и Edge не открывают (формат URLBlocklist). */
  urlBlocklist: string[];
  /** Окна, которые оболочка закрывает, едва они появятся. */
  blockedWindows: BlockedWindowRuleDto[];
  /** Что стереть после сессии игрока (§6.4). Каждый пункт — из SessionTraceNames. */
  clearAfterSession: string[];
  /** Выключить свободный ПК, за которым столько минут никого нет; null — не выключать. */
  idleShutdownMinutes?: number | null;
  /** Правила клуба на экране ПК — текст клуба как есть, на его языке. */
  clubRules?: string | null;
  /**
   * Расписание ПК по времени филиала, минуты от полуночи (docs/operations/pc-health.md): включать все ПК
   * по сети в это время; выключать свободные. null — не включать / не выключать по расписанию.
   */
  wakeAtMinuteOfDay?: number | null;
  shutdownAtMinuteOfDay?: number | null;
  /** Что ПК делает после уборки, когда игрок ушёл (AfterSessionActionNames). */
  afterSessionAction?: AfterSessionActionName;
  /**
   * Входы в какие лаунчеры агент помнит за аккаунтом игрока (LauncherSignInNames). Пусто — не помнит
   * ни одного: следующий гость получает чистый лаунчер, как сейчас.
   */
  keepLauncherSignIns?: string[] | null;
  /** Какие «Мои настройки» игрока оболочка применяет на ПК клуба (PlayerSettingNames). */
  playerSettings?: string[] | null;
}

/**
 * DetailValue carries the single numeric figure behind an alert, meaning depends on Kind:
 * minutes since the last agent heartbeat for AgentSilent, minutes since the shift was
 * opened for ShiftNotClosed, count of devices that reported a failed install for
 * RolloutFailed. It is null for alert kinds/situations with no such figure
 * (PaymentOverdue always; AgentSilent when the device has never reported a heartbeat at
 * all; RolloutFailed when the rollout was flagged manually before any device reported a
 * failure). Clients must never render a raw backend string as user-facing alert text —
 * every kind has a translated label, and any parameterized detail is built client-side
 * from DetailValue, not shipped as pre-rendered prose.
 *
 * Контракт: Platform/Pulse/PlatformPulseContracts.cs
 */
export interface PulseAlertDto {
  kind: string;
  level: string;
  detailValue: number | null;
}

/** Контракт: Platform/Pulse/PlatformPulseContracts.cs */
export interface PulseClubDto {
  branchId: Guid;
  name: string;
  city: string;
  devicesOnline: number;
  devicesTotal: number;
  seatsOccupied: number;
  seatsTotal: number;
  shiftOpen: boolean;
  shiftOpenedAtUtc: IsoDateTime | null;
  lastHeartbeatAtUtc: IsoDateTime | null;
  alerts: PulseAlertDto[];
}

/** Контракт: Platform/Pulse/PlatformPulseContracts.cs */
export interface PulseOrganizationDto {
  organizationId: Guid;
  name: string;
  status: string;
  planCode: string;
  subscriptionStatus: string;
  alertLevel: string;
  outstandingMinorUnits: number;
  currencyCode: string;
  alerts: PulseAlertDto[];
  clubs: PulseClubDto[];
}

/**
 * The player buying a package for themselves. Only the idempotency key comes from the client: the
 * organization comes from the authenticated player and the branch and package from the route, so a
 * caller cannot buy in someone else's name or out of another club's price list.
 *
 * Контракт: Players/PurchasePackageFromAppRequest.cs
 */
export interface PurchasePackageFromAppRequest {
  idempotencyKey: string;
}

/** Контракт: Billing/PurchasePackageRequest.cs */
export interface PurchasePackageRequest {
  organizationId: Guid;
  packageDefinitionId: Guid;
  idempotencyKey: string;
}

/**
 * Стирание подтверждается коротким именем клуба, набранным руками. Кнопка «да, я уверен» здесь
 * недостаточна: ошибиться клубом в списке легко, набрать чужой slug по памяти — нет.
 *
 * Контракт: Platform/Organizations/OffboardingContracts.cs
 */
export interface PurgeOrganizationRequest {
  slug: string;
}

/**
 * Сколько строк унесло стирание — по группам, для записи в аудит и показа человеку.
 *
 * Контракт: Platform/Organizations/OffboardingContracts.cs
 */
export interface PurgeOrganizationResultDto {
  players: number;
  staffUsers: number;
  sessions: number;
  sales: number;
  devices: number;
  branches: number;
  clubAuditRecords: number;
}

/**
 * Одна провалившаяся строка очереди. Без причины провала счётчик «провалено» не диагностируем:
 * видно, что письма не уходят, и не видно почему. Адрес маскирован — домен для разбора важен,
 * полный адрес человека нет.
 *
 * Контракт: Platform/Health/PlatformHealthContracts.cs
 */
export interface QueueFailureDto {
  queueName: string;
  failedAtUtc: IsoDateTime | null;
  kind: string;
  recipientMasked: string;
  attemptCount: number;
  lastError: string | null;
}

/** Контракт: Platform/Health/PlatformHealthContracts.cs */
export interface QueueHealthDto {
  queueName: string;
  pendingCount: number;
  failedCount: number;
  stuckCount: number;
}

/** Контракт: Receipts/ReceiptDto.cs */
export interface ReceiptDto {
  receiptId: Guid;
  organizationId: Guid;
  branchId: Guid;
  posSaleId: Guid | null;
  receiptNumber: string;
  receiptType: string;
  total: MoneyDto;
  createdAtUtc: IsoDateTime;
  sessionId?: Guid | null;
  shopOrderId?: Guid | null;
}

/** Контракт: Shifts/RecordCashMovementRequest.cs */
export interface RecordCashMovementRequest {
  organizationId: Guid;
  movementType: string;
  amount: MoneyDto;
  reason: string;
  idempotencyKey: string;
}

/** Контракт: Platform/Support/PlatformSupportAccessContracts.cs */
export interface RedeemSupportAccessTicketRequest {
  ticket: string;
}

/**
 * Настройки «приведи друга» глазами клуба.
 *
 * Контракт: Loyalty/ReferralContracts.cs
 */
export interface ReferralSettingsDto {
  enabled: boolean;
  referrerBonusMinorUnits: number;
  inviteeBonusMinorUnits: number;
  minimumTopUpMinorUnits: number;
  claimWindowDays: number;
  maxRewardedPerReferrer: number;
}

/**
 * Клуб, приведённый этим клубом по его коду.
 *
 * Контракт: Platform/Organizations/OrganizationReferralDto.cs
 */
export interface ReferredOrganizationDto {
  organizationId: Guid;
  name: string;
  createdAtUtc: IsoDateTime;
  rewarded: boolean;
}

/** Контракт: Billing/RefundLedgerEntryRequest.cs */
export interface RefundLedgerEntryRequest {
  organizationId: Guid;
  ledgerEntryId: Guid;
  amount: MoneyDto;
  reason: string;
  idempotencyKey: string;
}

/** Контракт: Pos/RefundPosSaleRequest.cs */
export interface RefundPosSaleRequest {
  organizationId: Guid;
  reason: string;
  idempotencyKey: string;
}

/**
 * Панель регистрирует ключ своего ПК, пока связь есть: потом сервер раздаст его агентам филиала.
 *
 * Контракт: Sessions/OfflineLeaseContracts.cs
 */
export interface RegisterOfflineLeaseKeyRequest {
  keyId: string;
  publicKeyPem: string;
}

/**
 * Регистрация телефона игрока для пушей. Токен выдаёт FCM, платформа — `android` или
 * `ios`, локаль — язык приложения на этом устройстве.
 * Язык здесь не спрашивается: пуш уходит на языке аккаунта (PlayerAccount.PreferredLocale),
 * который человек выбирает сам в профиле. Установленные приложения поле ещё шлют — лишнее поле
 * в теле сервер молча пропускает.
 *
 * Контракт: Notifications/NotificationContracts.cs
 */
export interface RegisterPlayerDeviceRequest {
  pushToken: string | null;
  platform: string | null;
}

/** Контракт: Identity/RegistrationContracts.cs */
export interface RegistrationConfirmRequest {
  phoneNumber: string;
  code: string;
}

/**
 * Ответ на просьбу прислать код. Он одинаков для знакомого и незнакомого номера — ни одного поля,
 * по которому можно отличить одно от другого, здесь нет и быть не должно.
 *
 * Контракт: Identity/RegistrationContracts.cs
 */
export interface RegistrationStartedResponse {
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/**
 * Просьба прислать код на номер. Клуб здесь не называется: человек заводит себя сам.
 *
 * Контракт: Identity/RegistrationContracts.cs
 */
export interface RegistrationStartRequest {
  phoneNumber: string;
}

/**
 * «Не в этот раз» — сказанное клубом заявке, которую ещё не принимали.
 * Отдельно от отмены намеренно: игрок ничего не отменял, деньги ему возвращаются целиком при
 * любых настройках филиала, и в его сетевые числа этот отказ не попадает.
 * <param name="ReasonCode">Код из RejectReasonCodes.</param>
 * <param name="Note">
 * Пояснение администратора своими словами. Обязательно при RejectReasonCodes.Other:
 * код «своими словами» без слов — тот же пустой отказ, от которого уходили.
 * </param>
 *
 * Контракт: Reservations/RejectReservationRequest.cs
 */
export interface RejectReservationRequest {
  organizationId: Guid;
  reasonCode: string;
  note?: string | null;
  expectedVersion?: number | null;
}

/** Контракт: Devices/RenameDeviceRequest.cs */
export interface RenameDeviceRequest {
  organizationId: Guid;
  displayName: string;
}

/**
 * Порядок игр в библиотеке: все игры филиала в новом порядке.
 *
 * Контракт: Games/GameLibraryContracts.cs
 */
export interface ReorderBranchGamesRequest {
  organizationId: Guid;
  branchGameIds: Guid[];
}

/**
 * Новый порядок категорий филиала: весь список целиком, сверху вниз.
 * Список, а не пара «категория + номер»: порядок — свойство набора, и присланный целиком он не
 * оставляет места расхождению. Пара «id + номер» на каждое перетаскивание порождала бы дыры и
 * совпадения в нумерации, которые потом нечем разрешить.
 *
 * Контракт: Pos/ReorderProductCategoriesRequest.cs
 */
export interface ReorderProductCategoriesRequest {
  organizationId: Guid;
  categoryIds: Guid[];
}

/**
 * Ответ клуба на отзыв. Пустой — снять ответ.
 *
 * Контракт: Reviews/ClubReviewDtos.cs
 */
export interface ReplyToReviewRequest {
  reply: string | null;
}

/**
 * Жалоба клуба на рекламу на его ПК (спека рекламы, §8.4): клуб — распространитель, но снять
 * рекламу сам не может, поэтому сообщает платформе, а та решает — снять креатив или нет.
 *
 * Контракт: Ads/ClubAdsContracts.cs
 */
export interface ReportClubAdRequest {
  /** Одно из AdComplaintReasonNames */
  reason: AdComplaintReasonName;
  comment: string | null;
}

/**
 * A configured report schedule.
 *
 * Контракт: Reports/ReportScheduleContracts.cs
 */
export interface ReportScheduleDto {
  reportScheduleId: Guid;
  organizationId: Guid;
  branchId: Guid;
  reportType: string;
  frequency: string;
  isActive: boolean;
  nextRunUtc: IsoDateTime;
  lastRunUtc: IsoDateTime | null;
  createdAtUtc: IsoDateTime;
}

/**
 * Что случилось с бронью — стойке, прямо сейчас.
 * Полоса заявок до сих пор обновлялась опросом: администратор видел чужое решение через
 * несколько секунд, а два администратора на разных машинах какое-то время видели разное. Хуже
 * того, решения принимают и таймеры — срок ответа истекает сам, — и о них узнать было неоткуда,
 * кроме следующего опроса.
 * Форма повторяет `SessionLifecycleChangedDto` намеренно: у операторского экрана уже есть
 * приёмник таких событий с отбором по филиалу, и второй способ доставлять то же самое разошёлся
 * бы с первым на первом же исправлении.
 * <param name="Kind">Что именно произошло — ReservationChangeKinds.</param>
 * <param name="State">Состояние брони после изменения.</param>
 *
 * Контракт: Reservations/ReservationChangedDto.cs
 */
export interface ReservationChangedDto {
  organizationId: Guid;
  branchId: Guid;
  reservationId: Guid;
  seatId: Guid | null;
  kind: string;
  state: string;
  version: number;
  startsAtUtc: IsoDateTime;
  observedAtUtc: IsoDateTime;
}

/** Контракт: Reservations/ReservationDto.cs */
export interface ReservationDto {
  reservationId: Guid;
  organizationId: Guid;
  branchId: Guid;
  playerAccountId: Guid | null;
  seatId: Guid | null;
  seatName: string | null;
  zoneName: string | null;
  customerName: string;
  phoneNumber: string | null;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  durationMinutes: number;
  state: string;
  source: string;
  note: string;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  cancelledAtUtc: IsoDateTime | null;
  cancelReason: string;
  reservationGroupId: Guid | null;
  version?: number;
  startedSessionId?: Guid | null;
  /**
   * Billing choice carried by a self-service booking, and the price the server computed for it.
   * Null for desk-created bookings — those are still priced when the player is seated.
   */
  tariffVersionId?: Guid | null;
  tariffName?: string | null;
  estimatedCostMinorUnits?: number | null;
  currencyCode?: string | null;
  /**
   * Докуда клуб обещал ответить на заявку и когда ответил. Срок есть только у заявки, которая
   * ждёт решения стойки; подтверждённую бронь по таймеру никто не снимает.
   */
  respondByUtc?: IsoDateTime | null;
  confirmedAtUtc?: IsoDateTime | null;
  /**
   * Личность за счётом, с которого пришла заявка. Клуб, решающий её судьбу, спрашивает сеть
   * этим идентификатором, а не телефоном гостя. У заявки, записанной на стойке одним номером,
   * счёта ещё нет — и называть некого.
   */
  platformPersonId?: Guid | null;
  /**
   * Чем кончилась бронь, в которую человек не приехал: когда это признали и сколько филиал
   * оставил себе по своей же настройке. Сумма пустая, а не нулевая, когда не удерживали вовсе:
   * ноль читался бы как «удержали нисколько», хотя удержания не было.
   */
  noShowAtUtc?: IsoDateTime | null;
  retainedAmountMinorUnits?: number | null;
  /**
   * Отказ клуба: когда, по какой причине из справочника и что администратор добавил словами.
   * Причину читает игрок — поэтому код, а не текст: текст на языке стойки ему не поможет.
   */
  rejectedAtUtc?: IsoDateTime | null;
  rejectReasonCode?: string | null;
  rejectReasonNote?: string | null;
}

/** Контракт: Reservations/ReservationGroup.cs */
export interface ReservationGroupConflictDto {
  seatId: Guid;
  reason: string;
}

/**
 * Group-create outcome. On success ReservationGroupId and Reservations
 * are populated and Conflicts is empty; on conflict it is the other way round.
 *
 * Контракт: Reservations/ReservationGroup.cs
 */
export interface ReservationGroupResultDto {
  reservationGroupId: Guid | null;
  reservations: ReservationDto[];
  conflicts: ReservationGroupConflictDto[];
}

/**
 * BillableMinutes can exceed the booked span — that is the point of showing it: an hour booked on a
 * tariff with a two-hour minimum is billed as two hours, and the player sees why before booking.
 * AmountMinorUnits — сумма за ВСЮ бронь, включая все её места. Отдавать цену одного места и
 * оставлять умножение приложению значило бы показывать не то число, которое будет заморожено.
 *
 * Контракт: Reservations/ReservationQuoteContracts.cs
 */
export interface ReservationQuoteDto {
  tariffVersionId: Guid;
  tariffName: string;
  requestedMinutes: number;
  billableMinutes: number;
  amountMinorUnits: number;
  currencyCode: string;
  seatCount?: number;
}

/**
 * What a booking will cost before the player commits to it.
 * The price is asked of the server rather than computed in the app on purpose: the minimum-billable
 * floor and the rounding increment are billing rules, and a second implementation in the client
 * would quietly disagree with the charge the moment either side changed.
 * SeatCount умножает цену на число мест на стороне сервера. Умножение сложным не выглядит, но
 * показанная и списанная суммы обязаны приходить из одного места: считаясь порознь, они однажды
 * разойдутся — а это та цена, на которую игрок согласился.
 *
 * Контракт: Reservations/ReservationQuoteContracts.cs
 */
export interface ReservationQuoteRequest {
  tariffVersionId: Guid;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  seatCount?: number;
}

/** Контракт: Reservations/ReservationDto.cs */
export interface ReservationSearchResultDto {
  reservations: ReservationDto[];
  limit: number;
}

/**
 * Места филиала, на которые бронь в окне [StartsAtUtc, EndsAtUtc)
 * встанет без конфликта — тем же правилом, которым сервер эту бронь примет или отклонит.
 * Окно возвращается вместе с ответом: панель спрашивает его для конкретной брони, и ответ на
 * окно, которое уже сменилось, не должен тихо стать списком для нового.
 *
 * Контракт: Reservations/ReservationSeatAvailabilityDto.cs
 */
export interface ReservationSeatAvailabilityDto {
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  freeSeatIds: Guid[];
}

/** Контракт: Identity/ResetStaffUserPasswordRequest.cs */
export interface ResetStaffUserPasswordRequest {
  organizationId: Guid;
  newPassword: string;
}

/** Контракт: Ads/ClubAdsContracts.cs */
export interface ResolveAdComplaintRequest {
  resolution: string;
}

/** Контракт: Platform/Operator/ResolveOperatorConnectionRequest.cs */
export interface ResolveOperatorConnectionRequest {
  organizationSlug: string | null;
  branchSlug: string | null;
  setupCode: string | null;
}

/** Контракт: Platform/Operator/ResolveOperatorConnectionResponse.cs */
export interface ResolveOperatorConnectionResponse {
  organizationId: Guid;
  organizationSlug: string;
  organizationName: string;
  organizationStatus: string;
  organizationStatusReason: string | null;
  branchId: Guid;
  branchSlug: string;
  branchName: string;
  branchCity: string;
  source: string;
}

/**
 * Снятие паузы: ПК отпирается, а конец фиксированной сессии сдвигается на простой.
 *
 * Контракт: Sessions/PauseSessionRequest.cs
 */
export interface ResumeSessionRequest {
  reason: string;
  idempotencyKey: string;
  expectedVersion?: number | null;
}

/** Контракт: Devices/RevokeDeviceCredentialResponse.cs */
export interface RevokeDeviceCredentialResponse {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  credentialId: Guid;
  revokedAtUtc: IsoDateTime;
}

/** Контракт: Identity/AccountActivation/RevokeOrganizationOwnerInviteRequest.cs */
export interface RevokeOrganizationOwnerInviteRequest {
  reason: string;
}

/** Контракт: Devices/RotateDeviceCredentialResponse.cs */
export interface RotateDeviceCredentialResponse {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
  credentialId: Guid;
  credentialSecret: string;
  rotatedAtUtc: IsoDateTime;
}

/** Контракт: Reports/SalesReportResultDto.cs */
export interface SalesReportResultDto {
  rows: SalesReportRowDto[];
  limit: number;
  grossSalesTotal: MoneyDto;
  refundsTotal: MoneyDto;
  netSalesTotal: MoneyDto;
  grossCostOfGoodsTotal: MoneyDto;
  refundedCostOfGoodsTotal: MoneyDto;
  netCostOfGoodsTotal: MoneyDto;
}

/** Контракт: Reports/SalesReportRowDto.cs */
export interface SalesReportRowDto {
  posSaleId: Guid;
  organizationId: Guid;
  branchId: Guid;
  shiftId: Guid;
  createdByStaffUserId: Guid;
  state: string;
  total: MoneyDto;
  paidAmount: MoneyDto;
  refundAmount: MoneyDto;
  lineCount: number;
  itemQuantity: number;
  createdAtUtc: IsoDateTime;
  paidAtUtc: IsoDateTime | null;
  refundedAtUtc: IsoDateTime | null;
  voidedAtUtc: IsoDateTime | null;
  grossCostOfGoods: MoneyDto;
  refundedCostOfGoods: MoneyDto;
  netCostOfGoods: MoneyDto;
}

/** Контракт: Platform/Announcements/AnnouncementContracts.cs */
export interface SavePlatformAnnouncementRequest {
  title: string;
  body: string;
  severity: string;
  showFromUtc: IsoDateTime;
  showUntilUtc: IsoDateTime;
  audienceKind: string;
  audiencePlanCodes: string[];
  audienceOrganizationIds: Guid[];
}

/** Контракт: Layout/SeatDto.cs */
export interface SeatDto {
  seatId: Guid;
  organizationId: Guid;
  branchId: Guid;
  zoneId: Guid;
  name: string;
  sortOrder: number;
  createdAtUtc: IsoDateTime;
}

/** Контракт: Reservations/ReservationRequests.cs */
export interface SeatReservationRequest {
  organizationId: Guid;
  expectedVersion: number;
}

/** Контракт: FloorMap/SeatStatusDto.cs */
export interface SeatStatusDto {
  seatId: Guid;
  seatName: string;
  zoneId: Guid;
  zoneName: string;
  sortOrder: number;
  /** Одно из SeatStateNames. */
  state: SeatStateName;
  deviceId: Guid | null;
  deviceName: string | null;
  isDeviceOnline: boolean | null;
  isDeviceLocked: boolean | null;
  lastHeartbeatAtUtc: IsoDateTime | null;
  agentVersion: string | null;
  shellVersion: string | null;
  activeSessionId: Guid | null;
  remainingSeconds: number | null;
  /**
   * Live accrued time cost for an open-tab session (count-up). Null for fixed
   * sessions (which expose RemainingSeconds instead) and unbilled guests.
   */
  accruedCostMinorUnits?: number | null;
  currencyCode?: string | null;
  /**
   * Optimistic-concurrency version of the active session; the operator echoes it back as
   * ExpectedVersion on a seat mutation so a stale view loses the race with a 409.
   */
  sessionVersion?: number | null;
  /**
   * Who is on the seat right now: the active session's player display name. Null for a
   * guest session with no account, or a free seat.
   */
  playerDisplayName?: string | null;
  /**
   * The tariff the active session bills against. Null for guest/package sessions that
   * carry no named tariff, or a free seat.
   */
  tariffName?: string | null;
  /** When the active session started (UTC) — lets the operator show real elapsed time. */
  sessionStartedAtUtc?: IsoDateTime | null;
  /**
   * Когда с этого места позвали оператора. Null — не зовут. Время, а не флаг: стойке важно,
   * кто ждёт дольше.
   */
  assistanceRequestedAtUtc?: IsoDateTime | null;
  /**
   * С какого момента ПК на обслуживании по решению клуба. Null — ПК в зале. Отдельно от State:
   * «обслуживание» на карте бывает и у неподтверждённого ПК, а вернуть в зал можно только того,
   * кого туда увели.
   */
  maintenanceSinceUtc?: IsoDateTime | null;
  /** Место с консолью без агента: сессию ведёт администратор, команд ПК у места нет. */
  isConsole?: boolean;
  /** ПК сверх предела бесплатного тарифа: новые сессии на нём не запускаются, идущая доживает. */
  isOutsidePlan?: boolean;
  /**
   * Какая команда администратора (DeviceCommandTypeNames) упала на ПК последней и с тех пор не
   * сменилась успешной. Null — сбоя нет. По ней карта показывает «Сбой команды» и кнопку
   * «Повторить …»: без неё было видно, что что-то не прошло, но не что именно повторять.
   */
  lastFailedCommandType?: DeviceCommandTypeName | null;
  /**
   * Как оплачена идущая сессия (BillingModeNames); пусто — гость без расчёта или места занято нет.
   * Панели нужно знать, что у гостя, заплатившего наличными, «+15 мин» — это новая оплата у стойки.
   */
  sessionBillingMode?: BillingModeName | null;
  /**
   * Киоск на ПК снят: это не игровое место, посадить и забронировать его нельзя, пока ПК не
   * вернут в зал мастером. Отдельно от State — так же, как IsOutsidePlan.
   */
  isKioskAbsent?: boolean;
  /**
   * За местом сидит игрок со счётом клуба — даже если имя в его карточке пусто. Без этого признака
   * безымянный игрок на карте и в окне расчёта выглядел гостем, а это другие деньги и другие права.
   */
  hasPlayerAccount?: boolean;
  /**
   * IPv4 ПК в сети клуба: по нему Панель без интернета передаёт офлайн-аренду. Пусто — агент
   * прежней версии или адрес ещё не приходил.
   */
  deviceNetworkAddress?: string | null;
  /**
   * Почему сессия на паузе, если не по кнопке (SessionPauseReasonNames): «power» — отключали свет, время
   * гостя возвращено, он мог уйти переждать.
   */
  sessionPauseReason?: SessionPauseReasonName | null;
  /** Худшая проблема здоровья ПК (DeviceHealthIssueNames): перегрев, отказывающий диск, мало места. Пусто — порядок. */
  healthIssue?: DeviceHealthIssueName | null;
  /**
   * Ближайшая подтверждённая бронь этого места (в пределах полусуток), ещё не ставшая сессией: по ней
   * стойка видит, кого придётся пересадить, если посадить или продлить сейчас. Кассиру это не запрет.
   */
  nextReservationAtUtc?: IsoDateTime | null;
  nextReservationName?: string | null;
}

/**
 * Агент просит выдать себе новый ключ, предъявив действующий заголовком. Организация и филиал
 * в теле — те же, что в сердцебиении: сервер сверяет ключ именно с этой машиной, а не просто
 * «с каким-нибудь».
 *
 * Контракт: Devices/SelfRotateDeviceCredentialRequest.cs
 */
export interface SelfRotateDeviceCredentialRequest {
  organizationId: Guid;
  branchId: Guid;
  deviceId: Guid;
}

/**
 * Позвать в друзья по номеру — тому, который человек и так знает.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface SendFriendRequestRequest {
  phoneNumber: string;
}

/**
 * Проверка доставки почты: письмо уходит боевым путём, а причина отказа возвращается сразу.
 * Раньше единственным способом проверить почту было послать кому-то настоящее приглашение и
 * гадать по счётчику «провалено» без текста ошибки.
 *
 * Контракт: Platform/Health/PlatformHealthContracts.cs
 */
export interface SendTestEmailRequest {
  email: string;
}

/** Контракт: Platform/Health/PlatformHealthContracts.cs */
export interface SendTestEmailResultDto {
  delivered: boolean;
  error: string | null;
}

/**
 * Read-only preview of a session checkout: the bill breakdown the operator needs
 * to enter split payments (time charge + attached POS = grand total), the billable
 * seconds for the "Наиграно" display, and — when the session has a player — the
 * wallet balance so a wallet part can be auto-suggested. No state is changed.
 *
 * Контракт: Sessions/SessionCheckoutQuoteResponse.cs
 */
export interface SessionCheckoutQuoteResponse {
  sessionId: Guid;
  timeCharge: MoneyDto;
  posTotal: MoneyDto;
  grandTotal: MoneyDto;
  billableSeconds: number;
  playerAccountId: Guid | null;
  walletBalance: MoneyDto | null;
  /**
   * Сколько сыграно (от старта за вычетом пауз) — одно число для «Сыграно» в окне расчёта, в
   * отличие от BillableSeconds, которое у предоплаты ноль: время уже оплачено.
   */
  playedSeconds?: number;
  /**
   * Сколько за время этой сессии уплачено вперёд: списано с кошелька при старте и продлениях
   * или отдано наличными гостем. Null — вперёд ничего не платили.
   */
  prepaidCharged?: MoneyDto | null;
  /**
   * Что вернётся игроку, если закончить сейчас — на кошелёк, по правилам раннего ухода. Null —
   * возвращать нечего; у гостя, заплатившего наличными, автоматического возврата нет.
   */
  prepaidRefund?: MoneyDto | null;
}

/**
 * Settle a session in one action: pay the unified bill (time charge + attached
 * POS sales) with one or more PaymentPartDto parts, then lock the PC.
 *
 * Контракт: Sessions/SessionCheckoutRequest.cs
 */
export interface SessionCheckoutRequest {
  organizationId: Guid;
  payments: PaymentPartDto[];
  idempotencyKey: string;
  expectedVersion?: number | null;
}

/**
 * Result of a unified session checkout: the bill breakdown, the recorded payment
 * parts, the single receipt covering time + POS, the ending session, and the lock
 * command dispatched to the device.
 *
 * Контракт: Sessions/SessionCheckoutResponse.cs
 */
export interface SessionCheckoutResponse {
  idempotencyKey: string;
  sessionId: Guid;
  timeCharge: MoneyDto;
  posTotal: MoneyDto;
  grandTotal: MoneyDto;
  payments: PaymentPartDto[];
  receipt: ReceiptDto;
  session: SessionDto;
  deviceCommands: DeviceCommandDto[];
}

/** Контракт: Sessions/SessionCommandResponse.cs */
export interface SessionCommandResponse {
  idempotencyKey: string;
  session: SessionDto;
  deviceCommands: DeviceCommandDto[];
  /** Anti-fraud §5.4: the assessed value of a comp (free) session; null for non-comp starts. */
  compValueMinorUnits?: number | null;
}

/** Контракт: Sessions/SessionDto.cs */
export interface SessionDto {
  sessionId: Guid;
  organizationId: Guid;
  branchId: Guid;
  seatId: Guid;
  deviceId: Guid;
  state: string;
  tariffRuleVersionId: string;
  startedAtUtc: IsoDateTime | null;
  endsAtUtc: IsoDateTime | null;
  endedAtUtc: IsoDateTime | null;
  remainingSeconds: number | null;
  currentLease: SessionLeaseDto | null;
  /** Optimistic-concurrency version the client echoes back as ExpectedVersion on the next mutation. */
  version?: number;
}

/**
 * Сколько стоит продлить идущую сессию на N минут — по её же тарифу, до нажатия. Гость платит за
 * продление наличными на месте, и оператору нужна точная сумма, а не прикидка в браузере. Ничего
 * не меняет.
 *
 * Контракт: Sessions/SessionExtendQuoteResponse.cs
 */
export interface SessionExtendQuoteResponse {
  sessionId: Guid;
  additionalMinutes: number;
  charge: MoneyDto;
}

/** Контракт: Sessions/SessionLeaseDto.cs */
export interface SessionLeaseDto {
  sessionId: Guid;
  organizationId: Guid;
  branchId: Guid;
  seatId: Guid;
  deviceId: Guid;
  state: string;
  sequence: number;
  issuedAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  signatureAlgorithm: string;
  signature: string;
}

/**
 * A session-lifecycle change broadcast over the DeviceHub branch group so operator clients can
 * patch the floor map and apply a dashboard delta without polling. Pushes are hints; the client
 * reconciles against an authoritative reload and ignores an event whose Version is
 * not newer than the one it already applied for that session.
 *
 * Контракт: Sessions/SessionLifecycleChangedDto.cs
 */
export interface SessionLifecycleChangedDto {
  organizationId: Guid;
  branchId: Guid;
  seatId: Guid;
  sessionId: Guid;
  kind: string;
  state: string;
  version: number;
  startedAtUtc: IsoDateTime | null;
  endsAtUtc: IsoDateTime | null;
  observedAtUtc: IsoDateTime;
  accruedCostMinorUnits?: number | null;
  currencyCode?: string | null;
}

/** Контракт: Sessions/SessionReconciliationResponse.cs */
export interface SessionReconciliationResponse {
  action: string;
  reason: string;
  sessionId: Guid | null;
  lease: SessionLeaseDto | null;
}

/**
 * A started game session projected onto the booking timeline: when it began, its scheduled end
 * (fixed/prepaid) and its actual end (null while still running). The operator UI derives the bar —
 * open tab (no scheduled, no actual end) renders open-ended; otherwise bounded.
 *
 * Контракт: Sessions/SessionTimelineDto.cs
 */
export interface SessionTimelineItemDto {
  sessionId: Guid;
  seatId: Guid;
  seatName: string;
  zoneId: Guid;
  zoneName: string;
  state: string;
  playerAccountId: Guid | null;
  playerDisplayName: string | null;
  tariffName: string | null;
  startedAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime | null;
  endedAtUtc: IsoDateTime | null;
}

/** Контракт: Sessions/SessionTimelineDto.cs */
export interface SessionTimelineResult {
  sessions: SessionTimelineItemDto[];
}

/** Контракт: Ads/AdContracts.cs */
export interface SetAdCampaignStateRequest {
  /** Одно из AdCampaignStateNames */
  state: AdCampaignStateName;
}

/**
 * День рождения в профиле; null стирает его.
 *
 * Контракт: Players/MeDto.cs
 */
export interface SetBirthDateRequest {
  birthDate: IsoDate | null;
}

/**
 * Какие ПК работают на бесплатном тарифе — не больше предела; пустой список снимает выбор.
 *
 * Контракт: Platform/Billing/ClubPlanContracts.cs
 */
export interface SetClubPlanDevicesRequest {
  deviceIds: Guid[];
}

/**
 * Постановка ручного исключения для клуба. Причина обязательна.
 *
 * Контракт: Platform/Features/FeatureContracts.cs
 */
export interface SetFeatureOverrideRequest {
  isEnabled: boolean;
  reason: string;
}

/**
 * Новый сетевой PIN. Первый задают без доказательств: человек уже вошёл в приложение по коду.
 * Заданный меняют, только доказав себя: нынешним PIN (CurrentPin, промахи считает
 * тот же счётчик, что у ПК) или, если он забыт, кодом из SMS на номер аккаунта (Code,
 * его шлёт `POST /api/me/pin/reset-code`). Без этого подобравший открытое приложение задал
 * бы свой PIN и им же сменил номер аккаунта.
 *
 * Контракт: Identity/PinContracts.cs
 */
export interface SetMyPinRequest {
  pin: string;
  currentPin?: string | null;
  code?: string | null;
}

/**
 * Причина обязательна: запрет без неё некому объяснить и не на каком основании снять.
 *
 * Контракт: Platform/People/NetworkPeopleContracts.cs
 */
export interface SetNetworkBanRequest {
  reason: string;
}

/** Контракт: Players/SetPlayerActiveStateRequest.cs */
export interface SetPlayerActiveStateRequest {
  organizationId: Guid;
  isActive: boolean;
}

/** Контракт: Pos/SettlePosSaleRequest.cs */
export interface SettlePosSaleRequest {
  organizationId: Guid;
  payments: PaymentPartDto[];
  note: string;
  idempotencyKey: string;
}

/**
 * «Мои настройки» для этого ПК. Пусто — не трогать. Хост применяет только то, что разрешил клуб
 * (PlayerShellStateDto.PlayerSettings), остальное молча пропускает.
 *
 * Контракт: Shell/ShellBridgeContracts.cs
 */
export interface ShellApplyPreferencesDto {
  mouseSpeed: number | null;
  mouseAcceleration: boolean | null;
  mouseSwapButtons: boolean | null;
  doubleClickMs: number | null;
  volume: number | null;
  micMuted: boolean | null;
  keyboardLayout: string | null;
}

/**
 * Кто вошёл на этом ПК. Токены страница не видит: их держит хост.
 *
 * Контракт: Shell/ShellBridgeContracts.cs
 */
export interface ShellAuthStateDto {
  signedIn: boolean;
  displayName?: string | null;
  playerAccountId?: Guid | null;
}

/** Контракт: Shell/ShellBrandingDto.cs */
export interface ShellBrandingDto {
  clubName: string;
  logoUrl: string | null;
  accentColor: string | null;
}

/**
 * Команда клуба, которую исполняет хост: у агента нет ни окна, ни аккаунта игрока.
 *
 * Контракт: Shell/ShellPipeMessage.cs
 */
export interface ShellPipeCommandDto {
  commandId: Guid;
  /** DeviceCommandTypeNames.SignOut или DeviceCommandTypeNames.Message. */
  type: DeviceCommandTypeName;
  /** Текст сообщения; только у message. */
  text?: string | null;
}

/** Контракт: Shell/ShellPipeMessage.cs */
export interface ShellPipeHelloDto {
  protocol: number;
  hostVersion: string;
  /**
   * Сессия Windows, в которой живёт хост. Агент сверяет её с консольной: хост из чужой
   * сессии получать состояние этого ПК не должен.
   */
  sessionId: number;
}

/**
 * Один кадр канала агент ↔ хост. Заполнено ровно то поле, которое называет Type:
 * так кадр читается одним типом, без второго разбора по виду сообщения.
 *
 * Контракт: Shell/ShellPipeMessage.cs
 */
export interface ShellPipeMessage {
  /** Одно из ShellPipeMessageTypeNames. */
  type: ShellPipeMessageTypeName;
  hello?: ShellPipeHelloDto | null;
  state?: PlayerShellStateDto | null;
  request?: ShellPipeRequestDto | null;
  reply?: ShellPipeReplyDto | null;
  /** Почему агент попрощался; только у bye. */
  reason?: string | null;
  command?: ShellPipeCommandDto | null;
  /**
   * Игрок вошёл на этом ПК — номером и ПИН-кодом или по QR с телефона. Токены привязаны к ПК;
   * хост держит их в памяти и странице не отдаёт.
   */
  auth?: PlatformPersonSessionResponse | null;
}

/** Контракт: Shell/ShellPipeMessage.cs */
export interface ShellPipeReplyDto {
  requestId: Guid;
  ok: boolean;
  /** Одно из ShellPipeErrorCodeNames; пусто при успехе. */
  errorCode?: ShellPipeErrorCodeName | null;
  message?: string | null;
}

/** Контракт: Shell/ShellPipeMessage.cs */
export interface ShellPipeRequestDto {
  requestId: Guid;
  /** Одно из ShellPipeRequestTypeNames. */
  type: ShellPipeRequestTypeName;
  payload: Record<string, string>;
}

/**
 * Всё, что хост знает к моменту, когда страница загрузилась.
 *
 * Контракт: Shell/ShellBridgeContracts.cs
 */
export interface ShellSnapshotDto {
  /** Пусто — агент ещё не прислал состояния: экран говорит «подключаемся к ПК». */
  state: PlayerShellStateDto | null;
  auth: ShellAuthStateDto;
  system?: ShellSystemStateDto | null;
}

/**
 * Звук, микрофон и раскладка ПК. Пусто — у ПК этого нет или Windows не ответила (нет
 * микрофона, звуковая карта отключена): страница прячет кнопку, а не показывает выдуманное.
 *
 * Контракт: Shell/ShellBridgeContracts.cs
 */
export interface ShellSystemStateDto {
  /** 0–100. */
  volume: number | null;
  micMuted: boolean | null;
  /** Раскладка клавиатуры — одно из ShellKeyboardLayoutNames. */
  layout: ShellKeyboardLayoutName | null;
}

/**
 * <param name="Signers">Другие сотрудники, чья подпись с ПИН тоже принимается: ими пользуются прежние Панели.</param>
 * <param name="SelfSigner">Закрывающий: подтверждает расхождение сам, с причиной.</param>
 *
 * Контракт: Shifts/ShiftCloseContextDto.cs
 */
export interface ShiftCloseContextDto {
  toleranceMinorUnits: number;
  signers: ShiftSignerDto[];
  selfSigner?: ShiftSignerDto | null;
}

/** Контракт: Shifts/ShiftDto.cs */
export interface ShiftDto {
  shiftId: Guid;
  organizationId: Guid;
  branchId: Guid;
  openedByStaffUserId: Guid;
  closedByStaffUserId: Guid | null;
  state: string;
  startingCash: MoneyDto;
  countedCash: MoneyDto | null;
  expectedCash: MoneyDto | null;
  difference: MoneyDto | null;
  openingNote: string;
  closingNote: string;
  openedAtUtc: IsoDateTime;
  closedAtUtc: IsoDateTime | null;
  managerSignOffStaffUserId?: Guid | null;
  signOffReason?: string | null;
}

/** Контракт: Reports/ShiftReportResultDto.cs */
export interface ShiftReportResultDto {
  rows: ShiftReportRowDto[];
  limit: number;
}

/** Контракт: Reports/ShiftReportRowDto.cs */
export interface ShiftReportRowDto {
  shiftId: Guid;
  organizationId: Guid;
  branchId: Guid;
  openedByStaffUserId: Guid;
  closedByStaffUserId: Guid | null;
  state: string;
  startingCash: MoneyDto;
  cashMovementsTotal: MoneyDto;
  posCashPaymentsTotal: MoneyDto;
  posRefundsTotal: MoneyDto;
  billingCashImpactTotal: MoneyDto;
  expectedCash: MoneyDto;
  countedCash: MoneyDto | null;
  difference: MoneyDto | null;
  openedAtUtc: IsoDateTime;
  closedAtUtc: IsoDateTime | null;
  /** Наличные за игру: входят в PosCashPaymentsTotal, остаток — бар. */
  gameCashTotal?: MoneyDto | null;
  openedByName?: string | null;
  closedByName?: string | null;
  signOffStaffUserId?: Guid | null;
  signOffName?: string | null;
  signOffReason?: string | null;
}

/** Контракт: Shifts/ShiftRevenueDto.cs */
export interface ShiftRevenueDto {
  shiftId: Guid;
  organizationId: Guid;
  branchId: Guid;
  openedByStaffUserId: Guid;
  closedByStaffUserId: Guid | null;
  state: string;
  earned: EarnedBreakdownDto;
  inflow: InflowBreakdownDto;
  cash: CashReconciliationDto;
  openedAtUtc: IsoDateTime;
  closedAtUtc: IsoDateTime | null;
  /** Сколько за смену (и после закрытия предыдущей) отпустили без оплаты. В выручку и кассу не входит. */
  unpaid?: MoneyDto | null;
  openedByName?: string | null;
  closedByName?: string | null;
  /** Подпись расхождения: кто и почему. Подписант, равный закрывшему, — «подписал сам». */
  signOffStaffUserId?: Guid | null;
  signOffName?: string | null;
  signOffReason?: string | null;
}

/** Контракт: Shifts/ShiftRevenueDto.cs */
export interface ShiftRevenueListDto {
  shifts: ShiftRevenueDto[];
  limit: number;
}

/**
 * Кто может подтвердить расхождение кассы.
 *
 * Контракт: Shifts/ShiftCloseContextDto.cs
 */
export interface ShiftSignerDto {
  staffUserId: Guid;
  displayName: string;
}

/** Контракт: Shifts/ShiftSummaryDto.cs */
export interface ShiftSummaryDto {
  shiftId: Guid;
  startingCash: MoneyDto;
  cashMovementsTotal: MoneyDto;
  posCashPaymentsTotal: MoneyDto;
  posRefundsTotal: MoneyDto;
  expectedCash: MoneyDto;
  countedCash: MoneyDto;
  difference: MoneyDto;
}

/** Контракт: Tips/TipContracts.cs */
export interface ShiftTipDto {
  ledgerEntryId: Guid;
  amount: MoneyDto;
  seatLabel: string | null;
  createdAtUtc: IsoDateTime;
  /** Возвращены игроку — в сумму смены не входят. */
  reversed: boolean;
}

/**
 * Чаевые смены для Панели. Имени игрока нет: администратору важны сумма и ПК.
 *
 * Контракт: Tips/TipContracts.cs
 */
export interface ShiftTipsDto {
  shiftId: Guid;
  recipientStaffUserId: Guid;
  recipientName: string;
  total: MoneyDto;
  tips: ShiftTipDto[];
  /** Уже выдано из кассы за эту смену: выдать ту же сумму второй раз нельзя. */
  paidOut?: MoneyDto | null;
}

/**
 * Позиция меню бара: что можно заказать к месту прямо во время сессии.
 *
 * Контракт: Shop/ShopCatalogItemDto.cs
 */
export interface ShopCatalogItemDto {
  productId: Guid;
  name: string;
  sku: string;
  price: MoneyDto;
  /**
   * Остаток на складе филиала. Сервер уже убрал отсюда то, что кончилось и не продаётся в минус,
   * поэтому число нужно только чтобы предупредить о последних штуках.
   */
  stockOnHand: number;
}

/**
 * Заказ к месту и его судьба: оформлен, готовится, принесли, отменён.
 *
 * Контракт: Shop/ShopOrderDto.cs
 */
export interface ShopOrderDto {
  id: Guid;
  branchId: Guid;
  seatId: Guid;
  playerAccountId: Guid;
  playerDisplayName: string;
  /**
   * `placed` и `accepted` — заказ ещё в работе, за ним есть смысл следить. После «принесли»
   * следить не за чем. Одно из ShopOrderStatusNames.
   */
  status: ShopOrderStatusName;
  total: MoneyDto;
  lines: ShopOrderLineDto[];
  /**
   * Когда заказ оформили. Нужно списку прошлых заказов: без времени «принесли» и «отменён»
   * сливаются в кучу одинаковых строк.
   */
  placedAtUtc: IsoDateTime;
  acceptedAtUtc: IsoDateTime | null;
  deliveredAtUtc: IsoDateTime | null;
  cancelledAtUtc: IsoDateTime | null;
  version: number;
  posSaleId?: Guid | null;
  /**
   * Имя места на стене — «PC-12»: туда и несут заказ. Без него лента на стойке могла показать
   * только идентификатор места, который вслух никто не произносит.
   */
  seatName?: string | null;
  /**
   * Может ли сам игрок отменить заказ сейчас. Правило считает сервер, клиент его не угадывает:
   * кнопку «Отменить» показывают только при true.
   */
  canCancel?: boolean;
}

/**
 * Строка заказа: что и сколько.
 *
 * Контракт: Shop/ShopOrderLineDto.cs
 */
export interface ShopOrderLineDto {
  productId: Guid;
  name: string;
  unitPrice: MoneyDto;
  quantity: number;
  lineTotal: MoneyDto;
}

/** Контракт: Shop/ShopOrderLineInput.cs */
export interface ShopOrderLineInput {
  productId: Guid;
  quantity: number;
}

/** Контракт: Showcase/ShowcaseContracts.cs */
export interface ShowcaseCardDto {
  /**
   * Стабильный ключ карточки: «news:…», «tariff:…». По нему агент узнаёт карточку между
   * обновлениями, а экран не перезапускает показ, когда список не изменился.
   */
  cardId: string;
  /** Одно из ShowcaseCardKindNames */
  kind: ShowcaseCardKindName;
  /** У «Пакетов» заголовок пуст: его пишет оболочка на языке экрана. */
  title: string;
  body?: string | null;
  /** Короткая строка рядом с видом карточки: дисциплина турнира («Dota 2»). */
  subtitle?: string | null;
  /**
   * Адрес картинки. С сервера — адрес в медиа-хранилище, на экран — адрес в кэше ПК: чужих
   * адресов экран не получает.
   */
  imageUrl?: string | null;
  /** Цена: час тарифа, товар, взнос турнира. Пусто — цены у карточки нет (или взнос бесплатный). */
  price?: MoneyDto | null;
  /** Часы тарифа по времени клуба, «22:00–06:00». Пусто — круглые сутки. */
  timeWindow?: string | null;
  /** Начало турнира. */
  startsAtUtc?: IsoDateTime | null;
  /** Строки карточки «Пакеты». */
  packages?: ShowcasePackageLineDto[] | null;
  /** Рекламодатель — только у рекламы: экран пишет «Реклама · {рекламодатель}». */
  advertiser?: string | null;
  /** Реклама: русский вариант — второй строкой под таджикским. */
  secondaryTitle?: string | null;
  secondaryBody?: string | null;
  /**
   * Реклама с продажей на расстоянии: наименование, ИНН и адрес продавца (закон о рекламе,
   * ст. 14(1)). Подписи к ним экран пишет на своём языке.
   */
  seller?: ShowcaseSellerDto | null;
  /** Реклама: пометка «подлежит обязательной сертификации» (ст. 5). */
  requiresCertification?: boolean;
  /** Реклама с ценой или условиями: до какого дня действует предложение (ст. 26). */
  offerUntilUtc?: IsoDateTime | null;
}

/** Контракт: Ads/AdContracts.cs */
export interface ShowcaseImpressionDto {
  cardId: string;
  /** День показа по UTC, «2026-09-25». */
  day: string;
  impressions: number;
  shownMs: number;
}

/** Контракт: Showcase/ShowcaseContracts.cs */
export interface ShowcasePackageLineDto {
  name: string;
  price: MoneyDto;
  minutes: number;
  /** Часы пакета по времени клуба, «22:00–08:00», как у тарифа. Пусто — круглые сутки. */
  timeWindow?: string | null;
}

/** Контракт: Showcase/ShowcaseContracts.cs */
export interface ShowcaseSellerDto {
  legalName: string;
  taxId: string;
  address: string;
}

/**
 * Сотрудник организации, которого нет в этом филиале: его можно добавить сюда ролями. Филиалы, где
 * он уже работает, — названиями; пустой список значит, что назначений у него не осталось вовсе и
 * войти в Панель ему некуда, пока его не вернут в филиал.
 *
 * Контракт: Identity/StaffBranchCandidateDto.cs
 */
export interface StaffBranchCandidateDto {
  staffUserId: Guid;
  userName: string;
  displayName: string;
  isActive: boolean;
  branchNames: string[];
}

/**
 * Requests an SMS password-reset code to a staff account's verified phone.
 *
 * Контракт: Identity/StaffForgotPasswordByPhoneRequest.cs
 */
export interface StaffForgotPasswordByPhoneRequest {
  phoneNumber: string;
}

/**
 * Self-service password-reset request. Resolved by username or contact email.
 *
 * Контракт: Identity/StaffForgotPasswordRequest.cs
 */
export interface StaffForgotPasswordRequest {
  userNameOrEmail: string;
}

/**
 * The created staff invite; Code is returned once so an admin can also share it out of band.
 *
 * Контракт: Identity/StaffInviteDto.cs
 */
export interface StaffInviteDto {
  staffInviteId: Guid;
  code: string;
  expiresAtUtc: IsoDateTime;
}

/**
 * Сотрудник, которого добавили, но он ещё не входил: код первого входа живой, истёк или исчерпал
 * попытки. Сам код не отдаётся — он хранится хешем; нужен новый — руководитель выдаёт новый.
 *
 * Контракт: Identity/StaffInviteDto.cs
 */
export interface StaffInviteSummaryDto {
  staffInviteId: Guid;
  userName: string;
  displayName: string;
  phoneNumber: string;
  email: string | null;
  roleNames: string[];
  createdAtUtc: IsoDateTime;
  expiresAtUtc: IsoDateTime;
  attemptsLeft: number;
  /** Одно из StaffInviteStatusNames. */
  status: StaffInviteStatusName;
}

/** Контракт: Identity/StaffPhoneVerificationContracts.cs */
export interface StaffPhoneConfirmedResponse {
  phone: string;
}

/** Контракт: Identity/StaffPhoneVerificationContracts.cs */
export interface StaffPhoneConfirmRequest {
  code: string;
}

/** Контракт: Identity/StaffPhoneVerificationContracts.cs */
export interface StaffPhoneStartVerificationRequest {
  phone: string;
}

/**
 * Current staff member's phone state (self-read). Both null until a phone is set/verified.
 * Phone is in E.164 display form (e.g. "+992937380070").
 *
 * Контракт: Identity/StaffPhoneStatusResponse.cs
 */
export interface StaffPhoneStatusResponse {
  phone: string | null;
  phoneVerifiedAtUtc: IsoDateTime | null;
}

/** Контракт: Identity/StaffPhoneVerificationContracts.cs */
export interface StaffPhoneVerificationStartedResponse {
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/** Контракт: Identity/StaffRefreshTokenRequest.cs */
export interface StaffRefreshTokenRequest {
  organizationId: Guid;
  refreshToken: string;
}

/**
 * Completes an SMS password reset using the code delivered to the verified phone.
 *
 * Контракт: Identity/StaffResetPasswordByPhoneRequest.cs
 */
export interface StaffResetPasswordByPhoneRequest {
  phoneNumber: string;
  code: string;
  newPassword: string;
}

/**
 * Completes a self-service password reset using the 6-digit code emailed to the account.
 *
 * Контракт: Identity/StaffResetPasswordRequest.cs
 */
export interface StaffResetPasswordRequest {
  userNameOrEmail: string;
  code: string;
  newPassword: string;
}

/** Контракт: Identity/StaffSignInByLoginRequest.cs */
export interface StaffSignInByLoginRequest {
  login: string;
  password: string;
}

/** Контракт: Identity/StaffSignInByOrganizationKeyRequest.cs */
export interface StaffSignInByOrganizationKeyRequest {
  organizationKey: string;
  userName: string;
  password: string;
}

/** Контракт: Identity/StaffSignInByPhoneRequest.cs */
export interface StaffSignInByPhoneRequest {
  phoneNumber: string;
  password: string;
}

/** Контракт: Identity/StaffSignInChooseClubResponse.cs */
export interface StaffSignInChooseClubResponse {
  clubs: StaffSignInClubChoice[];
}

/** Контракт: Identity/StaffSignInClubChoice.cs */
export interface StaffSignInClubChoice {
  organizationId: Guid;
  name: string;
}

/**
 * Первый шаг входа сотрудника: только номер.
 *
 * Контракт: Identity/StaffSignInNextStepContracts.cs
 */
export interface StaffSignInNextStepRequest {
  phoneNumber: string;
}

/**
 * Что спросить у человека вторым шагом (StaffSignInStepNames).
 *
 * Контракт: Identity/StaffSignInNextStepContracts.cs
 */
export interface StaffSignInNextStepResponse {
  step: string;
}

/** Контракт: Identity/StaffSignInRequest.cs */
export interface StaffSignInRequest {
  organizationId: Guid;
  userName: string;
  password: string;
}

/** Контракт: Identity/StaffSignInResponse.cs */
export interface StaffSignInResponse {
  staffUserId: Guid;
  organizationId: Guid;
  displayName: string;
  accessToken: string;
  accessTokenExpiresAtUtc: IsoDateTime;
  refreshToken: string;
  refreshTokenExpiresAtUtc: IsoDateTime;
  branchIds: Guid[];
  permissions: string[];
  roleNames: string[];
}

/** Контракт: Identity/StaffSignOutRequest.cs */
export interface StaffSignOutRequest {
  organizationId: Guid;
  refreshToken: string;
}

/**
 * Разовая ссылка на бота: человек открывает её на телефоне (Панель показывает QR), бот получает
 * код и привязывает этот чат. Код действует до ExpiresAtUtc.
 *
 * Контракт: Identity/StaffTelegramContracts.cs
 */
export interface StaffTelegramLinkDto {
  deepLink: string;
  expiresAtUtc: IsoDateTime;
}

/**
 * Привязан ли Telegram сотрудника к боту AFK4.NET. BotConfigured — есть ли бот у
 * платформы вообще: без него Панель не предлагает кнопку, которая кончилась бы ошибкой.
 *
 * Контракт: Identity/StaffTelegramContracts.cs
 */
export interface StaffTelegramStatusDto {
  botConfigured: boolean;
  linked: boolean;
  linkedAtUtc: IsoDateTime | null;
}

/** Контракт: Identity/StaffUserDto.cs */
export interface StaffUserDto {
  staffUserId: Guid;
  organizationId: Guid;
  userName: string;
  displayName: string;
  isActive: boolean;
  roleNames: string[];
  createdAtUtc: IsoDateTime;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface StaleDeviceDiagnosticsDto {
  deviceId: Guid;
  machineName: string;
  agentVersion: string;
  shellVersion: string;
  isOnline: boolean;
  isLocked: boolean;
  lastHeartbeatAtUtc: IsoDateTime | null;
  lastHeartbeatAgeSeconds: number | null;
}

/** Контракт: Sessions/StartGuestSessionRequest.cs */
export interface StartGuestSessionRequest {
  organizationId: Guid;
  seatId: Guid;
  tariffRuleVersionId: string;
  idempotencyKey: string;
  durationMode?: string;
  durationMinutes?: number | null;
  playerAccountId?: Guid | null;
  billingMode?: string;
  tariffVersionId?: Guid | null;
  playerPackageId?: Guid | null;
  /** Anti-fraud §5.4: an explicit comp (free session). Requires a reason; routes to a session.comp audit. */
  isComp?: boolean;
  compReason?: string | null;
  /**
   * Сумма, которую оператор увидел и назвал гостю (режим prepaid_cash). Не совпала с расчётом
   * сервера (успел смениться тариф) — старт отказывает с price_changed, а не берёт другие деньги.
   */
  expectedChargeMinorUnits?: number | null;
}

/**
 * Смена номера аккаунта самим человеком, шаг первый: код уходит на НОВЫЙ номер. Владение им
 * доказывается прежде, чем он станет номером аккаунта.
 *
 * Контракт: Identity/PhoneChangeContracts.cs
 */
export interface StartPhoneChangeRequest {
  phone: string;
}

/** Контракт: Reservations/StartReservationSessionRequest.cs */
export interface StartReservationSessionRequest {
  organizationId: Guid;
  expectedVersion: number;
  tariffRuleVersionId: string;
  idempotencyKey: string;
  durationMode?: string;
  durationMinutes?: number | null;
  billingMode?: string;
  tariffVersionId?: Guid | null;
  playerPackageId?: Guid | null;
  isComp?: boolean;
  compReason?: string | null;
  expectedChargeMinorUnits?: number | null;
}

/** Контракт: Reservations/StartReservationSessionResponse.cs */
export interface StartReservationSessionResponse {
  reservation: ReservationDto;
  session: SessionCommandResponse;
}

/**
 * Обложка игры из Steam по номеру приложения — её ищет и копирует к себе сервер.
 *
 * Контракт: Media/MediaPurposeNames.cs
 */
export interface SteamCoverRequest {
  steamAppId: string;
}

/** Контракт: Inventory/StockMovementDto.cs */
export interface StockMovementDto {
  stockMovementId: Guid;
  organizationId: Guid;
  branchId: Guid;
  productId: Guid;
  movementType: string;
  quantityDelta: number;
  unitCost: MoneyDto;
  reason: string;
  createdByStaffUserId: Guid;
  createdAtUtc: IsoDateTime;
  createdByDisplayName?: string | null;
}

/** Контракт: Platform/Billing/SubscriptionListItemDto.cs */
export interface SubscriptionListItemDto {
  organizationSubscriptionId: Guid;
  organizationId: Guid;
  organizationName: string;
  organizationSlug: string;
  planCode: string;
  status: string;
  billingInterval: string;
  amountMinorUnits: number;
  currencyCode: string;
  currentPeriodEndUtc: IsoDateTime;
  nextInvoiceUtc: IsoDateTime | null;
  cancelAtPeriodEnd: boolean;
}

/** Контракт: Platform/Billing/SubscriptionPlanDto.cs */
export interface SubscriptionPlanDto {
  planCode: string;
  name: string;
  priceMinorUnits: number;
  currencyCode: string;
  billingInterval: string;
  maxBranches: number | null;
  maxDevicesPerBranch: number | null;
  maxConcurrentSessions: number | null;
  maxStaffUsersPerBranch: number | null;
  isActive: boolean;
  sortOrder: number;
  /** Цена каждого ПК сверх включённых — у тарифа за ПК; у прочих ноль. */
  pricePerDeviceMinorUnits?: number;
  includedDevices?: number;
  /** Игровых ПК на весь клуб; пусто — без предела. */
  maxDevices?: number | null;
  /** Каждая функция платформы и включена ли она этим тарифом. */
  features?: PlanFeatureDto[] | null;
  /** Сколько клубов сейчас на этом тарифе — им «применить лимиты» при правке. */
  clubs?: number;
}

/** Контракт: Tariffs/TariffCalculationResult.cs */
export interface TariffCalculationResult {
  tariffId: Guid;
  tariffVersionId: Guid;
  tariffRuleVersionId: string;
  durationMinutes: number;
  billableMinutes: number;
  amount: MoneyDto;
}

/**
 * Расписание: `AppliesOnDaysMask` — биты дней недели с понедельника (1) по воскресенье (64),
 * `0` означает «каждый день». Часы — минуты от полуночи по местному времени филиала; оба
 * `null` означают «круглые сутки», а начало больше конца — окно через полночь.
 *
 * Контракт: Tariffs/TariffDto.cs
 */
export interface TariffDto {
  tariffId: Guid;
  organizationId: Guid;
  branchId: Guid;
  name: string;
  isActive: boolean;
  createdAtUtc: IsoDateTime;
  appliesOnDaysMask?: number;
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
  /** Тариф крутится в витрине свободного ПК. */
  featuredOnPcs?: boolean;
}

/**
 * Тариф, который можно выбрать: по чём и с какими правилами считается время. `AppliesNow`
 * считает сервер по часовому поясу филиала: клиент, повторивший этот расчёт у себя, ошибётся на
 * телефоне с чужим часовым поясом и предложит утреннюю цену вечером.
 * Цену по этим полям клиент НЕ считает — за этим есть расчёт на сервере: минимальное
 * оплачиваемое время и шаг округления живут в биллинге, и вторая арифметика здесь разошлась бы
 * с настоящим списанием.
 * AppliesFromMinuteOfDay и AppliesToMinuteOfDay — окно
 * местного времени клуба, минуты от полуночи. Оба пусты — круглосуточно, начало больше конца —
 * переход через полночь.
 *
 * Контракт: Operator/TariffOptionDto.cs
 */
export interface TariffOptionDto {
  tariffId: Guid;
  tariffVersionId: Guid;
  name: string;
  tariffRuleVersionId: string;
  versionNumber: number;
  currencyCode: string;
  pricePerHourMinorUnits: number;
  minimumBillableMinutes: number;
  roundingIncrementMinutes: number;
  effectiveFromUtc: IsoDateTime;
  /** Биты дней недели с понедельника (1) по воскресенье (64); 0 — каждый день. */
  appliesOnDaysMask?: number;
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
  /**
   * Действует ли тариф прямо сейчас — по часам клуба, а не телефона. Важно там, где играть
   * начинают сию секунду; для брони на завтра ответ никакого значения не имеет.
   */
  appliesNow?: boolean;
  /** Тариф крутится в витрине свободного ПК. */
  featuredOnPcs?: boolean;
}

/**
 * Когда действует тариф: дни недели и окно местного времени филиала.
 * `AppliesOnDaysMask` — биты с понедельника (1) по воскресенье (64); `0` означает
 * «каждый день». Часы — минуты от полуночи; оба `null` означают «круглые сутки», а начало
 * больше конца — окно через полночь.
 * Расписание вынесено отдельным объектом намеренно. В запросе на изменение тарифа плоские поля
 * со значениями по умолчанию означали бы, что вызывающий, не знающий про расписание, стирает его
 * молча: PATCH, у которого пропущенное поле уничтожает данные, — ловушка. Здесь `null` у
 * всего объекта означает «не трогать», и не знать про расписание безопасно.
 *
 * Контракт: Tariffs/TariffScheduleDto.cs
 */
export interface TariffScheduleDto {
  appliesOnDaysMask?: number;
  appliesFromMinuteOfDay?: number | null;
  appliesToMinuteOfDay?: number | null;
}

/** Контракт: Tariffs/TariffVersionDto.cs */
export interface TariffVersionDto {
  tariffVersionId: Guid;
  tariffId: Guid;
  versionNumber: number;
  currencyCode: string;
  pricePerHourMinorUnits: number;
  minimumBillableMinutes: number;
  roundingIncrementMinutes: number;
  effectiveFromUtc: IsoDateTime;
  retiredAtUtc: IsoDateTime | null;
  createdAtUtc: IsoDateTime;
}

/**
 * Чаевые администратору смены с экрана итога (спека `2026-09-25-visit-tips-design.md`). Клуб их
 * включает сам; деньги уходят с кошелька игрока записью журнала `tip` и выручкой не считаются.
 *
 * Контракт: Tips/TipContracts.cs
 */
export interface TipSettingsDto {
  enabled: boolean;
}

/** Контракт: Billing/TopUpWalletRequest.cs */
export interface TopUpWalletRequest {
  organizationId: Guid;
  amount: MoneyDto;
  reason: string;
  idempotencyKey: string;
}

/**
 * Событие клуба глазами стойки: всё, включая черновики и счётчик записавшихся.
 *
 * Контракт: Tournaments/TournamentDtos.cs
 */
export interface TournamentDto {
  tournamentId: Guid;
  branchId: Guid;
  title: string;
  description: string;
  discipline: string;
  startsAtUtc: IsoDateTime;
  entryFee: MoneyDto;
  capacity: number;
  state: string;
  registeredCount: number;
  createdAtUtc: IsoDateTime;
  updatedAtUtc: IsoDateTime;
  cancelledAtUtc: IsoDateTime | null;
  cancelReason: string;
}

/**
 * Кто записался — список для стойки: по нему встречают на входе.
 *
 * Контракт: Tournaments/TournamentDtos.cs
 */
export interface TournamentParticipantDto {
  tournamentRegistrationId: Guid;
  playerAccountId: Guid;
  displayName: string;
  phoneNumber: string | null;
  entryFeePaid: MoneyDto;
  registeredAtUtc: IsoDateTime;
}

/** Контракт: Platform/Organizations/TransferOrganizationOwnerRequest.cs */
export interface TransferOrganizationOwnerRequest {
  newOwnerEmail: string;
  reason: string;
}

/** Контракт: Sessions/TransferSessionRequest.cs */
export interface TransferSessionRequest {
  targetSeatId: Guid;
  idempotencyKey: string;
  expectedVersion?: number | null;
}

/** Контракт: Platform/Billing/BillingTermsContracts.cs */
export interface UpdateBillingTermsRequest {
  trialDays: number;
  promisedPaymentDays: number;
  fallbackAfterOverdueDays: number;
}

/** Контракт: Loyalty/BirthdayGiftContracts.cs */
export interface UpdateBirthdayGiftSettingsRequest {
  enabled: boolean;
  amountMinorUnits: number;
  recentVisitDays: number;
}

/** Контракт: Branches/UpdateBranchBookingSettingsRequest.cs */
export interface UpdateBranchBookingSettingsRequest {
  organizationId: Guid;
  acceptanceMode: string;
  respondWithinMinutes: number;
  requirePrepaymentFromNewGuests: boolean;
  maxActiveReservationsForNewGuests: number;
  regularAfterVisits: number;
  holdSeatAfterStartMinutes: number;
  keepPrepaymentOnNoShow: boolean;
}

/**
 * <param name="Address">Свой сервер LANCache клуба; null — встроенный кеш на ПК администратора.</param>
 *
 * Контракт: Games/GameCacheContracts.cs
 */
export interface UpdateBranchGameCacheRequest {
  address: string | null;
  enabled?: boolean;
}

/** Контракт: Branches/UpdateBranchProfileRequest.cs */
export interface UpdateBranchProfileRequest {
  organizationId: Guid;
  name: string;
  city: string;
  description: string | null;
  address: string | null;
  phone: string | null;
  telegram: string | null;
  website: string | null;
  instagram: string | null;
  logoUrl: string | null;
  logoMediaId: Guid | null;
  timeZone: string;
  locale: string;
  workingHours: BranchWorkingHoursDayDto[];
  /**
   * Витрина клуба в приложении игрока: фото зала и точка на карте. В конце списка и с
   * умолчаниями — чтобы старый клиент, который их не шлёт, продолжал сохранять профиль.
   */
  coverImageUrl?: string | null;
  coverMediaId?: Guid | null;
  photos?: BranchPhotoDto[] | null;
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Сохранить профиль. ExpectedVersion — версия, которую человек открыл: если
 * профиль успели поменять, сохранение отказывает, а не затирает чужую правку молча.
 *
 * Контракт: Devices/ProtectionProfileContracts.cs
 */
export interface UpdateBranchProtectionProfileRequest {
  organizationId: Guid;
  expectedVersion: number;
  blockRemovableStorage: boolean;
  blockBrowserDownloads: boolean;
  blockBrowserIncognito: boolean;
  disableRunDialog: boolean;
  hiddenDrives: string[];
  urlBlocklist: string[];
  blockedWindows: BlockedWindowRuleDto[];
  clearAfterSession: string[];
  idleShutdownMinutes?: number | null;
  clubRules?: string | null;
  wakeAtMinuteOfDay?: number | null;
  shutdownAtMinuteOfDay?: number | null;
  afterSessionAction?: string;
  keepLauncherSignIns?: string[] | null;
  playerSettings?: string[] | null;
}

/** Контракт: Branches/UpdateBranchSettingsRequest.cs */
export interface UpdateBranchSettingsRequest {
  organizationId: Guid;
  requireManualDeviceApproval: boolean;
  preferredLocale: string;
}

/**
 * POST-запрос: CardNumber опционален — null/пусто сохраняет прежнюю карту, непустой заменяет.
 *
 * Контракт: Payments/DcPayLinkConfigDtos.cs
 */
export interface UpdateDcPayLinkConfigRequest {
  cardNumber: string | null;
  commentTemplate: string;
  isActive: boolean;
}

/** Контракт: Diagnostics/BranchDiagnosticsDto.cs */
export interface UpdateDiagnosticsSummaryDto {
  activeRollouts: number;
  installingDevices: number;
  failedDevices: number;
  rollbackDevices: number;
  recentFailures: FailedUpdateDiagnosticsDto[];
}

/**
 * POST request. HashKey is optional: null/empty keeps the stored secret, a non-empty value
 * replaces it. All four fields present (with a stored-or-supplied hash key) → Status "configured".
 *
 * Контракт: Payments/EskhataMerchantConfigDtos.cs
 */
export interface UpdateEskhataMerchantConfigRequest {
  baseUrl: string;
  companyId: string;
  merchantId: number;
  hashKey: string | null;
}

/** Контракт: Loyalty/UpdateLoyaltySettingsRequest.cs */
export interface UpdateLoyaltySettingsRequest {
  topUpEnabled: boolean;
  topUpPercentBasisPoints: number;
  shopEnabled: boolean;
  shopPercentBasisPoints: number;
  sessionEnabled: boolean;
  sessionPercentBasisPoints: number;
  cashbackCapMinorUnits: number;
  minimumSourceMinorUnits: number;
}

/**
 * Содержимое файла манифеста: полный список файлов компонента этой версии. Файл лежит в хранилище
 * пакетов, а не едет через API; подписан он через UpdateManifestDto.
 *
 * Контракт: Updates/UpdateManifestDocument.cs
 */
export interface UpdateManifestDocument {
  schema: number;
  component: string;
  version: string;
  channel: string;
  blobBaseUri: string;
  files: UpdateManifestFileEntry[];
}

/**
 * Где лежит манифест файлов пакета и чем он подписан. Манифест — дельта-путь рядом с полным MSI:
 * агент сверяет файлы на диске с манифестом и докачивает только отличающиеся. Подпись пакета
 * (UpdatePackageSignaturePayload) этим не меняется: старые агенты поле не читают и
 * ставят MSI, как раньше.
 *
 * Контракт: Updates/UpdateManifestDto.cs
 */
export interface UpdateManifestDto {
  uri: string;
  sha256: string;
  sizeBytes: number;
  signature: string;
  signatureAlgorithm: string;
}

/**
 * Один файл версии. `Root` — какая папка установки (agent-service, setup-wizard,
 * player-shell, organization-admin), `Path` — путь внутри неё с «/». Тело файла лежит в
 * хранилище по UpdateManifestLayout.BlobObjectKey в сжатом виде.
 *
 * Контракт: Updates/UpdateManifestDocument.cs
 */
export interface UpdateManifestFileEntry {
  root: string;
  path: string;
  sha256: string;
  sizeBytes: number;
  compressedSizeBytes: number;
}

/**
 * Имя и язык человека — ровно те два поля, которые спрашиваются при регистрации. PIN сюда не
 * входит: его задают позже и в ту секунду, когда он впервые нужен.
 *
 * Контракт: Identity/RegistrationContracts.cs
 */
export interface UpdateMyProfileRequest {
  displayName: string | null;
  preferredLocale: string | null;
}

/** Контракт: News/UpdateNewsItemRequest.cs */
export interface UpdateNewsItemRequest {
  branchId: Guid | null;
  title: string;
  body: string;
  imageUrl: string | null;
  isPublished: boolean;
  publishAtUtc: IsoDateTime | null;
  expiresAtUtc: IsoDateTime | null;
  showOnPcs?: boolean;
}

/** Контракт: Updates/UpdateOrganizationAdminUpdatePreferenceRequest.cs */
export interface UpdateOrganizationAdminUpdatePreferenceRequest {
  organizationId: Guid;
  maintenanceWindowStart: IsoTime;
  maintenanceWindowEnd: IsoTime;
}

/**
 * Оформление клуба: логотип и цвет. Поля у организации были с самого начала и читались публичной
 * витриной и приложением игрока, но записать их было нечем — единственное присвоение жило в сидере
 * для разработки.
 *
 * Контракт: Branding/UpdateOrganizationBrandingRequest.cs
 */
export interface UpdateOrganizationBrandingRequest {
  logoUrl: string | null;
  accentColor: string | null;
}

/** Контракт: Platform/Organizations/UpdateOrganizationLimitsRequest.cs */
export interface UpdateOrganizationLimitsRequest {
  limits: OrganizationLimitsDto;
}

/** Контракт: Platform/Organizations/UpdateOrganizationProfileRequest.cs */
export interface UpdateOrganizationProfileRequest {
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  legalDetails: string | null;
}

/** Контракт: Platform/Organizations/UpdateOrganizationStatusRequest.cs */
export interface UpdateOrganizationStatusRequest {
  status: string;
  reason: string;
}

/** Контракт: Platform/SupportNotes/UpdateOrganizationSupportNoteRequest.cs */
export interface UpdateOrganizationSupportNoteRequest {
  body: string;
}

/**
 * <param name="Channel">Канал клуба; null или пусто: как при установке ПК (`Install:UpdateChannel`).</param>
 * <param name="PinnedClientVersion">Версия, выше которой клубу ничего не предлагается; null снимает закрепление.</param>
 *
 * Контракт: Platform/Organizations/UpdateOrganizationUpdateChannelRequest.cs
 */
export interface UpdateOrganizationUpdateChannelRequest {
  channel: string | null;
  pinnedClientVersion: string | null;
}

/**
 * `Hours` не передан — часы действия остаются прежними: снятие пакета с продажи не должно
 * требовать знания о часах. Передан с пустыми полями — пакет снова действует круглые сутки.
 *
 * Контракт: Packages/UpdatePackageDefinitionRequest.cs
 */
export interface UpdatePackageDefinitionRequest {
  organizationId: Guid;
  name: string;
  price: MoneyDto;
  includedSeconds: number;
  bonusSeconds: number;
  expiresAfterDays: number;
  isActive: boolean;
  hours?: PackageHoursDto | null;
}

/** Контракт: Updates/UpdatePackageDto.cs */
export interface UpdatePackageDto {
  updatePackageId: Guid;
  organizationId: Guid;
  branchId: Guid;
  component: string;
  version: string;
  channel: string;
  artifactUri: string;
  sha256: string;
  signature: string;
  signatureAlgorithm: string;
  sizeBytes: number;
  state: string;
  releaseNotes: string;
  createdAtUtc: IsoDateTime;
  manifest?: UpdateManifestDto | null;
}

/** Контракт: Updates/UpdatePackageStateChangeRequest.cs */
export interface UpdatePackageStateChangeRequest {
  organizationId: Guid;
  state: string;
  reason: string;
}

/** Контракт: Platform/Billing/UpdatePlanRequest.cs */
export interface UpdatePlanRequest {
  name: string;
  priceMinorUnits: number;
  currencyCode: string;
  billingInterval: string;
  maxBranches: number | null;
  maxDevicesPerBranch: number | null;
  maxConcurrentSessions: number | null;
  maxStaffUsersPerBranch: number | null;
  isActive: boolean;
  sortOrder: number;
  /** Не переданы — остаются прежними: старый редактор тарифов о них не знает. */
  pricePerDeviceMinorUnits?: number | null;
  includedDevices?: number | null;
  /** Не передан — остаётся прежним; снять предел — RemoveMaxDevices. */
  maxDevices?: number | null;
  removeMaxDevices?: boolean;
  /** Передан — заменяет набор функций тарифа целиком. */
  includedFeatures?: string[] | null;
  /**
   * Клубы на этом тарифе получают его новые лимиты. Без отметки лимиты клубов не меняются:
   * платформа могла задать клубу свои.
   */
  applyLimitsToClubs?: boolean;
}

/** Контракт: Platform/Auth/PlatformAdminDirectoryContracts.cs */
export interface UpdatePlatformAdminRequest {
  role: string | null;
  isActive: boolean | null;
}

/** Контракт: Platform/Auth/PlatformRoleContracts.cs */
export interface UpdatePlatformRoleRequest {
  displayName: string;
  description: string;
  permissions: string[];
}

/** Контракт: Players/UpdatePlayerAccountRequest.cs */
export interface UpdatePlayerAccountRequest {
  organizationId: Guid;
  displayName: string;
  phoneNumber: string | null;
}

/**
 * Player-editable profile fields. Both optional; null means "leave unchanged".
 *
 * Контракт: Players/UpdatePlayerProfileRequest.cs
 */
export interface UpdatePlayerProfileRequest {
  preferredLocale: string | null;
  marketingOptIn: boolean | null;
}

/**
 * Сохранить «Мои настройки» целиком: что не прислано — сбрасывается к «как у клуба».
 *
 * Контракт: Players/PlayerShellPreferencesContracts.cs
 */
export interface UpdatePlayerShellPreferencesRequest {
  mouseSpeed: number | null;
  mouseAcceleration: boolean | null;
  mouseSwapButtons: boolean | null;
  doubleClickMs: number | null;
  volume: number | null;
  micMuted: boolean | null;
  keyboardLayout: string | null;
  locale: string | null;
  favoriteGames: string[] | null;
  recentGames: string[] | null;
  rememberLauncherSignIns: boolean;
}

/**
 * Показывать ли друзьям, что я сейчас в зале.
 *
 * Контракт: Friends/FriendDtos.cs
 */
export interface UpdatePresenceVisibilityRequest {
  showsPresence: boolean;
}

/**
 * Правка категории: имя и видимость на стойке. Оба поля необязательны — присланное меняется,
 * пропущенное остаётся как было, поэтому переименование не гасит категорию заодно.
 * Ключа идемпотентности здесь нет намеренно: повтор приводит к тому же состоянию, а денег
 * операция не двигает — в отличие от создания, где повтор завёл бы вторую категорию.
 *
 * Контракт: Pos/UpdateProductCategoryRequest.cs
 */
export interface UpdateProductCategoryRequest {
  organizationId: Guid;
  name?: string | null;
  isActive?: boolean | null;
}

/** Контракт: Pos/UpdateProductRequest.cs */
export interface UpdateProductRequest {
  organizationId: Guid;
  categoryId: Guid;
  name: string;
  sku: string;
  price: MoneyDto;
  trackStock: boolean;
  allowNegativeStock: boolean;
  isActive: boolean;
  reorderThreshold?: number;
  availableInShell?: boolean;
  /** Товар крутится в витрине свободного ПК. */
  featuredOnPcs?: boolean;
  /** Фото товара: адрес загрузки с назначением product-image. Пусто — без фото. */
  imageUrl?: string | null;
}

/** Контракт: Loyalty/ReferralContracts.cs */
export interface UpdateReferralSettingsRequest {
  enabled: boolean;
  referrerBonusMinorUnits: number;
  inviteeBonusMinorUnits: number;
  minimumTopUpMinorUnits: number;
  claimWindowDays: number;
  maxRewardedPerReferrer: number;
}

/**
 * Правка рассылки: частота и пауза. Оба поля необязательны — присланное меняется,
 * пропущенное остаётся как было.
 * Пауза, а не удаление: уйти в отпуск на две недели и не получать письма — не то же самое,
 * что отказаться от рассылки совсем и заводить её заново.
 *
 * Контракт: Reports/ReportScheduleContracts.cs
 */
export interface UpdateReportScheduleRequest {
  organizationId: Guid;
  frequency?: string | null;
  isActive?: boolean | null;
}

/** Контракт: Reservations/ReservationRequests.cs */
export interface UpdateReservationRequest {
  organizationId: Guid;
  playerAccountId: Guid | null;
  seatId: Guid | null;
  customerName: string | null;
  phoneNumber: string | null;
  startsAtUtc: IsoDateTime | null;
  durationMinutes: number | null;
  source: string | null;
  note: string | null;
  expectedVersion: number;
}

/** Контракт: Updates/UpdateRolloutDto.cs */
export interface UpdateRolloutDto {
  updateRolloutId: Guid;
  organizationId: Guid;
  branchId: Guid;
  updatePackageId: Guid;
  component: string;
  version: string;
  channel: string;
  state: string;
  targetKind: string;
  targetDeviceIds: Guid[];
  batchPercent: number;
  createdAtUtc: IsoDateTime;
  startsAtUtc: IsoDateTime;
  completedAtUtc: IsoDateTime | null;
}

/** Контракт: Updates/UpdateRolloutStateChangeRequest.cs */
export interface UpdateRolloutStateChangeRequest {
  organizationId: Guid;
  state: string;
  reason: string;
}

/** Контракт: Updates/UpdateRolloutStatusDto.cs */
export interface UpdateRolloutStatusDto {
  updateRolloutId: Guid;
  organizationId: Guid;
  branchId: Guid;
  updatePackageId: Guid;
  component: string;
  version: string;
  channel: string;
  state: string;
  targetKind: string;
  targetDeviceIds: Guid[];
  batchPercent: number;
  createdAtUtc: IsoDateTime;
  startsAtUtc: IsoDateTime;
  completedAtUtc: IsoDateTime | null;
  deviceStatuses: DeviceUpdateStatusSnapshotDto[];
}

/** Контракт: Layout/UpdateSeatRequest.cs */
export interface UpdateSeatRequest {
  organizationId: Guid;
  zoneId: Guid;
  name: string;
  sortOrder: number;
}

/** Контракт: Identity/UpdateStaffUserProfileRequest.cs */
export interface UpdateStaffUserProfileRequest {
  organizationId: Guid;
  userName: string;
  displayName: string;
}

/** Контракт: Identity/UpdateStaffUserRolesRequest.cs */
export interface UpdateStaffUserRolesRequest {
  organizationId: Guid;
  roleNames: string[];
}

/** Контракт: Identity/UpdateStaffUserStateRequest.cs */
export interface UpdateStaffUserStateRequest {
  organizationId: Guid;
  isActive: boolean;
}

/** Контракт: Platform/Billing/UpdateSubscriptionRequest.cs */
export interface UpdateSubscriptionRequest {
  planCode: string | null;
  billingInterval: string | null;
  status: string | null;
  cancelAtPeriodEnd: boolean | null;
  amountMinorUnits: number | null;
  currentPeriodEndUtc: IsoDateTime | null;
  paymentGraceUntilUtc: IsoDateTime | null;
  clearPaymentGrace?: boolean | null;
  discountPercent?: number | null;
  discountAmountMinorUnits?: number | null;
  discountUntilUtc?: IsoDateTime | null;
  discountReason?: string | null;
  clearDiscount?: boolean | null;
}

/**
 * `Schedule` не передан — расписание остаётся прежним. Снятие тарифа с продажи и
 * переименование не должны требовать от вызывающего знания о часах. Так же и
 * `FeaturedOnPcs`: не передан — отметка в витрине не меняется.
 *
 * Контракт: Tariffs/UpdateTariffRequest.cs
 */
export interface UpdateTariffRequest {
  organizationId: Guid;
  name: string;
  isActive: boolean;
  schedule?: TariffScheduleDto | null;
  featuredOnPcs?: boolean | null;
}

/** Контракт: Tariffs/UpdateTariffVersionRequest.cs */
export interface UpdateTariffVersionRequest {
  organizationId: Guid;
  currencyCode: string;
  pricePerHourMinorUnits: number;
  minimumBillableMinutes: number;
  roundingIncrementMinutes: number;
  effectiveFromUtc: IsoDateTime;
  isActive: boolean;
}

/** Контракт: Tips/TipContracts.cs */
export interface UpdateTipSettingsRequest {
  enabled: boolean;
}

/**
 * Правка события. Незаполненное поле означает «оставить как было» — стойка правит одну строку,
 * а не переписывает событие целиком.
 *
 * Контракт: Tournaments/TournamentDtos.cs
 */
export interface UpdateTournamentRequest {
  title?: string | null;
  description?: string | null;
  discipline?: string | null;
  startsAtUtc?: IsoDateTime | null;
  entryFeeMinorUnits?: number | null;
  capacity?: number | null;
}

/** Контракт: Layout/UpdateZoneRequest.cs */
export interface UpdateZoneRequest {
  organizationId: Guid;
  name: string;
  sortOrder: number;
  hardwareSummary?: string | null;
}

/** Контракт: Media/UploadedMediaDto.cs */
export interface UploadedMediaDto {
  mediaId: Guid;
  url: string;
  contentType: string;
  sizeBytes: number;
}

/** Контракт: Ads/AdContracts.cs */
export interface UpsertAdCampaignRequest {
  advertiserId: Guid;
  name: string;
  category: string;
  startsAtUtc: IsoDateTime;
  endsAtUtc: IsoDateTime;
  cities: string[] | null;
  organizationIds: Guid[] | null;
  compliance?: AdCampaignComplianceDto | null;
}

/** Контракт: Ads/AdContracts.cs */
export interface UpsertAdCreativeRequest {
  title: string;
  body: string | null;
  imageUrl: string | null;
  titleRu?: string | null;
  bodyRu?: string | null;
}

/** Контракт: Ads/AdContracts.cs */
export interface UpsertAdvertiserRequest {
  name: string;
  contact: string | null;
  legalName?: string | null;
  taxId?: string | null;
  address?: string | null;
}

/** Контракт: Games/GameLibraryContracts.cs */
export interface UpsertBranchGameRequest {
  organizationId: Guid;
  catalogGameId: Guid | null;
  name: string;
  genre: string | null;
  minAge: number | null;
  launchKind: string;
  launchTarget: string | null;
  executablePath: string | null;
  arguments: string | null;
  availableWithoutSession: boolean;
  isEnabled: boolean;
  launchOnSessionStart?: boolean;
  /** Только для своей игры клуба: у игры из каталога признак каталожный. */
  hasAntiCheat?: boolean;
  inGameAccess?: string;
}

/** Контракт: Games/GameLibraryContracts.cs */
export interface UpsertCatalogGameRequest {
  name: string;
  description: string | null;
  genre: string | null;
  minAge: number | null;
  launchKind: string;
  launchTarget: string | null;
  coverUrl: string | null;
  isPublished: boolean;
  hasAntiCheat?: boolean;
  inGameAccess?: string;
}

/** Контракт: Platform/Billing/VoidInvoiceRequest.cs */
export interface VoidInvoiceRequest {
  reason: string;
}

/** Контракт: Pos/VoidPosSaleRequest.cs */
export interface VoidPosSaleRequest {
  organizationId: Guid;
  reason: string;
  idempotencyKey: string;
}

/**
 * <param name="Name">Буква тома: «C:».</param>
 *
 * Контракт: Devices/DeviceHealthContracts.cs
 */
export interface VolumeSpaceDto {
  name: string;
  freeGb: number;
  sizeGb: number;
  isSystem: boolean;
}

/**
 * Готовность к включению по сети, которую агент наводит сам: «быстрый запуск» Windows выключен и сетевая карта
 * вправе будить ПК. null — не удалось прочитать. Пробуждение в BIOS отсюда не видно.
 *
 * Контракт: Devices/DeviceHealthContracts.cs
 */
export interface WakeOnLanReadinessDto {
  fastStartupOff: boolean | null;
  nicWakeEnabled: boolean | null;
}

/**
 * Деньги игрока в одном клубе: сколько можно потратить, сколько придержано под брони, сколько он
 * должен.
 * WalletBalance — доступный остаток, и он таким и остаётся: заморозка под бронь
 * из него уже вычтена, потому что холд и есть отрицательная запись журнала.
 * HeldBalance ничего не переносит и не пересчитывает — оно объясняет, куда
 * делась часть остатка.
 * Это ответ на денежную операцию, и он отдельно от `PlayerDashboardDto` намеренно: идущей
 * сессии здесь нет, и делать вид, что она просто «пустая», значит однажды показать «сессии нет»
 * там, где она есть.
 *
 * Контракт: Billing/WalletSummaryDto.cs
 */
export interface WalletSummaryDto {
  playerAccountId: Guid;
  walletBalance: MoneyDto;
  heldBalance: MoneyDto;
  debtBalance: MoneyDto;
  recentEntries: LedgerEntryDto[];
}

/**
 * Зал и его места. HardwareSummary — необязательный хвост: новое поле не должно
 * ломать позиционные вызовы, которых у этого контракта хватает и в Windows-проектах.
 *
 * Контракт: Layout/ZoneDto.cs
 */
export interface ZoneDto {
  zoneId: Guid;
  organizationId: Guid;
  branchId: Guid;
  name: string;
  sortOrder: number;
  createdAtUtc: IsoDateTime;
  seats: SeatDto[];
  hardwareSummary?: string | null;
}
