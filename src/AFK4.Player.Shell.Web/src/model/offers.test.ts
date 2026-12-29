import { describe, expect, it } from 'bun:test';
import { ApiError } from '@afk4/http';
import { clubTime, packageMinuteOptions, startErrorKey } from './offers';

describe('предложения времени', () => {
  it('из пакета — те же часы, пока хватает, и всё оставшееся', () => {
    expect(packageMinuteOptions(200)).toEqual([60, 120, 180, 200]);
    expect(packageMinuteOptions(300)).toEqual([60, 120, 180, 300]);
    expect(packageMinuteOptions(45)).toEqual([45]);
    expect(packageMinuteOptions(0)).toEqual([]);
  });

  it('«до скольки» — по часам клуба, а не ПК', () => {
    expect(clubTime('2026-09-25T15:40:00Z', 'Asia/Dushanbe', 'ru')).toBe('20:40');
  });

  // Язык тот же, что у остального интерфейса (@afk4/i18n): таджикское время не должно стать
  // американским «8:40 PM», как это делает Intl, а английское читается так же, как в Панели.
  it('время на таджикском двадцатичетырёхчасовое, на английском как в Панели', () => {
    expect(clubTime('2026-09-25T15:40:00Z', 'Asia/Dushanbe', 'tg')).toBe('20:40');
    expect(clubTime('2026-09-25T15:40:00Z', 'Asia/Dushanbe', 'en')).toBe('08:40 PM');
  });

  it('отказы старта — своими словами, и после денежного цены перечитываются', () => {
    expect(startErrorKey(new ApiError(409, 'x', { code: 'insufficient_balance' }))).toEqual({
      key: 'playerShell.chooseTime.error.insufficient',
      reload: true
    });
    expect(startErrorKey(new ApiError(409, 'x', { code: 'device_in_maintenance' })).key).toBe('playerShell.chooseTime.error.maintenance');
    expect(startErrorKey(new TypeError('Failed to fetch')).key).toBe('playerShell.chooseTime.error.offline');
    // Остаток окна тает, пока гость выбирает: варианты перечитываются, иначе тот же отказ по кругу.
    expect(startErrorKey(new ApiError(409, 'x', { code: 'package_outside_its_hours' }))).toEqual({ key: 'common.player.packageClosed', reload: true });
    expect(startErrorKey(new ApiError(400, 'x', { code: 'open_shift_required' })).key).toBe('common.player.noShift');
  });
});
