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

  it('отказы старта — своими словами, и после денежного цены перечитываются', () => {
    expect(startErrorKey(new ApiError(409, 'x', { code: 'insufficient_balance' }))).toEqual({
      key: 'playerShell.chooseTime.error.insufficient',
      reload: true
    });
    expect(startErrorKey(new ApiError(409, 'x', { code: 'device_in_maintenance' })).key).toBe('playerShell.chooseTime.error.maintenance');
    expect(startErrorKey(new TypeError('Failed to fetch')).key).toBe('playerShell.chooseTime.error.offline');
  });
});
