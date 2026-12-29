import {
  BillingErrorCodeNames,
  ClubPlanErrorCodeNames,
  CommonErrorCodeNames,
  ConsoleSeatErrorCodeNames,
  DeviceCommandErrorCodeNames,
  DeviceEnrollmentErrorCodeNames,
  GameLibraryErrorCodeNames,
  InventoryErrorCodeNames,
  LayoutErrorCodeNames,
  OrganizationSuspendedErrorNames,
  PackageErrorCodeNames,
  PlanLimitNames,
  PlayerCardErrorCodeNames,
  PosErrorCodeNames,
  ProtectionProfileErrorCodeNames,
  ReservationErrorCodeNames,
  SessionErrorCodeNames,
  ShiftErrorCodeNames,
  ShopOrderErrorCodeNames,
  StaffInviteErrorCodeNames,
  StaffManagementErrorCodeNames,
  StaffTelegramErrorCodeNames,
  TariffErrorCodeNames,
  TipErrorCodeNames
} from '@afk4/contracts';
import { formatMinorUnits, SHARED_ERROR_CODE_KEYS, retryCanHelp as statusRetryCanHelp, statusErrorKey } from '@afk4/i18n';
import type { MessageKey } from '@afk4/i18n';
import { PlatformApiError } from './platformApi';

type TFn = (key: MessageKey, values?: Record<string, string | number>) => string;

export interface OperatorErrorProjection {
  title: string;
  detail: string;
  // Поможет ли «Повторить». Экран, который рисует отказ загрузки, показывает кнопку только по
  // этому признаку: под отказом, который повтор не исправит, она обещает то, чего не будет.
  retryCanHelp: boolean;
  // К кому идти, когда не хватает прав: единственное настоящее действие в этом случае.
  accessHint?: string;
}

/**
 * Отказ по правам, который приложение проверило само, не дойдя до сервера.
 *
 * Отдельный класс, а не голый Error: проекция отличает его от прочих сообщений приложения так же,
 * как 403 сервера, — без «Повторить» и с подсказкой, к кому идти за доступом.
 */
export class PermissionRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionRefusal';
  }
}

