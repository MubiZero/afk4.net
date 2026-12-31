import { describe, expect, it } from 'bun:test';
import { ApiError } from '@afk4/http';
import { devScenarioState } from '../host/devHost';
import { extendUnavailableKey, sessionActionErrorKey, sessionRole } from './session';

const owner = '00000000-0000-4000-8000-000000000020';
const playing = devScenarioState('session')!;

describe('кто перед экраном сессии', () => {
  it('вошёл тот, чья сессия, — деньги здесь', () => {
    expect(sessionRole(playing, { signedIn: true, displayName: 'Алишер', playerAccountId: owner })).toBe('owner');
  });

  it('сессия игрока, а на ПК он не вошёл — продлить можно, войдя', () => {
    expect(sessionRole(playing, { signedIn: false })).toBe('signInToManage');
  });

  it('вошёл не тот — чужими деньгами не распоряжается', () => {
    expect(sessionRole(playing, { signedIn: true, displayName: 'Другой', playerAccountId: 'other' })).toBe('otherPlayer');
  });

  it('посадила стойка без счёта — продлевает администратор', () => {
    expect(sessionRole({ ...playing, sessionOwnerKind: 'guest', sessionOwnerPlayerAccountId: null }, { signedIn: false })).toBe('counter');
  });

  it('сессия только началась и владельца ещё не знают — ни чужой подсказки, ни денежных кнопок', () => {
    const justStarted = { ...playing, sessionOwnerKind: null, sessionOwnerPlayerAccountId: null };
    expect(sessionRole(justStarted, { signedIn: true, displayName: 'Алишер', playerAccountId: owner })).toBe('pending');
  });
});

describe('почему продлить нельзя', () => {
  it('сессия по пакету и сессия у стойки — своими словами', () => {
    expect(extendUnavailableKey('package_session')).toBe('playerShell.extend.unavailable.package');
    expect(extendUnavailableKey('not_prepaid')).toBe('common.player.extendByAdmin');
    expect(extendUnavailableKey('locked_by_staff')).toBe('common.player.lockedByStaff');
    expect(extendUnavailableKey(null)).toBeNull();
  });

  it('отказы действий — по коду сервера', () => {
    expect(sessionActionErrorKey(new ApiError(409, 'x', { code: 'insufficient_balance' }))).toBe('playerShell.chooseTime.error.insufficient');
    expect(sessionActionErrorKey(new ApiError(409, 'x', { code: 'locked_by_staff' }))).toBe('common.player.lockedByStaff');
    expect(sessionActionErrorKey(new ApiError(404, 'x'))).toBe('playerShell.session.error.gone');
    expect(sessionActionErrorKey(new TypeError('Failed to fetch'))).toBe('playerShell.chooseTime.error.offline');
  });
});

describe('отказ продления', () => {
  it('закрытая касса и тариф вне часов названы, а не «попробуйте ещё раз»', () => {
    expect(sessionActionErrorKey(new ApiError(400, 'x', { code: 'open_shift_required' }))).toBe('common.player.noShift');
    expect(sessionActionErrorKey(new ApiError(400, 'x', { code: 'tariff_outside_its_hours' }))).toBe('playerShell.chooseTime.error.tariffClosed');
  });
});
