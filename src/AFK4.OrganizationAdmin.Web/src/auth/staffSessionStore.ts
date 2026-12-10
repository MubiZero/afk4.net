import { createSessionStore, type StorageLike } from '@afk4/ui/react';
import type { OperatorAuthSession } from '../authClient';
import { isHostBridgeAvailable } from '../hostBridge';
import type { StaffSignInResponse } from './staffAuthApi';

const KEY = 'afk4.staff.session';
const REMEMBERED_KEY = 'afk4.staff.remembered';

/**
 * Сколько ПК стойки помнит вход после последнего продления: дольше самой длинной смены. Пока
 * Панелью пользуются, продление сдвигает срок; приложение, закрытое на сутки, снова спросит вход.
 */
export const REMEMBER_SIGN_IN_MS = 16 * 60 * 60_000;

function isSession(value: unknown): value is OperatorAuthSession {
  const session = value as Partial<OperatorAuthSession> | null;
  return typeof session === 'object' && session !== null && !!session.accessToken && !!session.organizationId;
}

type RememberedSession = { session: OperatorAuthSession; rememberedUntilMs: number };

const store = createSessionStore(KEY, isSession);
const remembered = createSessionStore(REMEMBERED_KEY, (value): value is RememberedSession => {
  const entry = value as Partial<RememberedSession> | null;
  return typeof entry === 'object' && entry !== null && isSession(entry.session) && typeof entry.rememberedUntilMs === 'number';
});

function browserLocalStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Вход живёт до закрытия окна (sessionStorage). На ПК стойки, в приложении Панели, его копия
// переживает перезапуск: иначе Панель, перезапущенная без интернета, не пускает кассира, и стойка
// стоит до возврата связи (решение владельца 10.12.2026). В браузере копии нет.
function rememberStorage(): StorageLike | null {
  return isHostBridgeAvailable() ? browserLocalStorage() : null;
}

export function readStoredSession(nowMs = Date.now()): OperatorAuthSession | null {
  const current = store.read();
  if (current !== null) return current;
  const storage = rememberStorage();
  const entry = storage ? remembered.read(storage) : null;
  if (entry === null || entry.rememberedUntilMs <= nowMs) return null;
  store.write(entry.session);
  return entry.session;
}

export function writeStoredSession(session: OperatorAuthSession, nowMs = Date.now()): void {
  store.write(session);
  const storage = rememberStorage();
  if (storage) remembered.write({ session, rememberedUntilMs: nowMs + REMEMBER_SIGN_IN_MS }, storage);
}

export function clearStoredSession(): void {
  store.clear();
  // Копию стираем всегда: «Выйти» и отозванный вход не должны вернуться после перезапуска.
  remembered.clear(browserLocalStorage());
}

export function sessionFromSignInResponse(r: StaffSignInResponse): OperatorAuthSession {
  return {
    staffUserId: r.staffUserId,
    organizationId: r.organizationId,
    displayName: r.displayName,
    accessToken: r.accessToken,
    accessTokenExpiresAtUtc: r.accessTokenExpiresAtUtc,
    refreshToken: r.refreshToken,
    refreshTokenExpiresAtUtc: r.refreshTokenExpiresAtUtc,
    branchIds: r.branchIds,
    permissions: r.permissions,
    roleNames: r.roleNames ?? []
  };
}

export function isAccessTokenExpired(session: OperatorAuthSession, nowMs: number): boolean {
  const expiresAt = Date.parse(session.accessTokenExpiresAtUtc);
  if (Number.isNaN(expiresAt)) return true; // битый/пустой expiry — считаем истёкшим (fail-safe)
  return expiresAt <= nowMs;
}
