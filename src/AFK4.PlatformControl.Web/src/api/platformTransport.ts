import { ApiError, TransportErrorCodes, fetchWithTimeout, request } from '@afk4/http';
import {
  clearSession,
  sessionFromSignInResponse,
  writeSession,
  type PlatformAdminSession
} from '../auth/tokenStore';
import type {
  FetchLike,
  PlatformAdminSignInChallengeResponse,
  PlatformAdminSignInResponse,
  TwoFactorSetupConfirmResponse,
  TwoFactorSetupResponse
} from './types';

// Result of step 1 of sign-in: password alone never yields a working session anymore, only a
// short-lived challenge token that must be redeemed via completeTwoFactorSetup/completeTwoFactor.
// `expiresAtUtc` is carried through so the UI can tell "the window ran out" apart from "the code
// was wrong" — the server answers both with a bare 401, and only the client knows the clock.
export type SignInOutcome = {
  kind: 'challenge';
  challengeToken: string;
  twoFactorConfigured: boolean;
  expiresAtUtc: string;
};

// Одна ошибка на все приложения живёт в @afk4/http; имя для экранов Панели прежнее.
export { ApiError as PlatformApiError, TransportErrorCodes };

// Thrown when a 200 sign-in response doesn't match the shape the current bundle expects. Deploys
// of the Platform API and the panel bundle are two independent Coolify apps with no shared release
// artifact, so there is always a window where one is ahead of the other: an old cached bundle can
// hit a new API that answers step 1 with a two-factor challenge instead of a session, or a new
// bundle can hit an old API that never issued a challenge/step-2 tokens at all. Either way the
// wrong shape must not be quietly assembled into a session with undefined fields — see
// describeApiError, which turns this into the localized "reload the page" message instead of a
// generic transport error.
export class PlatformStaleClientError extends Error {
  public constructor() {
    super('Platform API response shape did not match this panel build — client/server version mismatch.');
    this.name = 'PlatformStaleClientError';
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isValidChallengeResponse(body: PlatformAdminSignInChallengeResponse): boolean {
  return isNonEmptyString(body.challengeToken)
    && typeof body.twoFactorConfigured === 'boolean'
    && isNonEmptyString(body.expiresAtUtc);
}

// A session response is only trustworthy once it actually carries working tokens — an old API
// answering step 2 with (what used to be) the whole session on step 1, or any other shape that
// isn't this panel's current contract, must not be handed to sessionFromSignInResponse() as-is.
function isValidSessionResponse(body: PlatformAdminSignInResponse): boolean {
  return isNonEmptyString(body.accessToken) && isNonEmptyString(body.refreshToken);
}

export interface PlatformTransportOptions {
  baseUrl: string;
  fetchImpl?: FetchLike;
  session: PlatformAdminSession | null;
  onSessionChanged: (session: PlatformAdminSession | null) => void;
  /// Предел ожидания ответа. Задаётся только в тестах — ждать в них настоящие двадцать секунд нечем.
  timeoutMs?: number;
}

/**
 * Shared HTTP plumbing for the platform-admin API: session lifecycle
 * (sign-in/out, single-flight refresh on 401) and header building. The request itself (timeout,
 * 401 retry, error decoding) is the shared `@afk4/http` layer; domain clients compose an instance
 * instead of duplicating it.
 */
export class PlatformTransport {
  private session: PlatformAdminSession | null;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly onSessionChanged: (session: PlatformAdminSession | null) => void;
  private readonly timeoutMs: number | undefined;
  private inflightRefresh: Promise<PlatformAdminSession | null> | null = null;

  public constructor(options: PlatformTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/u, '');
    this.fetchImpl = options.fetchImpl;
    this.session = options.session;
    this.onSessionChanged = options.onSessionChanged;
    this.timeoutMs = options.timeoutMs;
  }

  public getSession(): PlatformAdminSession | null {
    return this.session;
  }

  // Step 1: password only ever earns a challenge token now — no session is applied here. The
  // caller decides where to go next from `twoFactorConfigured`: an already-configured admin goes
  // to completeTwoFactor (verify), a first-timer goes to beginTwoFactorSetup.
  public async signIn(userName: string, password: string): Promise<SignInOutcome> {
    const body = await this.post<PlatformAdminSignInChallengeResponse>(
      '/api/platform/auth/sign-in', { userName, password }, 'Sign-in failed.');
    if (!isValidChallengeResponse(body)) {
      throw new PlatformStaleClientError();
    }
    return {
      kind: 'challenge',
      challengeToken: body.challengeToken,
      twoFactorConfigured: body.twoFactorConfigured,
      expiresAtUtc: body.expiresAtUtc
    };
  }

  // Step 2a (first-time setup): returns the TOTP secret/QR link for a challenge that hasn't
  // configured 2FA yet. No session change — the admin hasn't proven a code yet.
  public beginTwoFactorSetup(challengeToken: string): Promise<TwoFactorSetupResponse> {
    return this.post<TwoFactorSetupResponse>('/api/platform/auth/2fa/setup', { challengeToken }, 'Two-factor setup failed.');
  }

  // Step 2a confirm: proves the first TOTP code and issues the real session plus one-time
  // recovery codes. This is the only place a first-time setup applies a session.
  public async completeTwoFactorSetup(challengeToken: string, code: string): Promise<TwoFactorSetupConfirmResponse> {
    const body = await this.post<TwoFactorSetupConfirmResponse>(
      '/api/platform/auth/2fa/setup/confirm', { challengeToken, code }, 'Two-factor setup confirmation failed.');
    if (body.session === undefined || !isValidSessionResponse(body.session)) {
      throw new PlatformStaleClientError();
    }
    this.applySession(sessionFromSignInResponse(body.session));
    return body;
  }

  // Step 2b: for an already-configured admin, verifies either a TOTP code or a recovery code and
  // issues the working session.
  public async completeTwoFactor(challengeToken: string, code: string): Promise<PlatformAdminSession> {
    const body = await this.post<PlatformAdminSignInResponse>(
      '/api/platform/auth/2fa/verify', { challengeToken, code }, 'Two-factor verification failed.');
    if (!isValidSessionResponse(body)) {
      throw new PlatformStaleClientError();
    }
    const session = sessionFromSignInResponse(body);
    this.applySession(session);
    return session;
  }

  public async signOut(): Promise<void> {
    if (this.session === null) {
      return;
    }
    try {
      await fetchWithTimeout(`${this.baseUrl}/api/platform/auth/sign-out`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ refreshToken: this.session.refreshToken })
      }, this.transport());
    } finally {
      this.applySession(null);
    }
  }

  public send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.authorized<T>({ method, path, body, signal });
  }

  /**
   * Скачивание файла. Отдельно от `send`, потому что тело здесь не JSON, а байты: собрать ссылку
   * и отдать её браузеру нельзя — запрос обязан нести токен, а `<a href>` его не несёт.
   */
  public download(path: string): Promise<Blob> {
    return this.authorized<Blob>({ method: 'GET', path, read: (response) => response.blob() });
  }

  /**
   * Запрос, который сервер не выполнит дважды по одному ключу.
   *
   * Ключ можно передать снаружи и это главное: повтор после «не дождались ответа» обязан нести
   * ТОТ ЖЕ ключ, иначе повторная попытка человека — это второй счёт, вторая организация, второе
   * списание. Свой ключ на каждый вызов защищает только от двойного клика по одной кнопке.
   */
  public sendIdempotent<T>(
    method: string,
    path: string,
    body: unknown | undefined,
    key?: string
  ): Promise<T> {
    return this.authorized<T>({ method, path, body, extraHeaders: { 'Idempotency-Key': key ?? crypto.randomUUID() } });
  }

  private authorized<T>(call: {
    method: string;
    path: string;
    body?: unknown;
    signal?: AbortSignal;
    extraHeaders?: Record<string, string>;
    read?: (response: Response) => Promise<T>;
  }): Promise<T> {
    return request<T>({
      ...this.transport(),
      url: `${this.baseUrl}${call.path}`,
      method: call.method,
      body: call.body,
      signal: call.signal,
      read: call.read,
      headers: () => ({ ...this.authHeaders(), ...call.extraHeaders }),
      renew: async () => (this.session !== null && (await this.refreshTokenOnce()) !== null ? this.authHeaders() : null)
    });
  }

  private post<T>(path: string, body: unknown, fallbackMessage: string): Promise<T> {
    return request<T>({
      ...this.transport(),
      url: `${this.baseUrl}${path}`,
      method: 'POST',
      body,
      fallbackMessage
    });
  }

  private transport() {
    return { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs };
  }

  private authHeaders(): Record<string, string> {
    return this.session !== null && this.session.accessToken.length > 0
      ? { Authorization: `Bearer ${this.session.accessToken}` }
      : {};
  }

  private async refreshTokenOnce(): Promise<PlatformAdminSession | null> {
    if (this.inflightRefresh !== null) {
      return this.inflightRefresh;
    }
    this.inflightRefresh = (async (): Promise<PlatformAdminSession | null> => {
      if (this.session === null) {
        return null;
      }
      try {
        const response = await fetchWithTimeout(`${this.baseUrl}/api/platform/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: this.session.refreshToken })
        }, this.transport());
        // Токен отвергнут — сессии больше нет, и держать её значит водить человека по пустым
        // экранам. Всё остальное (500, 502, молчащий сервер, оборванная сеть) — беда на той
        // стороне: продлить не вышло сейчас, но выкидывать за это из панели нельзя, иначе
        // короткий сбой стоит администратору повторного входа с кодом из телефона.
        if (response.status === 401 || response.status === 403) {
          this.applySession(null);
          return null;
        }
        if (!response.ok) {
          return null;
        }
        const body = (await response.json()) as PlatformAdminSignInResponse;
        if (!isValidSessionResponse(body)) {
          throw new PlatformStaleClientError();
        }
        const refreshed = sessionFromSignInResponse(body);
        this.applySession(refreshed);
        return refreshed;
      } finally {
        this.inflightRefresh = null;
      }
    })();
    return this.inflightRefresh;
  }

  private applySession(session: PlatformAdminSession | null): void {
    this.session = session;
    if (session === null) {
      clearSession();
    } else {
      writeSession(session);
    }
    this.onSessionChanged(session);
  }
}
