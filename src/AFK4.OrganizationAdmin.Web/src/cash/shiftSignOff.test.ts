import { describe, expect, it } from 'bun:test';
import { isSignOffRequired } from './shiftSignOff';
import { PlatformApiError } from '../platformApi';

// Допуск филиала мог не подгрузиться, и тогда клиенту нечем посчитать, нужна ли подпись. Тогда
// правду знает только сервер, и его отказ надо услышать — иначе поле подписи не появится
// никогда, а смену с недостачей не закрыть.
describe('isSignOffRequired', () => {
  const error = (body: string) => new PlatformApiError(400, 'failed', { body });

  it('узнаёт отказ по коду', () => {
    expect(isSignOffRequired(error(JSON.stringify({ code: 'shift_sign_off_required' })))).toBe(true);
    expect(isSignOffRequired(error(JSON.stringify({ error: 'shift_sign_off_required' })))).toBe(true);
  });

  it('не путает его с другими отказами', () => {
    expect(isSignOffRequired(error(JSON.stringify({ code: 'shift_already_closed' })))).toBe(false);
    expect(isSignOffRequired(error('not json'))).toBe(false);
    expect(isSignOffRequired(new Error('boom'))).toBe(false);
    expect(isSignOffRequired(undefined)).toBe(false);
  });
});
