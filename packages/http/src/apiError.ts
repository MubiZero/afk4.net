/**
 * Причины, по которым ответа не было вовсе. Статус в таких случаях 0: сервер ничего не сказал, и
 * различить «не дождались» и «не дозвонились» можно только на клиенте.
 */
export const TransportErrorCodes = {
  Timeout: 'transport_timeout',
  Network: 'transport_network'
} as const;

export interface ApiErrorDetails {
  /** Машинное имя отказа. Берётся из тела, если не передано: `code`, а при его отсутствии `error`. */
  code?: string | null;
  /** Поле `error` тела как есть: где-то это человеческая фраза, где-то то же имя, что и `code`. */
  error?: string | null;
  remainingAttempts?: number | null;
  /** Сырой текст ответа; из него выводятся все поля выше, которые не переданы явно. */
  body?: string;
}

/**
 * Отказ сервера или сбой до ответа, одним видом для всех экранов.
 *
 * Сервер называет причину в теле `{ "error": …, "code": … }`: в одних ответах имя лежит в `error`
 * (касса, склад, смены), в других `code` рядом с человеческой фразой в `error` (счета, бронь).
 * Экран спрашивает `code` и не думает, откуда оно взялось. Всё остальное, что сервер положил в
 * тело (`requiresApproval`, `conflicts`, пределы тарифа), читается из `details`, а не повторным
 * разбором `body`.
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string | null;
  public readonly error: string | null;
  public readonly remainingAttempts: number | null;
  /** Номер запроса в журнале сервера: есть в ответе на необработанный сбой. */
  public readonly traceId: string | null;
  /** Сырой текст ответа. */
  public readonly body: string;
  /** Тело как объект; null, если его не было или оно не JSON-объект. */
  public readonly details: Readonly<Record<string, unknown>> | null;

  public constructor(status: number, message: string, init: ApiErrorDetails = {}) {
    super(message);
    this.name = 'ApiError';
    const body = init.body ?? '';
    const details = parseObject(body);
    this.status = status;
    this.body = body;
    this.details = details;
    this.error = init.error !== undefined ? init.error : readString(details?.error) ?? readString(details?.Error);
    this.code = init.code !== undefined ? init.code : (readString(details?.code) ?? readString(details?.Code) ?? this.error);
    this.remainingAttempts = init.remainingAttempts !== undefined
      ? init.remainingAttempts
      : (typeof details?.remainingAttempts === 'number' ? details.remainingAttempts : null);
    this.traceId = readString(details?.traceId);
  }

  /** Ответ с неуспешным статусом. Тело читается здесь же: второй раз его не прочесть. */
  public static async fromResponse(response: Response, fallbackMessage = 'Request failed.'): Promise<ApiError> {
    let body = '';
    try {
      body = await response.text();
    } catch {
      // Тело не прочиталось — остаётся статус, по нему экран уже умеет ответить.
    }
    const probe = new ApiError(response.status, fallbackMessage, { body });
    const status = readString(probe.details?.status);
    const text = probe.error ?? fallbackMessage;
    return new ApiError(response.status, status === null ? text : `${text} (${status})`, { body });
  }
}

/**
 * Неизвестно, дошла ли просьба до сервера и выполнена ли она.
 *
 * Неизвестно: обрыв сети или молчание сервера дольше предела (статус 0), 5xx (прокси мог ответить
 * уже после записи), 408 и 425 (сервер не дождался или отложил), 429 (очередь) и всё, что не
 * ApiError. Остальные 4xx: сервер прочитал и отказал; по ключу он хранит только успешные ответы,
 * так что повторять с тем же ключом незачем. Кроме `concurrent_change`: два действия встретились,
 * и первое, с тем же ключом, могло пройти.
 *
 * От этого зависит, держать ли ключ повтора: смена ключа после неизвестного исхода делает повтор
 * второй операцией, то есть вторым списанием.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  const { status } = error;
  if (error.code === 'concurrent_change') return true;
  return status === 0 || status >= 500 || status === 408 || status === 425 || status === 429;
}

function parseObject(text: string): Record<string, unknown> | null {
  if (text.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
