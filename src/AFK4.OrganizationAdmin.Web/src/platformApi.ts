import { ApiError, REQUEST_TIMEOUT_MS, request, type FetchLike, type RequestOptions } from '@afk4/http';
import { OrganizationSuspendedErrorNames } from '@afk4/contracts';
import { organizationAdminHeaders } from './organizationAdminCompatibility';
import { readSupportSession, SUPPORT_GRANT_HEADER_NAME, type SupportSession } from './support/supportSession';

export interface PlatformApiOptions {
  baseUrl: string;
  getAccessToken: () => string | null | Promise<string | null>;
  fetchImpl?: FetchLike;
  pathPrefix?: string;
  timeoutMs?: number;
  /**
   * Новый токен, когда сервер отказал в текущем (401). Запрос повторяется один раз: 401 сервер
   * отдаёт до того, как что-то сделать, поэтому повтор тем же телом безопасен.
   */
  renewAccessToken?: () => Promise<string | null>;
  /**
   * Отмена всех запросов этого клиента: экран, который их ждал, закрыт. Без неё повтор после сбоя
   * сети уходил по таймеру уже после ухода с экрана.
   */
  signal?: AbortSignal;
}

/** Сервер отказал: клуб приостановлен. Оболочка перечитывает состояние клуба и ставит полосу. */
export const CLUB_SUSPENDED_EVENT = 'afk4:club-suspended';
/** Сервер не принял сессию поддержки: доступ отозван или истёк. */
export const SUPPORT_REVOKED_EVENT = 'afk4:support-revoked';

function announceRefusal(error: unknown, supportSession: SupportSession | null): never {
  if (error instanceof ApiError && typeof window !== 'undefined') {
    if (error.status === 403 && error.code === OrganizationSuspendedErrorNames.Error) {
      window.dispatchEvent(new Event(CLUB_SUSPENDED_EVENT));
    }
    if (error.status === 401 && supportSession !== null) {
      window.dispatchEvent(new Event(SUPPORT_REVOKED_EVENT));
    }
  }
  throw error;
}

export type QueryParams = Record<string, string | number | boolean | Date | null | undefined>;

// Фото зала на медленной сети грузится дольше обычного запроса.
const UPLOAD_TIMEOUT_MS = 120_000;

// Один ApiError на все приложения живёт в @afk4/http: статус 0 — ответа не было (сеть, таймаут),
// иначе `code` и `details` разобраны из тела.
export { ApiError as PlatformApiError };

export class PlatformApiClient {
  private readonly baseUrl: URL;
  private readonly getAccessToken: PlatformApiOptions['getAccessToken'];
  private readonly fetchImpl: FetchLike | undefined;
  private readonly pathPrefix: string;
  private readonly timeoutMs: number | undefined;
  private readonly renewAccessToken: PlatformApiOptions['renewAccessToken'];
  private readonly signal: AbortSignal | undefined;

  constructor(options: PlatformApiOptions) {
    this.baseUrl = new URL(options.baseUrl);
    this.getAccessToken = options.getAccessToken;
    this.fetchImpl = options.fetchImpl;
    this.pathPrefix = options.pathPrefix?.replace(/\/$/, '') ?? '';
    this.timeoutMs = options.timeoutMs;
    this.renewAccessToken = options.renewAccessToken;
    this.signal = options.signal;
  }

  forOrganization(organizationId: string): PlatformApiClient {
    return new PlatformApiClient({
      baseUrl: this.baseUrl.toString(),
      getAccessToken: this.getAccessToken,
      fetchImpl: this.fetchImpl,
      pathPrefix: `/api/organizations/${organizationId}`,
      timeoutMs: this.timeoutMs,
      renewAccessToken: this.renewAccessToken,
      signal: this.signal
    });
  }

  get<TResponse>(path: string, query?: QueryParams): Promise<TResponse> {
    return this.send<TResponse>('GET', path, undefined, query);
  }

  getOptional<TResponse>(path: string, query?: QueryParams): Promise<TResponse | null> {
    return this.send<TResponse | null>('GET', path, undefined, query, { nullStatuses: [204, 404] });
  }

  getText(path: string, query?: QueryParams): Promise<string> {
    // Выгрузка за год — десятки мегабайт: ждём дольше обычного и не начинаем заново, если не дождались.
    return this.send<string>('GET', path, undefined, query, {
      read: (response) => response.text(),
      timeoutMs: Math.max(this.timeoutMs ?? REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS),
      retries: 0
    });
  }

