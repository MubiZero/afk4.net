import {
  BillingErrorCodeNames,
  ClubPlanErrorCodeNames,
  CommonErrorCodeNames,
  ConsoleSeatErrorCodeNames,
  DeviceCommandErrorCodeNames,
  GameLibraryErrorCodeNames,
  InventoryErrorCodeNames,
  PackageErrorCodeNames,
  PlanLimitNames,
  PosErrorCodeNames,
  ProtectionProfileErrorCodeNames,
  ReservationErrorCodeNames,
  SessionErrorCodeNames,
  ShiftErrorCodeNames,
  StaffAuthErrorCodeNames,
  TariffErrorCodeNames,
  TipErrorCodeNames
} from '@afk4/contracts';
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
  [ConsoleSeatErrorCodeNames.SeatTaken]: 'op.error.code.consoleSeatTaken',
  [ConsoleSeatErrorCodeNames.SeatNotFound]: 'op.error.code.consoleSeatNotFound',
  // Пять промахов подряд запирают вход на четверть часа. Под общим «неверный логин или пароль»
  // человек продолжал бы подбирать и злиться, не понимая, почему верный пароль не подходит.
  [StaffAuthErrorCodeNames.TooManyPasswordAttempts]: 'op.error.code.tooManyPasswordAttempts',
  // Двое правили профиль защиты одновременно: второму нужно перечитать, а не затереть первого.
  [ProtectionProfileErrorCodeNames.VersionConflict]: 'op.error.code.protectionProfileConflict',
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
  [ShiftErrorCodeNames.CashMovementNeedsOpenShift]: 'op.error.code.cashMovementNeedsOpenShift',
  [TariffErrorCodeNames.NameTaken]: 'op.error.code.tariffNameTaken',
  [TariffErrorCodeNames.VersionInUse]: 'op.error.code.tariffVersionInUse',
  // Деньги игрока: возврат больше остатка, короткая причина коррекции, платёж больше долга,
  // повторное имя пакета — до сих пор эти отказы шли на экран английской фразой сервера.
  [BillingErrorCodeNames.RefundExceedsRemaining]: 'op.error.code.refundExceedsRemaining',
  [BillingErrorCodeNames.CorrectionReasonTooShort]: 'op.error.code.correctionReasonTooShort',
  [BillingErrorCodeNames.DebtPaymentExceedsBalance]: 'op.error.code.debtPaymentExceedsBalance',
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
  // Продление и старт по условиям сессии: отказ называет причину, а не просит «проверить ввод».
  [BillingErrorCodeNames.InsufficientPackageTime]: 'op.error.code.insufficientPackageTime',
  [TariffErrorCodeNames.OutsideItsHours]: 'op.error.code.tariffOutsideItsHours',
  [SessionErrorCodeNames.CheckoutSplitMismatch]: 'op.error.code.checkoutSplitMismatch',
  // Гость платит наличными у стойки: сумма, названная гостю, или режим не сошлись с сервером.
  [SessionErrorCodeNames.PriceChanged]: 'op.error.code.priceChanged',
  [SessionErrorCodeNames.CashBillingGuestOnly]: 'op.error.code.cashBillingGuestOnly',
  // Касса: чек могли оплатить или аннулировать в другом окне, категорию скрыли, пока чек
  // собирали. Каталог склада: имя категории, артикул или штрихкод уже заняты.
  [PosErrorCodeNames.NotVoidable]: 'op.error.code.posSaleNotVoidable',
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
  [ReservationErrorCodeNames.SeatBooked]: 'op.error.code.reservationSeatBooked'
} as const satisfies Record<string, MessageKey>;

/**
 * Сессию изменили с тех пор, как оператор её открыл.
 *
 * Отдельный признак, а не просто 409: экран на него обновляет карту, и отличать этот отказ от
 * прочих конфликтов нужно именно для этого.
 */
export function isStaleSessionVersion(error: unknown): boolean {
  if (!(error instanceof PlatformApiError) || error.status !== 409) return false;
  try {
    return (JSON.parse(error.body) as { code?: string }).code === SessionErrorCodeNames.StaleVersion;
  } catch {
    return false;
  }
}

