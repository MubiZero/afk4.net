import { StaffAuthErrorCodeNames } from '@afk4/contracts';
import { ApiError, TransportErrorCodes } from '@afk4/http';
import type { MessageKey } from './messages';

/**
 * Что сказать, когда сервер отказал, но своего имени отказу не дал.
 *
 * Не «что-то пошло не так»: статус всё же отличает «нет прав» от «уже изменили» и от «сервер
 * упал», а это три разных следующих шага. Статус 0 транспорт ставит, когда ответа не было
 * вовсе; «не дождались» и «не дозвонились» разные беды: в первом запрос ушёл и мог выполниться.
 */
export function statusErrorKey(status: number, code?: string | null): MessageKey {
  if (status === 401 || status === 403) return 'error.status.forbidden';
  if (status === 404) return 'error.status.notFound';
  if (status === 409 || status === 412 || status === 422) return 'error.status.conflict';
  if (status === 0) return code === TransportErrorCodes.Timeout ? 'error.status.timeout' : 'error.status.network';
  if (status >= 500) return 'error.status.server';
  return 'error.status.invalid';
}

/**
 * Коды сервера, которые во всех приложениях звучат одинаково. Фразы, различающиеся по месту
 * (у мастера своя подсказка, у кассы своя), живут в самих приложениях.
 */
export const SHARED_ERROR_CODE_KEYS = {
  // Пять промахов подряд запирают вход на четверть часа. Под общим «неверный логин или пароль»
  // человек продолжал бы подбирать и злиться, не понимая, почему верный пароль не подходит.
  [StaffAuthErrorCodeNames.TooManyPasswordAttempts]: 'error.code.tooManyPasswordAttempts'
} as const satisfies Record<string, MessageKey>;

/**
 * Поможет ли повтор того же запроса.
 *
 * Проходят сбои, зависящие от момента: нет связи, сервер упал или не успел (5xx, 408), попросил
 * подождать (429), данные успели измениться (409). Не проходят отказы, которые повтор не
 * изменит: вход истёк (401), не хватает прав (403), того уже нет (404), сервер не принял данные
 * (400, 422). Неизвестный сбой повтор не запрещает: спрятать кнопку там, где она помогла бы,
 * хуже, чем показать лишнюю.
 */
export function retryCanHelp(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  const { status } = error;
  return status === 0 || status === 408 || status === 409 || status === 412 || status === 429 || status >= 500;
}
