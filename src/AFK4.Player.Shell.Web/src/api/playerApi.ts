import type { PlayerShellStateDto } from '@afk4/contracts';
import { ApiError, request } from '@afk4/http';

/**
 * Запросы экрана к серверу клуба (спека, §4.4): `fetch` на адрес API, который назвал агент.
 * Заголовок с токеном подставляет хост — страница токенов не видит и сама их не шлёт.
 * Сбои и отказы приходят одним `ApiError` из `@afk4/http`: статус 0 — ответа не было, иначе
 * `code` — код отказа сервера (`insufficient_balance`, `seating_code_invalid`).
 */

declare global {
  interface Window {
    __AFK4_PLAYER_CONFIG__?: { platformBaseUrl?: string };
  }
}

/** Адрес API: агента — в первую очередь, это тот же адрес, для которого хост подставляет токен. */
export function apiBaseUrl(state: PlayerShellStateDto | null): string | null {
  return state?.apiBaseUrl || window.__AFK4_PLAYER_CONFIG__?.platformBaseUrl || null;
}

/**
 * Событие окна: сервер ответил 401 — вход игрока на этом ПК погашен. Экран слушает его и выходит,
 * а не показывает «не получилось» под чужим именем.
 */
export const PLAYER_UNAUTHORIZED_EVENT = 'afk4:player-unauthorized';

export function getJson<T>(baseUrl: string, path: string, signal?: AbortSignal): Promise<T> {
  return call<T>(baseUrl, path, { signal });
}

export function postJson<T>(baseUrl: string, path: string, body: unknown, timeoutMs?: number): Promise<T> {
  return call<T>(baseUrl, path, { method: 'POST', body, timeoutMs });
}

export function putJson<T>(baseUrl: string, path: string, body: unknown): Promise<T> {
  return call<T>(baseUrl, path, { method: 'PUT', body });
}

export function deleteJson<T = null>(baseUrl: string, path: string): Promise<T> {
  return call<T>(baseUrl, path, { method: 'DELETE' });
}

async function call<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number }
): Promise<T> {
  try {
    return await request<T>({ ...options, url: new URL(path, baseUrl), headers: { Accept: 'application/json' } });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) window.dispatchEvent(new Event(PLAYER_UNAUTHORIZED_EVENT));
    throw cause;
  }
}
