import { test, expect } from 'bun:test';
import { ApiError } from '@afk4/http';
import { StaffAuthApi, isUnauthorizedStaffAuthError } from './staffAuthApi';

const organizationId = '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('signInByLogin returns session on 200', async () => {
  const api = new StaffAuthApi('http://x/', async (url, init) => {
    expect(String(url)).toBe('http://x/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in-by-login');
    expect(JSON.parse(String(init?.body))).toEqual({ login: 'u', password: 'p' });
    return jsonResponse(200, { staffUserId: 's', organizationId: 'o', displayName: 'D',
      accessToken: 'a', accessTokenExpiresAtUtc: 'x', refreshToken: 'r', refreshTokenExpiresAtUtc: 'y',
      branchIds: ['b1'], permissions: [], roleNames: [] });
  });
  const s = await api.signInByLogin(organizationId, 'u', 'p');
  expect(s.branchIds).toEqual(['b1']);
});

test('signInByLogin treats a legacy club collision response as an API error', async () => {
  const api = new StaffAuthApi('http://x/', async () =>
    jsonResponse(409, { clubs: [{ organizationId: 'o1', name: 'Club 1' }, { organizationId: 'o2', name: 'Club 2' }] }));
  const err = await api.signInByLogin(organizationId, 'u', 'p').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(409);
});

test('signInByLogin throws on 401', async () => {
  const api = new StaffAuthApi('http://x/', async () => jsonResponse(401, {}));
  await expect(api.signInByLogin(organizationId, 'u', 'p')).rejects.toThrow();
});

test('signInByLogin throws a ApiError with the status and parsed body on 401', async () => {
  const api = new StaffAuthApi('http://x/', async () => jsonResponse(401, { error: 'invalid_credentials' }));
  const err = await api.signInByLogin(organizationId, 'u', 'p').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(401);
  expect((err as ApiError).details).toEqual({ error: 'invalid_credentials' });
  expect((err as ApiError).code).toBe('invalid_credentials');
  expect(isUnauthorizedStaffAuthError(err)).toBe(true);
});

test('refresh throws a non-401 ApiError on a server error, without flagging it as unauthorized', async () => {
  const api = new StaffAuthApi('http://x/', async () => jsonResponse(500, { error: 'internal_error' }));
  const err = await api.refresh('o', 'r').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(500);
  expect(isUnauthorizedStaffAuthError(err)).toBe(false);
});

test('ApiError tolerates a non-JSON error body', async () => {
  const api = new StaffAuthApi('http://x/', async () => new Response('Gateway Timeout', { status: 504 }));
  const err = await api.refresh('o', 'r').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(504);
  expect((err as ApiError).details).toBeNull();
});

test('refresh posts organizationId + refreshToken', async () => {
  const api = new StaffAuthApi('http://x/', async (url, init) => {
    expect(String(url)).toBe('http://x/api/organizations/o/auth/staff/refresh');
    expect(JSON.parse(String(init?.body))).toEqual({ organizationId: 'o', refreshToken: 'r' });
    return jsonResponse(200, { staffUserId: 's', organizationId: 'o', displayName: 'D',
      accessToken: 'a2', accessTokenExpiresAtUtc: 'x', refreshToken: 'r2', refreshTokenExpiresAtUtc: 'y',
      branchIds: ['b1'], permissions: [], roleNames: [] });
  });
  const s = await api.refresh('o', 'r');
  expect(s.accessToken).toBe('a2');
});
