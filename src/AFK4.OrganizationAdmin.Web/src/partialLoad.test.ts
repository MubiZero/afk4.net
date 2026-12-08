import { describe, expect, it } from 'bun:test';
import { side } from './partialLoad';

describe('side', () => {
  it('успех и отказ становятся данными, а не исключением', async () => {
    const failure = new Error('нет прав');

    expect(await side(Promise.resolve(7))).toEqual({ ok: true, value: 7 });
    expect(await side(Promise.reject(failure))).toEqual({ ok: false, failure });
  });
});
