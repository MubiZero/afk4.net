import { describe, expect, it } from 'bun:test';
import { renderHook } from '@testing-library/react';
import { ApiError } from './apiError';
import { createAttemptKey, useAttemptKey } from './attemptKey';

describe('ключ попытки', () => {
  it('повтор той же попытки несёт тот же ключ', () => {
    const attempt = createAttemptKey();
    const body = { amountMinorUnits: 5000 };

    expect(attempt.forSubject(body)).toBe(attempt.forSubject(body));
  });

  // Иначе форма после правки суммы перестала бы отправляться: сервер отвергает тот же ключ с
  // другим телом (422, «ключ повторён с другим запросом»).
  it('исправленная форма: другая попытка, другой ключ', () => {
    const attempt = createAttemptKey();

    expect(attempt.forSubject({ amountMinorUnits: 7000 })).not.toBe(attempt.forSubject({ amountMinorUnits: 5000 }));
  });

  it('успех: следующая попытка новая', () => {
    const attempt = createAttemptKey();
    const first = attempt.forSubject('x');
    attempt.settle();

    expect(attempt.forSubject('x')).not.toBe(first);
  });

  it('исход неизвестен (обрыв, таймаут, 5xx): ключ остаётся, повтор будет узнан сервером', () => {
    for (const error of [new ApiError(0, 'x'), new ApiError(503, 'x'), new TypeError('Failed to fetch')]) {
      const attempt = createAttemptKey();
      const first = attempt.forSubject('x');
      attempt.settle(error);

      expect(attempt.forSubject('x')).toBe(first);
    }
  });

  it('отказ сервера (4xx): ключ меняется', () => {
    const attempt = createAttemptKey();
    const first = attempt.forSubject('x');
    attempt.settle(new ApiError(409, 'x', { code: 'insufficient_balance' }));

    expect(attempt.forSubject('x')).not.toBe(first);
  });

  it('хук отдаёт один и тот же держатель между перерисовками', () => {
    const { result, rerender } = renderHook(() => useAttemptKey());
    const first = result.current.forSubject('x');
    rerender();

    expect(result.current.forSubject('x')).toBe(first);
  });
});