  post<TResponse, TRequest = unknown>(path: string, body?: TRequest): Promise<TResponse> {
    return this.send<TResponse>('POST', path, body);
  }

  patch<TResponse, TRequest = unknown>(path: string, body?: TRequest): Promise<TResponse> {
    return this.send<TResponse>('PATCH', path, body);
  }

  delete<TResponse>(path: string, query?: QueryParams): Promise<TResponse> {
    return this.send<TResponse>('DELETE', path, undefined, query);
  }

  // Multipart uploads (e.g. media). Body is sent as-is so the browser sets the
  // `Content-Type: multipart/form-data; boundary=...` header itself — forcing
  // `application/json` (like the other methods do) would break the boundary.
  postForm<TResponse>(path: string, formData: FormData): Promise<TResponse> {
    return this.send<TResponse>('POST', path, formData, undefined, {
      timeoutMs: Math.max(this.timeoutMs ?? REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS)
    });
  }

  put<TResponse, TRequest = unknown>(path: string, body: TRequest): Promise<TResponse> {
    return this.send<TResponse>('PUT', path, body);
  }

  buildUrl(path: string, query?: QueryParams): string {
    const normalizedPath = path.replace(/^\//, '');
    const scopedPath = this.pathPrefix
      ? `${this.pathPrefix}/${normalizedPath}`
      : `/${normalizedPath}`;
    const url = new URL(scopedPath, this.baseUrl);

    for (const [name, value] of Object.entries(query ?? {})) {
      if (value === null || value === undefined || value === '') {
        continue;
      }

      url.searchParams.set(name, value instanceof Date ? value.toISOString() : String(value));
    }

    return url.toString();
  }

  private send<TResponse>(
    method: string,
    path: string,
    body?: unknown,
    query?: QueryParams,
    extra: Pick<RequestOptions<TResponse>, 'nullStatuses' | 'read' | 'timeoutMs' | 'retries'> = {}
  ): Promise<TResponse> {
    const supportSession = readSupportSession();
    // Токен спрашивается один раз на запрос: повтор после 401 меняет только Authorization.
    let headers: Headers | Promise<Headers> | undefined;
    return request<TResponse>({
      timeoutMs: this.timeoutMs,
      signal: this.signal,
      ...extra,
      url: this.buildUrl(path, query),
      method,
      body,
      fetchImpl: this.fetchImpl,
      fallbackMessage: 'Platform API call failed.',
      headers: () => {
        headers ??= this.authorizedHeaders(supportSession);
        return headers;
      },
      renew: () => this.renewedHeaders(supportSession)
    }).then(undefined, (error: unknown) => announceRefusal(error, supportSession));
  }

  // Не async: когда токен уже в руках, запрос уходит без лишнего тика (см. updateActivity.test).
  private authorizedHeaders(supportSession: SupportSession | null): Headers | Promise<Headers> {
    const withAuth = (accessToken: string | null): Headers => {
      const headers = new Headers(organizationAdminHeaders());
      const [headerName, headerValue] = resolveAuthHeader(supportSession, accessToken);
      headers.set(headerName, headerValue);
      return headers;
    };
    const accessToken = supportSession ? null : this.getAccessToken();
    return typeof accessToken === 'object' && accessToken !== null ? accessToken.then(withAuth) : withAuth(accessToken);
  }

  private async renewedHeaders(supportSession: SupportSession | null): Promise<Headers | null> {
    if (supportSession !== null || this.renewAccessToken === undefined) {
      return null;
    }
    const renewed = await this.renewAccessToken();
    return renewed ? new Headers({ Authorization: `Bearer ${renewed}` }) : null;
  }
}

// Deliberately synchronous: the caller already resolves `accessToken` (or skips resolving it) via
// its own single `await this.getAccessToken()`, so wrapping the decision itself in an `async`
// method would add a second, unnecessary microtask tick on every call and has previously broken
// timing-sensitive callers.
//
// A support session (platform staff impersonating the organization for a fixed window) has no
// staff access token at all — that's expected, not an error. It authenticates with its own grant
// header instead of `Authorization: Bearer`. Outside support mode, a missing token is still fatal:
// it means the caller is signed out and the request would otherwise reach the API unauthenticated.
function resolveAuthHeader(
  supportSession: SupportSession | null,
  accessToken: string | null
): [name: string, value: string] {
  if (supportSession) {
    return [SUPPORT_GRANT_HEADER_NAME, supportSession.sessionToken];
  }
  if (!accessToken) {
    throw new Error('Operator access token is missing.');
  }
  return ['Authorization', `Bearer ${accessToken}`];
}