const codeMessageKeys = {
  // Тариф: отказы «Сеть → Подписка». Раньше любой из них выходил как «данные изменились».
  [ClubPlanErrorCodeNames.TrialUsed]: 'op.error.code.planTrialUsed',
  [ClubPlanErrorCodeNames.TrialUnavailable]: 'op.error.code.planTrialUnavailable',
  [ClubPlanErrorCodeNames.OverdueInvoices]: 'op.error.code.planOverdueInvoices',
  [ClubPlanErrorCodeNames.NothingToPromise]: 'op.error.code.planNothingToPromise',
  [ClubPlanErrorCodeNames.PromiseUsed]: 'op.error.code.planPromiseUsed',
  [ClubPlanErrorCodeNames.PromiseUnavailable]: 'op.error.code.planPromiseUnavailable',
  [ClubPlanErrorCodeNames.AlreadyOnPlan]: 'op.error.code.planAlreadyOnPlan',
  [ClubPlanErrorCodeNames.TooManyDevices]: 'op.error.code.planDevicesTooMany',
  [ClubPlanErrorCodeNames.UnknownDevice]: 'op.error.code.planDeviceUnknown',
  // Чаевые смены.
  [TipErrorCodeNames.ShiftClosed]: 'op.error.code.tipShiftClosed',
  [TipErrorCodeNames.AlreadyReversed]: 'op.error.code.tipAlreadyReversed',
  [TipErrorCodeNames.NothingToPay]: 'op.error.code.tipNothingToPay',
  [TipErrorCodeNames.AlreadyPaidOut]: 'op.error.code.tipAlreadyPaidOut',
  [TipErrorCodeNames.NoOpenShift]: 'op.error.code.tipNoOpenShift',
  // Библиотека игр и консоли.
  [GameLibraryErrorCodeNames.LibraryFull]: 'op.error.code.gameLibraryFull',
  [GameLibraryErrorCodeNames.CatalogGameNotFound]: 'op.error.code.catalogGameNotFound',
  [GameLibraryErrorCodeNames.InvalidInGameAccess]: 'op.error.code.invalidInGameAccess',
  [ConsoleSeatErrorCodeNames.SeatTaken]: 'op.error.code.consoleSeatTaken',
  [ConsoleSeatErrorCodeNames.SeatNotFound]: 'op.error.code.consoleSeatNotFound',
  ...SHARED_ERROR_CODE_KEYS,
  // Двое правили профиль защиты одновременно: второму нужно перечитать, а не затереть первого.
  [ProtectionProfileErrorCodeNames.VersionConflict]: 'op.error.code.protectionProfileConflict',
  // Действие после сессии, лаунчер или группа настроек, которых сервер не знает: экран старше сервера.
  [ProtectionProfileErrorCodeNames.InvalidSessionPolicy]: 'op.error.code.protectionSessionPolicy',
  [ShiftErrorCodeNames.OpenShiftRequired]: 'op.error.code.openShiftRequired',
  [PosErrorCodeNames.InvalidPaymentSplit]: 'op.error.code.invalidPaymentSplit',
  [PosErrorCodeNames.MixedCurrency]: 'op.error.code.mixedCurrency',
  [BillingErrorCodeNames.InsufficientFunds]: 'op.error.code.insufficientFunds',
  [PosErrorCodeNames.PlayerRequiredForWallet]: 'op.error.code.playerRequiredForWallet',
  [PosErrorCodeNames.OutOfStock]: 'op.error.code.outOfStock',
  [CommonErrorCodeNames.OrganizationMismatch]: 'op.error.code.organizationMismatch',
  [ReservationErrorCodeNames.NotFound]: 'op.error.code.reservationNotFound',
  [ReservationErrorCodeNames.ConfirmationRequired]: 'op.error.code.reservationConfirmationRequired',
  [ReservationErrorCodeNames.AlreadyStarted]: 'op.error.code.reservationAlreadyStarted',
  [ReservationErrorCodeNames.Expired]: 'op.error.code.reservationExpired',
  [SessionErrorCodeNames.SeatUnavailable]: 'op.error.code.seatUnavailable',
  // Команды ПК: сервер отказывает по правилу, и повтор его не изменит — нужно действие человека.
  [DeviceCommandErrorCodeNames.ActiveSession]: 'op.error.code.deviceHasActiveSession',
  [DeviceCommandErrorCodeNames.WakeTargetUnknown]: 'op.error.code.wakeTargetUnknown',
  [DeviceCommandErrorCodeNames.NoWakeHelper]: 'op.error.code.noWakeHelper',
  [DeviceCommandErrorCodeNames.InvalidPayload]: 'op.error.code.invalidCommandPayload',
  // Клуб сам закрыл этот ПК на обслуживание: «место недоступно» не сказало бы, что делать дальше.
  [SessionErrorCodeNames.DeviceInMaintenance]: 'op.error.code.deviceInMaintenance',
  [CommonErrorCodeNames.VersionConflict]: 'op.error.code.versionConflict',
  // Два действия встретились на сервере: это не принято, свежий запрос увидит, чем кончилось первое.
  [CommonErrorCodeNames.ConcurrentChange]: 'op.error.code.versionConflict',
  [CommonErrorCodeNames.TooLong]: 'op.error.code.tooLong',
  [CommonErrorCodeNames.InvalidRequest]: 'error.status.invalid',
  [CommonErrorCodeNames.ServerError]: 'error.status.server',
  // Сессию изменили с тех пор, как оператор её открыл. Отдельно от version_conflict: там речь про
  // бронь, и оператору полезно знать, что именно устарело.
  [SessionErrorCodeNames.StaleVersion]: 'op.error.code.staleSessionVersion',
  [CommonErrorCodeNames.IdempotencyKeyRequired]: 'op.error.code.idempotencyKeyRequired',
  [CommonErrorCodeNames.IdempotencyConflict]: 'op.error.code.idempotencyConflict',
  [SessionErrorCodeNames.StartInvalid]: 'op.error.code.sessionStartInvalid',
  [SessionErrorCodeNames.StartConflict]: 'op.error.code.sessionStartConflict',
  [PlanLimitNames.ReachedCode]: 'op.error.code.planLimitReached',
  [PlanLimitNames.DeviceOutsidePlanCode]: 'op.error.code.deviceOutsidePlan',
  // Киоск снят — ПК не игровое место: посадка, бронь и команды для игрока закрыты, пока его не
  // вернут в зал мастером установки.
  [DeviceCommandErrorCodeNames.KioskRemoved]: 'op.error.code.deviceKioskRemoved',
  // Касса и смены: до сих пор эти отказы не имели машинного имени, и кассир видел на экране
  // английскую фразу сервера вместе с сырым телом ответа.
  [ShiftErrorCodeNames.AlreadyOpen]: 'op.error.code.shiftAlreadyOpen',
  [ShiftErrorCodeNames.AlreadyClosed]: 'op.error.code.shiftAlreadyClosed',
  [ShiftErrorCodeNames.CurrencyMismatch]: 'op.error.code.shiftCurrencyMismatch',
  [ShiftErrorCodeNames.SignOffRequired]: 'op.error.code.shiftSignOffRequired',
  [ShiftErrorCodeNames.SignOffMustDiffer]: 'op.error.code.shiftSignOffMustDiffer',
  [ShiftErrorCodeNames.SignOffNotAuthorized]: 'op.error.code.shiftSignOffNotAuthorized',
  [ShiftErrorCodeNames.SignOffPinRequired]: 'op.error.code.shiftSignOffPinRequired',
  [ShiftErrorCodeNames.SignOffPinInvalid]: 'op.error.code.shiftSignOffPinInvalid',
  [ShiftErrorCodeNames.SignOffReasonRequired]: 'op.error.code.shiftSignOffReasonRequired',
  [ShiftErrorCodeNames.CashMovementNeedsOpenShift]: 'op.error.code.cashMovementNeedsOpenShift',
  [TariffErrorCodeNames.NameTaken]: 'op.error.code.tariffNameTaken',
  [TariffErrorCodeNames.VersionInUse]: 'op.error.code.tariffVersionInUse',
  // Деньги игрока: возврат больше остатка, короткая причина коррекции, платёж больше долга,
  // повторное имя пакета — до сих пор эти отказы шли на экран английской фразой сервера.
  [BillingErrorCodeNames.RefundExceedsRemaining]: 'op.error.code.refundExceedsRemaining',
  [BillingErrorCodeNames.CorrectionReasonTooShort]: 'op.error.code.correctionReasonTooShort',
  [BillingErrorCodeNames.DebtPaymentExceedsBalance]: 'op.error.code.debtPaymentExceedsBalance',
  [BillingErrorCodeNames.PackageAlreadyUsed]: 'op.error.code.packageAlreadyUsed',
  [BillingErrorCodeNames.PackageRefundWholeOnly]: 'op.error.code.packageRefundWholeOnly',
  [BillingErrorCodeNames.MoneyCapExceeded]: 'op.error.code.moneyCapExceeded',
  [BillingErrorCodeNames.SelfApprovalForbidden]: 'op.error.code.selfApprovalForbidden',
  [InventoryErrorCodeNames.StockChanged]: 'op.error.code.stockChanged',
  [ShiftErrorCodeNames.CashOutExceedsDrawer]: 'op.error.code.cashOutExceedsDrawer',
  // Номер подшитой карточки принадлежит аккаунту AFK4: клуб его не меняет.
  [PlayerCardErrorCodeNames.PhoneOwnedByPerson]: 'op.error.code.phoneOwnedByPerson',
  [PackageErrorCodeNames.NameTaken]: 'op.error.code.packageNameTaken',
  // Действия над идущей сессией: карта пола обновляется по SignalR, но между тем, что видит
  // стойка, и тем, что уже случилось на сервере, есть зазор — до сих пор отказ там был просто
  // «данные не приняты».
  [SessionErrorCodeNames.NotExtendable]: 'op.error.code.sessionNotExtendable',
  [SessionErrorCodeNames.NotTransferable]: 'op.error.code.sessionNotTransferable',
  [SessionErrorCodeNames.NotPausable]: 'op.error.code.sessionNotPausable',
  [SessionErrorCodeNames.NotResumable]: 'op.error.code.sessionNotResumable',
  [SessionErrorCodeNames.NotEndable]: 'op.error.code.sessionNotEndable',
  [SessionErrorCodeNames.NotCheckoutable]: 'op.error.code.sessionNotCheckoutable',
  [SessionErrorCodeNames.UnpaidReasonRequired]: 'op.error.code.unpaidReasonRequired',
  // Продление и старт по условиям сессии: отказ называет причину, а не просит «проверить ввод».
  [BillingErrorCodeNames.InsufficientPackageTime]: 'op.error.code.insufficientPackageTime',
  [TariffErrorCodeNames.OutsideItsHours]: 'op.error.code.tariffOutsideItsHours',
  [PackageErrorCodeNames.OutsideItsHours]: 'op.error.code.packageOutsideItsHours',
  [SessionErrorCodeNames.CheckoutSplitMismatch]: 'op.error.code.checkoutSplitMismatch',
  // Гость платит наличными у стойки: сумма, названная гостю, или режим не сошлись с сервером.
  [SessionErrorCodeNames.PriceChanged]: 'op.error.code.priceChanged',
  [SessionErrorCodeNames.CashBillingGuestOnly]: 'op.error.code.cashBillingGuestOnly',
  // Касса: чек могли оплатить или аннулировать в другом окне, категорию скрыли, пока чек
  // собирали. Каталог склада: имя категории, артикул или штрихкод уже заняты.
  [PosErrorCodeNames.NotVoidable]: 'op.error.code.posSaleNotVoidable',
  [PosErrorCodeNames.SelfRefundWindowClosed]: 'op.error.code.posSaleSelfRefundWindowClosed',
  [PosErrorCodeNames.NotRefundable]: 'op.error.code.posSaleNotRefundable',
  [PosErrorCodeNames.CategoryHidden]: 'op.error.code.productCategoryHidden',
  [PosErrorCodeNames.SaleNotPayable]: 'op.error.code.saleNotPayable',
  [InventoryErrorCodeNames.CategoryNameTaken]: 'op.error.code.productCategoryNameTaken',
  [InventoryErrorCodeNames.SkuTaken]: 'op.error.code.productSkuTaken',
  [InventoryErrorCodeNames.BarcodeAlreadyBound]: 'op.error.code.barcodeAlreadyBound',
  // Брони: отказ почти всегда про состояние, которое успело измениться, — сосед подтвердил её
  // раньше, гость уже сидит, заявку уже отклонили. Дальше оператор делает разное, поэтому
  // отличать их нужно, а не сводить к одному «не получилось».
  [ReservationErrorCodeNames.NotPending]: 'op.error.code.reservationNotPending',
  [ReservationErrorCodeNames.NotChangeable]: 'op.error.code.reservationNotChangeable',
  [ReservationErrorCodeNames.NotSeatable]: 'op.error.code.reservationNotSeatable',
  [ReservationErrorCodeNames.SeatRequired]: 'op.error.code.reservationSeatRequired',
  [ReservationErrorCodeNames.NotCancellable]: 'op.error.code.reservationNotCancellable',
  [ReservationErrorCodeNames.CancelReasonRequired]: 'op.error.code.reservationCancelReasonRequired',
  [ReservationErrorCodeNames.NotRejectable]: 'op.error.code.reservationNotRejectable',
  [ReservationErrorCodeNames.RefusalNoteRequired]: 'op.error.code.reservationRefusalNoteRequired',
  [ReservationErrorCodeNames.RejectReasonUnsupported]: 'op.error.code.reservationRejectReasonUnsupported',
  [ReservationErrorCodeNames.NoShowNotAllowed]: 'op.error.code.reservationNoShowNotAllowed',
  // Соседняя смена подтвердила бронь на то же место и время быстрее, чем этот экран.
  [ReservationErrorCodeNames.SeatBooked]: 'op.error.code.reservationSeatBooked',
  // Схема залов: владелец правит её редко и без опыта, поэтому отказ называет следующий шаг
  // («сначала перенесите ПК»), а не только запрет. Раньше здесь была английская фраза сервера.
  [LayoutErrorCodeNames.ZoneNotFound]: 'op.error.code.layoutZoneNotFound',
  [LayoutErrorCodeNames.ZoneNameTaken]: 'op.error.code.layoutZoneNameTaken',
  [LayoutErrorCodeNames.ZoneNotEmpty]: 'op.error.code.layoutZoneNotEmpty',
  [LayoutErrorCodeNames.SeatNotFound]: 'op.error.code.layoutSeatNotFound',
  [LayoutErrorCodeNames.SeatNameTaken]: 'op.error.code.layoutSeatNameTaken',
  [LayoutErrorCodeNames.SeatHasDevice]: 'op.error.code.layoutSeatHasDevice',
  [LayoutErrorCodeNames.SeatHasSessionHistory]: 'op.error.code.layoutSeatHasSessionHistory',
  // Очередь новых ПК: решение уже приняли в другом окне или устройство давно удалено.
  [DeviceEnrollmentErrorCodeNames.NotApprovable]: 'op.error.code.deviceNotApprovable',
  [DeviceEnrollmentErrorCodeNames.AlreadyApproved]: 'op.error.code.deviceAlreadyApproved',
  [DeviceEnrollmentErrorCodeNames.AlreadyRemoved]: 'op.error.code.deviceAlreadyRemoved',
  [DeviceCommandErrorCodeNames.UnknownType]: 'op.error.code.unknownCommandType',
  // Сотрудники: отказы по правилу. Текст говорит, кто может сделать это вместо человека.
  [StaffManagementErrorCodeNames.RemoveSelf]: 'op.error.code.staffRemoveSelf',
  [StaffManagementErrorCodeNames.RemoveOwner]: 'op.error.code.staffRemoveOwner',
  [StaffManagementErrorCodeNames.TargetOutranks]: 'op.error.code.staffTargetOutranks',
  [StaffManagementErrorCodeNames.DeactivateSelf]: 'op.error.code.staffDeactivateSelf',
  [StaffInviteErrorCodeNames.UserNameTaken]: 'op.error.code.staffUserNameTaken',
  [StaffInviteErrorCodeNames.PhoneTaken]: 'op.error.code.staffPhoneTaken',
  [StaffInviteErrorCodeNames.InvalidPhone]: 'op.error.code.invalidPhone',
  [StaffTelegramErrorCodeNames.NotConfigured]: 'op.error.code.telegramNotConfigured',
  [StaffTelegramErrorCodeNames.Unreachable]: 'op.error.code.telegramUnreachable',
  // Касса и заказы бара: эти коды доезжали до экрана заказов без текста.
  [PosErrorCodeNames.InsufficientStock]: 'op.error.code.outOfStock',
  [PosErrorCodeNames.SaleNotFound]: 'op.error.code.posSaleNotFound',
  [PosErrorCodeNames.SettlementFailed]: 'op.error.code.settlementFailed',
  [PosErrorCodeNames.SaleSnapshotInvalid]: 'op.error.code.settlementFailed',
  [PosErrorCodeNames.PaymentSnapshotInvalid]: 'op.error.code.settlementFailed',
  [InventoryErrorCodeNames.CurrencyMismatch]: 'op.error.code.inventoryCurrencyMismatch',
  [ShopOrderErrorCodeNames.InvalidTransition]: 'op.error.code.shopOrderInvalidTransition',
  // Место заняли, пока стойка смотрела на карту: «данные изменились» не говорило, что делать.
  [SessionErrorCodeNames.SeatOccupied]: 'op.error.code.seatOccupied',
  [SessionErrorCodeNames.SeatReserved]: 'op.error.code.reservationSeatBooked',
  // Клуб приостановлен посреди работы: без кода это читалось как «нет прав», и человек шёл к
  // управляющему, а не проверял подписку.
  [OrganizationSuspendedErrorNames.Error]: 'op.error.code.organizationSuspended'
} as const satisfies Record<string, MessageKey>;

