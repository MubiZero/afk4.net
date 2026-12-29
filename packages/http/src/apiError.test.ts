import { describe, expect, it } from 'bun:test';
import { ApiError, isOutcomeUnknown } from './apiError';

const failure = (status: number, body = '') => new ApiError(status, 'x', { body });

describe('ApiError: разбор тела', () => {
  it('имя отказа лежит в error: оно же и code', () => {
    const error = failure(409, JSON.stringify({ error: 'insufficient_balance' }));
    expect(error.code).toBe('insufficient_balance');
    expect(error.error).toBe('insufficient_balance');
  });

  it('есть и code, и человеческая фраза в error: code точнее', () => {
    const error = failure(409, JSON.stringify({ error: 'Seat is booked.', code: 'seat_booked' }));
    expect(error.code).toBe('seat_booked');
    expect(error.error).toBe('Seat is booked.');
  });

  it('прочие поля тела доступны из details, повторный разбор не нужен', () => {
    const error = failure(409, JSON.stringify({ requiresApproval: true, remainingAttempts: 2 }));
    expect(error.details?.requiresApproval).toBe(true);
    expect(error.remainingAttempts).toBe(2);
    expect(error.code).toBeNull();
  });

  it('тело не JSON, пустое или не объект: поля пусты, статус на месте', () => {
    for (const body of ['', '<html>502</html>', '[1]', '"text"', 'null']) {
      const error = failure(502, body);
      expect([error.code, error.error, error.details, error.status]).toEqual([null, null, null, 502]);
      expect(error.body).toBe(body);
    }
  });

  it('явные поля важнее тела', () => {
    expect(new ApiError(0, 'x', { code: 'transport_timeout' }).code).toBe('transport_timeout');
  });

  it('fromResponse: сообщение называет причину сервера, а без неё статус', async () => {
    const named = await ApiError.fromResponse(new Response('{"error":"Name taken.","status":"draft"}', { status: 409 }));
    expect(named.message).toBe('Name taken. (draft)');
    const bare = await ApiError.fromResponse(new Response('', { status: 503 }), 'Save failed.');
    expect(bare.message).toBe('Save failed.');
    expect(bare.status).toBe(503);
  });
});

describe('isOutcomeUnknown', () => {
  it('нет ответа, 5xx, 408, 425, 429 и не ApiError: исход неизвестен', () => {
    for (const status of [0, 500, 502, 503, 408, 425, 429]) expect(isOutcomeUnknown(failure(status))).toBe(true);
    expect(isOutcomeUnknown(new TypeError('Failed to fetch'))).toBe(true);
  });

  it('прочие 4xx: сервер прочитал и отказал', () => {
    for (const status of [400, 401, 403, 404, 409, 422]) expect(isOutcomeUnknown(failure(status))).toBe(false);
  });
});

describe('concurrent_change', () => {
  it('keeps the retry key: the first of the two actions may have gone through', () => {
    const failure = new ApiError(409, 'x', { body: '{"error":"concurrent_change","code":"concurrent_change","traceId":"abc"}' });
    expect(isOutcomeUnknown(failure)).toBe(true);
    expect(failure.traceId).toBe('abc');
  });
});
