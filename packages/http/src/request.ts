import { ApiError, TransportErrorCodes } from './apiError';

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Сколько ждём ответ, прежде чем считать запрос потерянным.
 *
 * Без предела экран висел на «Сохраняю…», пока браузер сам не оборвёт соединение, а он ждёт
 * минутами: кнопка заблокирована, отменить нечем, остаётся гадать, прошла ли операция.
 * Двадцати секунд хватает любому обычному запросу с большим запасом.
 */
export const REQUEST_TIMEOUT_MS = 20_000;

/** Сколько раз GET пробуют заново после временного сбоя (всего попыток на одну больше). */
export const GET_RETRIES = 2;
/** База задержки перед повтором; следующая вдвое длиннее, и к каждой добавляется случайный разброс. */
export const RETRY_DELAY_MS = 300;

export interface TransportOptions {
  fetchImpl?: FetchLike;
  /** Отмена вызывающим (устаревший поиск, ушедший экран). Не ошибка: пробрасывается как есть. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface RequestOptions<T> extends TransportOptions {
  url: string | URL;
  method?: string;
  /** Функция вызывается на каждую попытку, чтобы повтор после обновления токена взял свежий. */
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  /** JSON-объект сериализуется сам; FormData, Blob и строка уходят как есть. */
  body?: unknown;
  /**
   * Сервер ответил 401: вернуть заголовки для повтора (новый токен) или null, если обновить
   * нечем. Повтор один. Допустим он только потому, что 401 приходит до того, как сервер что-то
   * сделал.
   */
  renew?: () => Promise<HeadersInit | null>;
  /** Эти статусы не ошибка, ответ на них null (например, 404 у «получить, если есть»). */
  nullStatuses?: readonly number[];
  /** Как читать успешный ответ. По умолчанию JSON; 204 и пустое тело дают null. */
  read?: (response: Response) => Promise<T>;
  /** Фраза для ошибки, когда сервер не назвал причину. */
  fallbackMessage?: string;
  /**
   * Сколько раз повторить GET после временного сбоя (нет сети, нет ответа в срок, 502/503/504).
   * Для остальных методов игнорируется: повтор записи может выполнить её дважды. 0 отключает.
   */
  retries?: number;
  /** База задержки перед повтором, мс. Каждая следующая вдвое больше, плюс случайный разброс. */
  retryDelayMs?: number;
}

/**
 * Один запрос с пределом ожидания на всё сразу: ответ, повтор после 401 и чтение тела.
 *
 * Сбои до ответа (нет сети, молчит сервер) становятся ApiError со статусом 0: у экранов один
 * язык ошибок, а не «или ApiError, или TypeError браузера».
 */
export async function request<T = unknown>(options: RequestOptions<T>): Promise<T> {
  const retries = (options.method ?? 'GET') === 'GET' ? (options.retries ?? GET_RETRIES) : 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce(options);
    } catch (cause) {
      if (attempt >= retries || !isTransient(cause) || options.signal?.aborted === true) throw cause;
      await pause(backoff(attempt, options.retryDelayMs ?? RETRY_DELAY_MS), options.signal);
    }
  }
}

// Срок ожидания у каждой попытки свой: иначе повтор после «не дождались» не успел бы начаться.
function requestOnce<T>(options: RequestOptions<T>): Promise<T> {
  return withDeadline(options, async (signal) => {
    const method = options.method ?? 'GET';
    const body = encodeBody(options.body);
    // Без лишних ожиданий, пока заголовки считаются синхронно: запрос уходит в тот же тик, что и
    // вызов (на этом держатся экраны, которые считают тики вокруг критичных мутаций).
    const attempt = (extra?: HeadersInit): Promise<Response> => {
      const given = typeof options.headers === 'function' ? options.headers() : options.headers;
      const send = (resolved: HeadersInit | undefined) => {
        const headers = new Headers(resolved);
        if (extra !== undefined) {
          for (const [name, value] of new Headers(extra)) headers.set(name, value);
        }
        if (body.json && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
        if (body.form) headers.delete('Content-Type');
        return fetchOnce(options.fetchImpl, options.url, { method, headers, body: body.value }, signal);
      };
      return isPromise(given) ? given.then(send) : send(given);
    };

    let response = await attempt();
    if (response.status === 401 && options.renew !== undefined) {
      const renewed = await options.renew();
      if (renewed !== null) response = await attempt(renewed);
    }
    if (options.nullStatuses?.includes(response.status)) return null as T;
    if (!response.ok) throw await ApiError.fromResponse(response, options.fallbackMessage);
    return (options.read ?? readJson)(response) as Promise<T>;
  });
}

// Временный сбой: до сервера не дошли или он сам сказал «позже». 4xx и 500 повтор не лечит.
function isTransient(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 0 || cause.status === 502 || cause.status === 503 || cause.status === 504);
}

// Полный разброс (0..база·2^n): одновременно упавшие вкладки не возвращаются на сервер в один миг.
function backoff(attempt: number, baseMs: number): number {
  return Math.random() * baseMs * 2 ** attempt;
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Только обмен, без проверки статуса: для вызовов, которым статус нужен самому (обновление токена
 * различает 401 и 500). Предел ожидания и перевод сбоев в ApiError тот же, что у `request`.
 */
export function fetchWithTimeout(url: string | URL, init: RequestInit, options: TransportOptions = {}): Promise<Response> {
  return withDeadline(options, (signal) => fetchOnce(options.fetchImpl, url, init, signal));
}

export async function readJson<T>(response: Response): Promise<T> {
  if (response.status === 204) return null as T;
  const text = await response.text();
  return (text.length === 0 ? null : JSON.parse(text)) as T;
}

function isPromise<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null)?.then === 'function';
}

function encodeBody(body: unknown): { value: BodyInit | undefined; json: boolean; form: boolean } {
  if (body === undefined || body === null) return { value: undefined, json: false, form: false };
  if (body instanceof FormData) return { value: body, json: false, form: true };
  if (typeof body === 'string' || body instanceof Blob || body instanceof URLSearchParams || body instanceof ArrayBuffer) {
    return { value: body, json: false, form: false };
  }
  return { value: JSON.stringify(body), json: true, form: false };
}

async function fetchOnce(
  fetchImpl: FetchLike | undefined,
  url: string | URL,
  init: RequestInit,
  signal: AbortSignal
): Promise<Response> {
  try {
    // Через globalThis: браузерный fetch, вызванный с чужим this, падает с «Illegal invocation».
    return await (fetchImpl ?? ((input, options) => globalThis.fetch(input, options)))(url, { ...init, signal });
  } catch (cause) {
    // Прервали по сроку или по воле вызывающего: как назвать, решает withDeadline, он знает, кто.
    if (signal.aborted) throw cause;
    throw new ApiError(0, 'Server is unreachable.', { code: TransportErrorCodes.Network });
  }
}

async function withDeadline<T>(options: TransportOptions, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);
  // Гонка с отменой: срок держится и тогда, когда чтение тела или сам fetch сигнала не слушают.
  const expired = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  expired.catch(() => {});
  try {
    return await Promise.race([work(signal), expired]);
  } catch (cause) {
    if (cause instanceof ApiError || options.signal?.aborted === true) throw cause;
    if (timeout.aborted) throw new ApiError(0, 'Server did not answer in time.', { code: TransportErrorCodes.Timeout });
    throw cause;
  }
}
