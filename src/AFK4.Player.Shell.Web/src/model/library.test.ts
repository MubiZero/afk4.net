import { describe, expect, it } from 'bun:test';
import type { LauncherAppDto } from '@afk4/contracts';
import { genresOf, inGameAccessHintKey, matchesSearch, shelf } from './library';

const app = (appId: string, displayName: string, category = '', gameKey: string | null = null): LauncherAppDto =>
  ({ appId, displayName, category, iconUri: null, isAvailable: true, gameKey });

describe('библиотека', () => {
  it('поиск без регистра, по кириллице и с «ё» как «е»', () => {
    expect(matchesSearch(app('a', 'Ёлки'), 'елки')).toBe(true);
    expect(matchesSearch(app('a', 'Танки Онлайн'), 'тАНк')).toBe(true);
    expect(matchesSearch(app('a', 'Dota 2'), 'DOTA')).toBe(true);
    expect(matchesSearch(app('a', 'Dota 2'), 'cs')).toBe(false);
    expect(matchesSearch(app('a', 'Dota 2'), '   ')).toBe(true);
  });

  it('жанры клуба в его порядке, без пустых и повторов', () => {
    expect(genresOf([app('a', 'A', 'Шутеры'), app('b', 'B', ''), app('c', 'C', 'MOBA'), app('d', 'D', 'шутеры ')])).toEqual(['Шутеры', 'MOBA']);
  });

  it('полка — в порядке игрока и только то, что есть в клубе', () => {
    const apps = [app('cs2', 'CS2', '', 'k1'), app('cs16', 'CS 1.6')];
    expect(shelf(apps, ['cs16', 'gone', 'k1']).map((item) => item.appId)).toEqual(['cs16', 'cs2']);
  });

  it('подсказка есть у каждого режима, у неизвестного — нет', () => {
    expect(inGameAccessHintKey('steam_overlay')).toBe('playerShell.library.access.steamOverlay');
    expect(inGameAccessHintKey('club_overlay')).toBe('playerShell.library.access.clubOverlay');
    expect(inGameAccessHintKey('switch_screen')).toBe('playerShell.library.access.switchScreen');
    expect(inGameAccessHintKey('auto')).toBeNull();
    expect(inGameAccessHintKey(null)).toBeNull();
  });
});
