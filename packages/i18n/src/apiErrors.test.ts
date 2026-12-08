import { describe, expect, it } from 'bun:test';
import { StaffAuthErrorCodeNames } from '@afk4/contracts';
import { ApiError, TransportErrorCodes } from '@afk4/http';
import { SHARED_ERROR_CODE_KEYS, retryCanHelp, statusErrorKey } from './apiErrors';
import { messages } from './messages';

describe('statusErrorKey', () => {
  it('отличает нехватку прав, пропавший объект, конфликт и сбой сервера', () => {
    expect(statusErrorKey(401)).toBe('error.status.forbidden');
    expect(statusErrorKey(403)).toBe('error.status.forbidden');
    expect(statusErrorKey(404)).toBe('error.status.notFound');
    for (const status of [409, 412, 422]) expect(statusErrorKey(status)).toBe('error.status.conflict');
    expect(statusErrorKey(500)).toBe('error.status.server');
    expect(statusErrorKey(400)).toBe('error.status.invalid');
  });

  it('«не дождались» и «не дозвонились» звучат по-разному', () => {
    expect(statusErrorKey(0, TransportErrorCodes.Timeout)).toBe('error.status.timeout');
    expect(statusErrorKey(0, TransportErrorCodes.Network)).toBe('error.status.network');
    expect(statusErrorKey(0)).toBe('error.status.network');
  });

  it('у каждой фразы есть настоящий перевод на все языки', () => {
    for (const status of [0, 403, 404, 409, 400, 503]) {
      const key = statusErrorKey(status);
      expect(messages.ru[key].length).toBeGreaterThan(0);
      expect(messages.en[key]).not.toBe(messages.ru[key]);
      expect(messages.tg[key]).not.toBe(messages.ru[key]);
    }
  });
});

describe('SHARED_ERROR_CODE_KEYS', () => {
  it('называет блокировку входа одной фразой для кассы и мастера', () => {
    expect(SHARED_ERROR_CODE_KEYS[StaffAuthErrorCodeNames.TooManyPasswordAttempts]).toBe('error.code.tooManyPasswordAttempts');
  });
});

describe('retryCanHelp', () => {
  // Кнопка «Повторить» под отказом по правам обманывает: сколько ни жми, ответ тот же.
  it('не обещает повтор там, где ответ не изменится', () => {
    for (const status of [400, 401, 403, 404, 422]) expect(retryCanHelp(new ApiError(status, 'x'))).toBe(false);
  });

  it('обещает повтор при сбоях, которые проходят', () => {
    for (const status of [0, 408, 409, 412, 429, 500, 503]) expect(retryCanHelp(new ApiError(status, 'x'))).toBe(true);
  });

  it('неизвестный сбой повтор не запрещает', () => {
    expect(retryCanHelp(new TypeError('network'))).toBe(true);
    expect(retryCanHelp(undefined)).toBe(true);
  });
});
