import {
  InstallErrorCodeNames,
  PhoneVerificationErrorCodeNames,
  PlanLimitNames,
  StaffInviteErrorCodeNames,
  TariffErrorCodeNames
} from '@afk4/contracts';
import { SHARED_ERROR_CODE_KEYS } from '@afk4/i18n';
import type { MessageKey } from '@afk4/i18n';
import { HostBridgeRequestError, isHostBridgeUnavailableError } from './hostBridge';

type TFn = (key: MessageKey, values?: Record<string, string | number>) => string;

/**
 * Отказы мастера человеческим языком.
 *
 * Текст отказа с сервера всегда английский («Tariff name already exists.»), а мастер работает и
 * по-русски, и по-таджикски: показать этот текст нельзя. Зато рядом с ним едет код — по нему и
 * называем причину. Незнакомый код попадает в общие слова экрана: выдумывать объяснение коду,
 * которого мы не знаем, хуже, чем сказать «не получилось».
 *
 * Раньше этот разбор был только на экране устройства, а шаги настройки клуба ловили любую
 * причину как одну строку «не удалось» — человек не мог понять, чинить ли ему сеть, имя тарифа
 * или номер телефона.
 */
const CODE_KEYS = {
  // Коды моста: что именно не доехало до сервера.
  host_timeout: 'setup.wizard.error.timedOut',
  // Связь с сервером: один набор на все запросы мастера.
  wizard_no_connection: 'error.status.network',
  wizard_server_timeout: 'error.status.timeout',
  wizard_server_error: 'error.status.server',
  wizard_rate_limited: 'setup.wizard.error.rateLimited',
  wizard_discover_failed: 'setup.wizard.error.discover',
  wizard_forbidden: 'setup.wizard.error.forbidden',
  wizard_create_seat_failed: 'setup.wizard.device.error.createSeat',
  wizard_enroll_failed: 'setup.wizard.device.error.enroll',
  // Регистрация прошла, а настройка на эту машину не легла — почти всегда права. Под общим
  // «не удалось зарегистрировать» причину искали в сети и в платформе, где её нет.
  wizard_local_config_write_failed: 'setup.wizard.device.error.localConfig',
  // Платформа назвала адрес, по которому агент на связь не выйдет: чинить надо сервер, не ПК.
  wizard_platform_address_unusable: 'setup.wizard.device.error.platformAddress',

  // Коды сервера: почему он отказал. Эти причины человек за мастером правит сам.
  ...SHARED_ERROR_CODE_KEYS,
  [TariffErrorCodeNames.NameTaken]: 'setup.wizard.error.tariffNameTaken',
  [InstallErrorCodeNames.SeatOccupied]: 'setup.wizard.error.seatOccupied',
  [InstallErrorCodeNames.SeatSessionActive]: 'setup.wizard.error.seatSessionActive',
  [PhoneVerificationErrorCodeNames.InvalidPhone]: 'setup.wizard.error.invalidPhone',
  [StaffInviteErrorCodeNames.PhoneTaken]: 'setup.wizard.error.staffPhoneTaken',
  [StaffInviteErrorCodeNames.UserNameTaken]: 'setup.wizard.error.staffUserNameTaken',
  [PlanLimitNames.ReachedCode]: 'setup.wizard.error.planLimitReached'
} as const satisfies Record<string, MessageKey>;

const CONNECTION_CODES = new Set(['host_timeout', 'wizard_no_connection', 'wizard_server_timeout', 'wizard_server_error', 'wizard_rate_limited']);

/** Дело в связи, а не в том, что набрал человек. */
export function isConnectionError(error: unknown): boolean {
  return error instanceof HostBridgeRequestError && CONNECTION_CODES.has(error.code);
}

/**
 * Что сказать человеку о неудаче.
 *
 * @param fallbackKey Слова экрана на случай, когда причина неизвестна («не удалось создать
 * тариф»): они хотя бы называют шаг, на котором всё встало.
 */
export function wizardErrorMessage(error: unknown, t: TFn, fallbackKey: MessageKey): string {
  if (isHostBridgeUnavailableError(error)) {
    return t('setup.wizard.error.bridgeMissing');
  }

  if (error instanceof HostBridgeRequestError) {
    const key = CODE_KEYS[error.code as keyof typeof CODE_KEYS];
    if (key) {
      return t(key);
    }
  }

  return t(fallbackKey);
}