/// Отказ «сумма выше порога сотрудника, но операция может быть проведена по одобрению».
/// Сервер отвечает на него 409 с `requiresApproval: true` (EndpointHelpers.Audit) — это не
/// ошибка ввода и не запрет, а развилка: то же действие можно отправить старшему.
export function requiresManagerApproval(error: unknown): boolean {
  if (!(error instanceof PlatformApiError) || error.status !== 409) return false;
  try {
    const parsed = JSON.parse(error.body) as { requiresApproval?: unknown };
    return parsed.requiresApproval === true;
  } catch {
    return false;
  }
}

interface PlanLimitBody extends Record<string, number> {
  limit: number;
  current: number;
}

function readPlanLimit(body: string): PlanLimitBody | null {
  try {
    const parsed = JSON.parse(body) as { planLimit?: { limit?: unknown; current?: unknown } };
    const limit = parsed.planLimit?.limit;
    const current = parsed.planLimit?.current;
    return typeof limit === 'number' && typeof current === 'number' ? { limit, current } : null;
  } catch {
    return null;
  }
}

/**
 * Что сказать, когда сервер отказал, но своего имени отказу не дал.
 *
 * Не «что-то пошло не так»: статус всё же отличает «нет прав» от «уже изменили» и от «сервер
 * упал», а это три разных следующих шага для того, кто стоит за кассой.
 */
function statusMessageKey(status: number): MessageKey {
  if (status === 401 || status === 403) return 'op.error.status.forbidden';
  if (status === 404) return 'op.error.status.notFound';
  if (status === 409 || status === 412 || status === 422) return 'op.error.status.conflict';
  // 0 — сервер не ответил за отведённое время: для того, кто за кассой, это та же пропавшая связь.
  if (status === 0) return 'op.error.status.network';
  if (status >= 500) return 'op.error.status.server';
  return 'op.error.status.invalid';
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
  const code = readKnownErrorCode(error.body);
  if (code === null) return null;
  const planLimit = code === PlanLimitNames.ReachedCode || code === PlanLimitNames.DeviceOutsidePlanCode ? readPlanLimit(error.body) : null;
  return t(codeMessageKeys[code], planLimit ?? undefined);
}

// Коды, которые сами просят обновить и повторить: данные изменились у соседа, и свежий запрос
// получит свежий ответ. Остальные известные коды — правила бизнеса, их повтор не меняет.
const codesRetryResolves: ReadonlySet<keyof typeof codeMessageKeys> = new Set([
  'version_conflict',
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
  const code = readKnownErrorCode(error.body);
  if (code !== null) return codesRetryResolves.has(code);
  const { status } = error;
  return status === 0 || status === 408 || status === 409 || status === 412 || status === 429 || status >= 500;
}

// 401 — истёкший вход, а не нехватка прав: к управляющему с ним идти незачем.
function isAccessRefusal(error: unknown): boolean {
  return error instanceof PermissionRefusal || (error instanceof PlatformApiError && error.status === 403);
}

export function projectOperatorError(error: unknown, t: TFn): OperatorErrorProjection {
  const title = t('op.error.actionFailed.title');
  const next = {
    retryCanHelp: retryCanHelp(error),
    accessHint: isAccessRefusal(error) ? t('op.error.accessHint') : undefined
  };

  if (error instanceof PlatformApiError) {
    const known = knownErrorMessage(error, t);
    if (known !== null) {
      return { title, detail: known, ...next };
    }

    // Текст самой PlatformApiError — диагностика для журнала: «Platform API returned 400 Bad
    // Request: {"Error":"An open shift already exists for this branch."}». До сих пор он ехал
    // прямо на экран кассы: английская фраза и сырой JSON вместо причины.
    return { title, detail: t(statusMessageKey(error.status)), ...next };
  }

  // Сбой до ответа сервера: fetch бросает TypeError («Failed to fetch», «NetworkError…»).
  // Это текст браузера, на русском экране он читается как поломка программы.
  if (error instanceof TypeError) {
    return { title, detail: t('op.error.status.network'), ...next };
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
function readKnownErrorCode(body: string): keyof typeof codeMessageKeys | null {
  try {
    const parsed = JSON.parse(body) as { code?: unknown; error?: unknown };
    for (const candidate of [parsed.code, parsed.error]) {
      if (typeof candidate === 'string' && candidate in codeMessageKeys) {
        return candidate as keyof typeof codeMessageKeys;
      }
    }
    return null;
  } catch {
    return null;
  }
}
