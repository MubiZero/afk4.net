import { describe, expect, it } from 'bun:test';
import { PlayerShellPreferencesLimits } from '@afk4/contracts';
import {
  EMPTY_PREFERENCES,
  allowedGroups,
  applyPayload,
  gameKeyOf,
  launcherSignInPath,
  normalizePreferences,
  withFavoriteToggled,
  withRecent
} from './preferences';

const prefs = {
  ...EMPTY_PREFERENCES,
  mouseSpeed: 14,
  mouseAcceleration: false,
  volume: 40,
  micMuted: true,
  keyboardLayout: 'EN' as const
};

describe('«Мои настройки»', () => {
  it('клуб не прислал список — разрешено всё; пустой список — ничего', () => {
    expect([...allowedGroups(null)].sort()).toEqual(['keyboard', 'mouse', 'sound']);
    expect(allowedGroups([]).size).toBe(0);
    expect([...allowedGroups(['mouse', 'unknown'])]).toEqual(['mouse']);
  });

  it('хосту уходят только разрешённые группы и только заданные поля', () => {
    expect(applyPayload(prefs, allowedGroups(['mouse']))).toEqual({
      mouseSpeed: 14, mouseAcceleration: false, mouseSwapButtons: null, doubleClickMs: null,
      volume: null, micMuted: null, keyboardLayout: null
    });
    expect(applyPayload(prefs, allowedGroups(null), ['volume'])).toMatchObject({ volume: 40, mouseSpeed: null, micMuted: null });
  });

  it('применять нечего — null, а не пустой запрос', () => {
    expect(applyPayload(EMPTY_PREFERENCES, allowedGroups(null))).toBeNull();
    expect(applyPayload(prefs, allowedGroups([]))).toBeNull();
  });

  it('пустой ответ сервера — всё «как у клуба»', () => {
    expect(normalizePreferences({} as never)).toEqual(EMPTY_PREFERENCES);
  });

  it('«Недавние»: последняя запущенная первой, без повторов, не длиннее предела', () => {
    const many = Array.from({ length: PlayerShellPreferencesLimits.MaxRecentGames }, (_, index) => `g${index}`);
    const next = withRecent(many, 'g5');
    expect(next[0]).toBe('g5');
    expect(next.filter((key) => key === 'g5')).toHaveLength(1);
    expect(withRecent(many, 'new')).toHaveLength(PlayerShellPreferencesLimits.MaxRecentGames);
    expect(withRecent(many, 'new').at(-1)).toBe(`g${PlayerShellPreferencesLimits.MaxRecentGames - 2}`);
  });

  it('звезда ставится и снимается; слишком длинный ключ сервер не примет', () => {
    expect(withFavoriteToggled(['a'], 'b')).toEqual(['b', 'a']);
    expect(withFavoriteToggled(['a', 'b'], 'a')).toEqual(['b']);
    expect(withFavoriteToggled([], 'x'.repeat(PlayerShellPreferencesLimits.MaxGameKeyLength + 1))).toEqual([]);
  });

  it('ключ игры: каталог, а без него своя игра клуба', () => {
    expect(gameKeyOf({ appId: 'cs16', gameKey: null })).toBe('cs16');
    expect(gameKeyOf({ appId: 'cs2', gameKey: 'catalog-1' })).toBe('catalog-1');
    expect(launcherSignInPath('steam')).toBe('/api/me/launcher-sign-ins/steam');
  });
});
