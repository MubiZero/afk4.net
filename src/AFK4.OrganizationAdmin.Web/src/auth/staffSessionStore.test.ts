import { test, expect, beforeEach, afterEach } from 'bun:test';
import {
  readStoredSession, writeStoredSession, clearStoredSession, isAccessTokenExpired, REMEMBER_SIGN_IN_MS
} from './staffSessionStore';
import type { OperatorAuthSession } from '../authClient';

const sample: OperatorAuthSession = {
  staffUserId: 's1', organizationId: 'o1', displayName: 'Owner',
  accessToken: 'a.b', accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
  refreshToken: 'r.b', refreshTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
  branchIds: ['b1', 'b2'], permissions: ['organization.pos.sell'], roleNames: ['branch_manager']
};

beforeEach(() => clearStoredSession());

function installHost() {
  (window as unknown as { chrome?: unknown }).chrome = {
    webview: { postMessage: () => {}, addEventListener: () => {}, removeEventListener: () => {} }
  };
}

afterEach(() => {
  delete (window as unknown as { chrome?: unknown }).chrome;
  localStorage.clear();
});

test('write → read roundtrip', () => {
  writeStoredSession(sample);
  expect(readStoredSession()).toEqual(sample);
});

test('read returns null on empty / invalid', () => {
  expect(readStoredSession()).toBeNull();
  sessionStorage.setItem('afk4.staff.session', '{ broken');
  expect(readStoredSession()).toBeNull();
});

test('read rejects session without accessToken/organizationId', () => {
  sessionStorage.setItem('afk4.staff.session', JSON.stringify({ ...sample, accessToken: '' }));
  expect(readStoredSession()).toBeNull();
});

test('isAccessTokenExpired compares against expiry', () => {
  const soon = { ...sample, accessTokenExpiresAtUtc: '2000-01-01T00:00:00Z' };
  expect(isAccessTokenExpired(soon, Date.parse('2001-01-01T00:00:00Z'))).toBe(true);
  expect(isAccessTokenExpired(sample, Date.parse('2001-01-01T00:00:00Z'))).toBe(false);
});

test('isAccessTokenExpired returns true for malformed/empty expiry (fail-safe)', () => {
  const malformed = { ...sample, accessTokenExpiresAtUtc: '' };
  expect(isAccessTokenExpired(malformed, Date.now())).toBe(true);

  const broken = { ...sample, accessTokenExpiresAtUtc: 'not-a-date' };
  expect(isAccessTokenExpired(broken, Date.now())).toBe(true);
});

// Решение владельца 10.12.2026: Панель на ПК стойки, перезапущенная без интернета, пускает того, кто
// работал, а не встаёт до возврата связи.
test('the desk app remembers the sign-in across a restart, for a limited time', () => {
  installHost();
  const now = Date.parse('2026-12-10T00:00:00Z');
  writeStoredSession(sample, now);
  sessionStorage.clear(); // перезапуск приложения

  expect(readStoredSession(now + REMEMBER_SIGN_IN_MS - 1)).toEqual(sample);
  sessionStorage.clear();
  expect(readStoredSession(now + REMEMBER_SIGN_IN_MS)).toBeNull();
});

test('signing out forgets the remembered sign-in', () => {
  installHost();
  writeStoredSession(sample);
  clearStoredSession();
  expect(readStoredSession()).toBeNull();
  expect(localStorage.length).toBe(0);
});

test('a browser tab keeps the sign-in only until it closes', () => {
  writeStoredSession(sample);
  expect(localStorage.length).toBe(0);
  sessionStorage.clear();
  expect(readStoredSession()).toBeNull();
});