/**
 * Сессию изменили с тех пор, как оператор её открыл.
 *
 * Отдельный признак, а не просто 409: экран на него обновляет карту, и отличать этот отказ от
 * прочих конфликтов нужно именно для этого.
 */
export function isStaleSessionVersion(error: unknown): boolean {
  return error instanceof PlatformApiError && error.status === 409 && error.code === SessionErrorCodeNames.StaleVersion;
}

/// Отказ «сумма выше порога сотрудника, но операция может быть проведена по одобрению».
/// Сервер отвечает на него 409 с `requiresApproval: true` (EndpointHelpers.Audit) — это не
/// ошибка ввода и не запрет, а развилка: то же действие можно отправить старшему.
export function requiresManagerApproval(error: unknown): boolean {
  return error instanceof PlatformApiError && error.status === 409 && error.details?.requiresApproval === true;
}

interface PlanLimitBody extends Record<string, number> {
  limit: number;
  current: number;
}

function readPlanLimit(error: PlatformApiError): PlanLimitBody | null {
  const planLimit = error.details?.planLimit as { limit?: unknown; current?: unknown } | undefined;
  const limit = planLimit?.limit;
  const current = planLimit?.current;
  return typeof limit === 'number' && typeof current === 'number' ? { limit, current } : null;
}

