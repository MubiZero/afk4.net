import { describe, expect, it } from 'bun:test';
import { describePasswordResetError } from './passwordResetError';

const t = (key: string) => key;

describe('отказ при сбросе пароля', () => {
  it('называет причину по коду сервера', () => {
    expect(describePasswordResetError('invalid_phone', null, t)).toBe('auth.forgot.phone.error.invalidPhone');
    expect(describePasswordResetError('code_expired', null, t)).toBe('auth.forgot.phone.error.expired');
    expect(describePasswordResetError('too_many_attempts', null, t)).toBe('auth.forgot.phone.error.tooMany');
  });

  it('у неверного кода показывает остаток попыток, если он известен', () => {
    expect(describePasswordResetError('invalid_code', null, t)).toBe('auth.forgot.phone.error.invalidCode');
    expect(describePasswordResetError('invalid_code', 2, t)).toBe('auth.forgot.phone.error.invalidCode auth.forgot.phone.error.remaining: 2');
  });

  it('незнакомое и пустое — общая фраза', () => {
    expect(describePasswordResetError('boom', null, t)).toBe('auth.forgot.phone.error.generic');
    expect(describePasswordResetError(null, null, t)).toBe('auth.forgot.phone.error.generic');
  });
});
