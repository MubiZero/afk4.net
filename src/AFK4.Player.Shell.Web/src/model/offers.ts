import {
  BillingErrorCodeNames,
  PackageErrorCodeNames,
  PlanLimitNames,
  PlayerOfferErrorCodeNames,
  SessionErrorCodeNames,
  ShiftErrorCodeNames,
  TariffErrorCodeNames
} from '@afk4/contracts';
import type {
  PlayerDurationOfferDto,
  PlayerPackageOfferDto,
  PlayerSelfStartRequest,
  PlayerTariffOfferDto
} from '@afk4/contracts';
import { localeTag, type Locale, type MessageKey } from '@afk4/i18n';
import { ApiError } from '@afk4/http';
import { formatDateParts } from '@afk4/formatting';

/** Что выбрал игрок: вариант тарифа с готовой суммой или минуты из своего пакета. */
export type OfferChoice =
  | { kind: 'tariff'; tariff: PlayerTariffOfferDto; option: PlayerDurationOfferDto }
  | { kind: 'package'; offer: PlayerPackageOfferDto; minutes: number };

/** Сколько брать из пакета: те же часы, что у тарифов, пока хватает остатка, и «всё оставшееся». */
const PACKAGE_STEPS = [60, 120, 180, 300];

export function packageMinuteOptions(remainingMinutes: number): number[] {
  const steps = PACKAGE_STEPS.filter((minutes) => minutes <= remainingMinutes);
  return remainingMinutes > 0 && !steps.includes(remainingMinutes) ? [...steps, remainingMinutes] : steps;
}

/** «до 21:40» — по часам клуба, а не по поясу, выставленному на ПК. Пояс не пришёл — время ПК. */
export function clubTime(isoUtc: string, timeZone: string | undefined, locale: Locale): string {
  try {
    return formatDateParts(isoUtc, localeTag(locale), { hour: '2-digit', minute: '2-digit', timeZone });
  } catch {
    // Неизвестный пояс — время ПК лучше, чем ничего.
    return formatDateParts(isoUtc, localeTag(locale), { hour: '2-digit', minute: '2-digit' });
  }
}

/**
 * Тело старта. Код посадки пуст: токен оболочки привязан к ПК, а код вход по QR уже погасил. По
 * пакету тариф не передаётся — у пакета своя, уже заплаченная цена.
 */
export function startRequest(choice: OfferChoice, idempotencyKey: string): PlayerSelfStartRequest {
  return choice.kind === 'tariff'
    ? {
        seatingCode: '',
        tariffRuleVersionId: choice.tariff.tariffRuleVersionId,
        durationMinutes: choice.option.minutes,
        idempotencyKey,
        playerPackageId: null
      }
    : {
        seatingCode: '',
        tariffRuleVersionId: '',
        durationMinutes: choice.minutes,
        idempotencyKey,
        playerPackageId: choice.offer.playerPackageId
      };
}

/** Отказ старта — словами, по коду сервера. После части отказов цены надо перечитать. */
export function startErrorKey(reason: unknown): { key: MessageKey; reload: boolean } {
  if (!(reason instanceof ApiError) || reason.status === 0) {
    // Статус 0: до сервера не дошли или он не успел ответить.
    return { key: 'playerShell.chooseTime.error.offline', reload: false };
  }

  switch (reason.code) {
    case BillingErrorCodeNames.InsufficientBalance:
      return { key: 'playerShell.chooseTime.error.insufficient', reload: true };
    case TariffErrorCodeNames.OutsideItsHours:
    case PlayerOfferErrorCodeNames.InvalidTariff:
      return { key: 'playerShell.chooseTime.error.tariffClosed', reload: true };
    // Пакет с часами: сейчас не его часы или выбранное время заходит за их конец.
    case PackageErrorCodeNames.OutsideItsHours:
      return { key: 'common.player.packageClosed', reload: true };
    case SessionErrorCodeNames.DeviceInMaintenance:
      return { key: 'playerShell.chooseTime.error.maintenance', reload: false };
    case PlanLimitNames.DeviceOutsidePlanCode:
      return { key: 'playerShell.chooseTime.error.outsidePlan', reload: false };
    // Касса клуба не открыта: повтор не поможет, нужен администратор.
    case ShiftErrorCodeNames.OpenShiftRequired:
      return { key: 'common.player.noShift', reload: false };
    case SessionErrorCodeNames.SeatReserved:
      return { key: 'playerShell.chooseTime.error.reserved', reload: true };
    case SessionErrorCodeNames.SeatOccupied:
      return { key: 'playerShell.chooseTime.error.taken', reload: false };
    default:
      return { key: 'playerShell.chooseTime.error.generic', reload: true };
  }
}