/**
 * Фраза для отказа, который сервер назвал знакомым кодом, — или null, если не назвал.
 *
 * Отдельно от projectOperatorError: у кассы есть свои формулировки для части кодов, и ей нужно
 * спросить общий словарь только про остальные, не подменяя своим «не удалось» то, что словарь
 * умеет объяснить точно.
 */
export function knownErrorMessage(error: unknown, t: TFn): string | null {
  if (!(error instanceof PlatformApiError)) return null;
  const code = readKnownErrorCode(error);
  if (code === null) return null;
  const planLimit = code === PlanLimitNames.ReachedCode || code === PlanLimitNames.DeviceOutsidePlanCode ? readPlanLimit(error) : null;
  if (code === BillingErrorCodeNames.MoneyCapExceeded) {
    const available = (error.details?.moneyCap as { available?: unknown } | undefined)?.available;
    return t(codeMessageKeys[code], { available: formatMinorUnits(typeof available === 'number' ? available : 0, 'TJS') });
  }
  return t(codeMessageKeys[code], planLimit ?? undefined);
}

// Коды, которые сами просят обновить и повторить: данные изменились у соседа, и свежий запрос
// получит свежий ответ. Остальные известные коды — правила бизнеса, их повтор не меняет.
const codesRetryResolves: ReadonlySet<keyof typeof codeMessageKeys> = new Set([
  'version_conflict',
  'concurrent_change',
  'server_error',
  'stale_version',
  'idempotency_key_required'
]);

