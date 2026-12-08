import { createSessionStore, type StorageLike } from '@afk4/ui/react';
import type { PlatformAdminSignInResponse } from '../api/types';

const STORAGE_KEY = 'afk4.platform.session';

export interface PlatformAdminSession {
  platformAdminId: string;
  userName: string;
  displayName: string;
  roles: string[];
  permissions: string[];
  accessToken: string;
  accessTokenExpiresAtUtc: string;
  refreshToken: string;
  refreshTokenExpiresAtUtc: string;
}

export type SessionStorageLike = StorageLike;

/// Сессия, пережившая обновление приложения, может оказаться другой формы: поля появлялись и
/// исчезали между версиями. Проверяем её целиком, а не по одному токену — иначе полусессия
/// проходит дальше и роняет экран на первом же обращении к правам, причём вместо формы входа
/// администратор видит белую страницу и думает, что упал сервер.
function isSession(value: unknown): value is PlatformAdminSession {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<PlatformAdminSession>;
  return isNonEmptyString(candidate.accessToken)
    && isNonEmptyString(candidate.refreshToken)
    && isNonEmptyString(candidate.platformAdminId)
    && typeof candidate.userName === 'string'
    && typeof candidate.displayName === 'string'
    && Array.isArray(candidate.roles)
    && Array.isArray(candidate.permissions);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

const store = createSessionStore(STORAGE_KEY, isSession);

export const readSession = store.read;
export const writeSession = store.write;
export const clearSession = store.clear;

export function sessionFromSignInResponse(response: PlatformAdminSignInResponse): PlatformAdminSession {
  return {
    platformAdminId: response.platformAdminId,
    userName: response.userName,
    displayName: response.displayName,
    roles: response.roles,
    permissions: response.permissions,
    accessToken: response.accessToken,
    accessTokenExpiresAtUtc: response.accessTokenExpiresAtUtc,
    refreshToken: response.refreshToken,
    refreshTokenExpiresAtUtc: response.refreshTokenExpiresAtUtc
  };
}

export function isAccessTokenExpired(session: PlatformAdminSession, now: Date = new Date()): boolean {
  const expiresAt = Date.parse(session.accessTokenExpiresAtUtc);
  if (Number.isNaN(expiresAt)) {
    return true;
  }
  return expiresAt <= now.getTime();
}
