import { describe, expect, it } from 'bun:test';
import type { MessageKey } from '@afk4/i18n';
import { projectFirstSignInError, projectNextStepError, projectPinSignInError } from './signInErrors';
import { ApiError } from '@afk4/http';

// Ключ вместо текста: проверяется выбор слов, а не сами слова.
const t = (key: MessageKey, values?: Record<string, string | number>) =>
  values ? `${key}(${JSON.stringify(values)})` : key;

describe('projectPinSignInError', () => {
  it('blames only the PIN once the number is known, and login or PIN otherwise', () => {
    expect(projectPinSignInError(new ApiError(401, 'Auth request failed.'), 'phone', t)).toBe('op.auth.error.wrongPin');
    expect(projectPinSignInError(new ApiError(401, 'Auth request failed.'), 'login', t)).toBe('auth.error.invalid');
  });

  it('tells a locked account apart from an address that asked too often', () => {
    expect(projectPinSignInError(new ApiError(429, 'Auth request failed.', { body: JSON.stringify({ code: 'too_many_password_attempts' }) }), 'phone', t)).toBe('auth.error.lockedOut');
    expect(projectPinSignInError(new ApiError(429, 'Auth request failed.'), 'phone', t)).toBe('op.auth.error.tooFast');
  });

  it('names another club’s number on a connected Panel', () => {
    expect(projectPinSignInError(new ApiError(403, 'Auth request failed.'), 'phone', t)).toBe('op.auth.error.otherClub');
  });

  it('blames the connection, not the PIN, when the server did not answer or broke', () => {
    expect(projectPinSignInError(new TypeError('Failed to fetch'), 'phone', t)).toBe('op.auth.error.offline');
    expect(projectPinSignInError(new ApiError(503, 'Auth request failed.'), 'login', t)).toBe('op.auth.error.offline');
    expect(projectFirstSignInError(new TypeError('Failed to fetch'), t)).toBe('op.auth.error.offline');
  });

  it('keeps the generic words for a refusal it cannot name', () => {
    expect(projectPinSignInError(new ApiError(400, 'Auth request failed.'), 'phone', t)).toBe('auth.error.generic');
  });
});

describe('projectNextStepError', () => {
  it('sends a dead code and an unknown number to the manager with different words', () => {
    expect(projectNextStepError('invite-expired', t)).toBe('op.auth.firstSignIn.expired');
    expect(projectNextStepError('unknown', t)).toBe('op.auth.phone.unknown');
  });
});

describe('projectFirstSignInError', () => {
  it('counts the tries left, and calls the last miss a dead code', () => {
    expect(projectFirstSignInError(new ApiError(400, 'Auth request failed.', { body: JSON.stringify({ error: 'invalid_code', remainingAttempts: 2 }) }), t))
      .toBe('op.auth.firstSignIn.wrongCode({"count":2})');
    expect(projectFirstSignInError(new ApiError(400, 'Auth request failed.', { body: JSON.stringify({ error: 'invalid_code', remainingAttempts: 0 }) }), t))
      .toBe('op.auth.firstSignIn.expired');
  });

  it('treats an expired and a spent code alike', () => {
    expect(projectFirstSignInError(new ApiError(410, 'Auth request failed.', { body: JSON.stringify({ error: 'code_expired' }) }), t)).toBe('op.auth.firstSignIn.expired');
    expect(projectFirstSignInError(new ApiError(429, 'Auth request failed.', { body: JSON.stringify({ error: 'too_many_attempts' }) }), t)).toBe('op.auth.firstSignIn.expired');
  });

  it('names a full staff plan', () => {
    expect(projectFirstSignInError(new ApiError(409, 'Auth request failed.', { body: JSON.stringify({ code: 'plan_limit' }) }), t)).toBe('op.auth.firstSignIn.planLimit');
  });
});