/**
 * Поможет ли повтор того же запроса.
 *
 * Проходят сбои, которые зависят от момента: нет связи, сервер упал или не успел (5xx, 408),
 * попросил подождать (429), данные успели измениться (409 без кода). Не проходят отказы, ответ
 * на которые повтор не изменит: вход истёк (401), не хватает прав (403), того уже нет (404),
 * сервер не принял данные (400, 422), отказ по правилу бизнеса. Неизвестный отказ повтор не
 * запрещает: спрятать кнопку там, где она помогла бы, хуже, чем показать лишнюю.
 */
export function retryCanHelp(error: unknown): boolean {
  if (error instanceof PermissionRefusal) return false;
  if (!(error instanceof PlatformApiError)) return true;
  if (requiresManagerApproval(error)) return false;
  const code = readKnownErrorCode(error);
  if (code !== null) return codesRetryResolves.has(code);
  return statusRetryCanHelp(error);
}

// 401 — истёкший вход, а не нехватка прав: к управляющему с ним идти незачем.
// Приостановленный клуб тоже отвечает 403, но управляющий тут не поможет: дело в подписке.
function isAccessRefusal(error: unknown): boolean {
  if (error instanceof PermissionRefusal) return true;
  return error instanceof PlatformApiError && error.status === 403 && readKnownErrorCode(error) !== OrganizationSuspendedErrorNames.Error;
}

