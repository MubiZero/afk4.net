import { createSessionStore } from '@afk4/ui/react';
import type { OperatorAuthSession } from '../authClient';
import type { StaffSignInResponse } from './staffAuthApi';

const KEY = 'afk4.staff.session';

const store = createSessionStore(KEY, (value): value is OperatorAuthSession => {
  const session = value as Partial<OperatorAuthSession> | null;
  return typeof session === 'object' && session !== null && !!session.accessToken && !!session.organizationId;
});

export const readStoredSession = () => store.read();
export const writeStoredSession = (session: OperatorAuthSession) => store.write(session);
export const clearStoredSession = () => store.clear();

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