/** Сервер не ответил по существу: связи нет или он сам лёг. Ответ 4xx сюда не относится. */
export function isServerUnreachable(error: unknown): boolean {
  // Обрыв сети и таймаут настоящий клиент (@afk4/http) отдаёт статусом 0, а не TypeError.
  return error instanceof TypeError
    || (error instanceof PlatformApiError && (error.status === 0 || error.status === 408 || error.status >= 500));
}

export function projectOperatorError(error: unknown, t: TFn): OperatorErrorProjection {
  const title = t('op.error.actionFailed.title');
  const next = {
    retryCanHelp: retryCanHelp(error),
    accessHint: isAccessRefusal(error) ? t('op.error.accessHint') : undefined
  };

  if (error instanceof PlatformApiError) {
    // Текст самой PlatformApiError — диагностика для журнала: «Platform API returned 400 Bad
    // Request: {"Error":"An open shift already exists for this branch."}». До сих пор он ехал
    // прямо на экран кассы: английская фраза и сырой JSON вместо причины.
    const reason = knownErrorMessage(error, t) ?? t(statusErrorKey(error.status, error.code));
    // По коду обращения сбой находят в журнале сервера: без него жалобу «не работает» не с чем связать.
    const detail = error.status >= 500 && error.traceId !== null
      ? `${reason} ${t('error.traceId', { code: error.traceId.slice(0, 8) })}`
      : reason;
    return { title, detail, ...next };
  }

  // Сбой до ответа сервера: fetch бросает TypeError («Failed to fetch», «NetworkError…»).
  // Это текст браузера, на русском экране он читается как поломка программы.
  if (error instanceof TypeError) {
    return { title, detail: t('error.status.network'), ...next };
  }

  // Остальные Error приложение бросает само и уже локализованными (throw new Error(t(...))).
  if (error instanceof Error && error.message.trim().length > 0) {
    return { title, detail: error.message, ...next };
  }

  if (typeof error === 'string' && error.trim().length > 0) {
    return { title, detail: error, ...next };
  }

  return { title, detail: t('op.error.actionFailed.noDetail'), ...next };
}

// Код отказа сервер называет двумя именами. Старт брони отвечает `code` и кладёт рядом
// человеческое пояснение в `error`; касса, склад и смены отвечают одним только `error`, и там
// код лежит именно в нём. Читаем оба поля и берём то, что нашлось в словаре: по одному `code`
// половина отказов доезжала бы до оператора английской строкой из бэкенда.
//
// Свободный текст (`error: "End time must be after start time."`) словарю не принадлежит и
// проходит мимо — его покажет запасная ветка, как показывала всегда.
function readKnownErrorCode(error: PlatformApiError): keyof typeof codeMessageKeys | null {
  for (const candidate of [error.code, error.error]) {
    if (candidate !== null && candidate in codeMessageKeys) {
      return candidate as keyof typeof codeMessageKeys;
    }
  }
  return null;
}
