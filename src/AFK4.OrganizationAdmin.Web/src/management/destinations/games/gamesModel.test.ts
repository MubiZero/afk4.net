import { GameLibraryLimits } from '@afk4/contracts';
import { describe, expect, it } from 'bun:test';
import type { BranchGameDto, CatalogGameDto } from '../../../api/clients/games';
import {
  buildGameRequest,
  clubOverlayBlockedByAntiCheat,
  effectiveInGameAccess,
  emptyGameForm,
  formFromCatalog,
  formFromGame,
  moved,
  resolveInGameAccess,
  validateGame
} from './gamesModel';

const cs2: CatalogGameDto = {
  catalogGameId: 'c1',
  name: 'Counter-Strike 2',
  description: null,
  genre: 'Шутер',
  minAge: 16,
  launchKind: 'steam',
  launchTarget: '730',
  coverUrl: 'https://media.afk4.net/cs2.webp',
  isPublished: true,
  updatedAtUtc: '2026-09-25T10:00:00Z'
};

describe('gamesModel', () => {
  it('a catalog game arrives filled in, and goes out linked to the catalog', () => {
    const form = formFromCatalog(cs2);

    expect(validateGame(form)).toBeNull();
    expect(buildGameRequest('o1', form)).toEqual({
      organizationId: 'o1',
      catalogGameId: 'c1',
      name: 'Counter-Strike 2',
      genre: 'Шутер',
      minAge: 16,
      launchKind: 'steam',
      launchTarget: '730',
      executablePath: null,
      arguments: null,
      availableWithoutSession: false,
      isEnabled: true,
      launchOnSessionStart: false,
      hasAntiCheat: false,
      inGameAccess: 'auto'
    });
  });

  // Та же проверка, что на сервере: человек узнаёт об ошибке у поля.
  it('checks the launch the way the server does', () => {
    expect(validateGame({ ...emptyGameForm, name: 'Dota 2', launchTarget: 'dota' })?.key).toBe('op.games.error.steam');
    expect(validateGame({ ...emptyGameForm, name: 'Dota 2', launchTarget: '570' })).toBeNull();
    expect(validateGame({ ...emptyGameForm, name: 'LoL', launchKind: 'riot', launchTarget: 'league of legends' })?.key).toBe('op.games.error.target');
    expect(validateGame({ ...emptyGameForm, name: 'Своя', launchKind: 'exe' })?.key).toBe('op.games.error.pathRequired');
    expect(validateGame({ ...emptyGameForm, name: 'Своя', launchKind: 'exe', executablePath: 'D:\\Games\\own.bat' })?.key).toBe('op.games.error.path');
    expect(validateGame({ ...emptyGameForm, name: 'Своя', launchKind: 'exe', executablePath: 'D:\\Games\\own.exe' })).toBeNull();
    expect(validateGame({ ...emptyGameForm, name: ' ' })?.key).toBe('op.games.error.name');
  });

  // Сервер принимает возраст до GameLibraryLimits.MaxAge, и форма не пропускает больше.
  it('checks the age against the server bound', () => {
    expect(validateGame({ ...emptyGameForm, name: 'Dota 2', launchTarget: '570', minAge: String(GameLibraryLimits.MaxAge) })).toBeNull();
    expect(validateGame({ ...emptyGameForm, name: 'Dota 2', launchTarget: '570', minAge: String(GameLibraryLimits.MaxAge + 1) }))
      .toEqual({ key: 'op.games.error.age', values: { max: GameLibraryLimits.MaxAge } });
  });

  // Свой путь к exe заменяет лаунчер: цель лаунчера тогда не нужна.
  it('an own exe path overrides the launcher target', () => {
    expect(validateGame({ ...emptyGameForm, name: 'Dota 2', launchTarget: '', executablePath: 'E:\\Steam\\dota2.exe' })).toBeNull();
  });

  it('moves a game within the order and refuses to fall off the ends', () => {
    expect(moved(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 'c', 1)).toBeNull();
  });

  // Та же таблица, что у InGameAccess.Resolve в C# (GameLibraryContracts.cs) и её тестов на сервере.
  it.each([
    ['steam', false, 'auto', 'steam_overlay'],
    ['steam', true, 'auto', 'steam_overlay'],
    ['exe', false, 'auto', 'club_overlay'],
    ['riot', true, 'auto', 'switch_screen'],
    ['steam', false, 'steam_overlay', 'steam_overlay'],
    ['epic', false, 'steam_overlay', 'club_overlay'],
    ['epic', true, 'steam_overlay', 'switch_screen'],
    ['exe', false, 'club_overlay', 'club_overlay'],
    ['exe', true, 'club_overlay', 'switch_screen'],
    ['steam', true, 'club_overlay', 'switch_screen'],
    ['steam', false, 'switch_screen', 'switch_screen'],
    ['exe', false, 'nonsense', 'club_overlay'],
    ['steam', false, null, 'steam_overlay']
  ] as const)('resolves %s, anti-cheat %s, asked %s to %s', (kind, antiCheat, requested, expected) => {
    expect(resolveInGameAccess(kind, antiCheat, requested)).toBe(expected);
  });

  const saved: BranchGameDto = {
    branchGameId: 'g1', catalogGameId: null, name: 'Generals', genre: null, minAge: null, coverUrl: null,
    launchKind: 'exe', launchTarget: null, executablePath: 'C:\\Games\\generals.exe', arguments: null,
    availableWithoutSession: false, isEnabled: true, sortOrder: 0,
    hasAntiCheat: false, inGameAccess: 'auto', effectiveInGameAccess: 'club_overlay'
  };

  // Пока поля не тронуты, форма показывает ответ сервера; после правки считает сама.
  it('shows what the server decided until the club changes the game', () => {
    const form = formFromGame({ ...saved, effectiveInGameAccess: 'switch_screen' });
    expect(effectiveInGameAccess(form)).toBe('switch_screen');
    expect(effectiveInGameAccess({ ...form, hasAntiCheat: true })).toBe('switch_screen');
    expect(effectiveInGameAccess({ ...form, inGameAccess: 'club_overlay' })).toBe('club_overlay');
  });

  // У игры из каталога auto решает выбор каталога, античит тоже каталожный.
  it('a fresh catalog game resolves auto by the catalog choice', () => {
    const valorant = formFromCatalog({ ...cs2, catalogGameId: 'c2', name: 'Valorant', launchKind: 'riot', launchTarget: 'valorant', hasAntiCheat: true, inGameAccess: 'auto' });
    expect(valorant.hasAntiCheat).toBe(true);
    expect(effectiveInGameAccess(valorant)).toBe('switch_screen');

    const oldGame = formFromCatalog({ ...cs2, launchKind: 'exe', launchTarget: 'C:\\Games\\cs16.exe', inGameAccess: 'switch_screen' });
    expect(effectiveInGameAccess(oldGame)).toBe('switch_screen');
    expect(effectiveInGameAccess({ ...oldGame, inGameAccess: 'club_overlay' })).toBe('club_overlay');
  });

  it('says when the club window is refused for an anti-cheat game', () => {
    const form = { ...formFromGame(saved), hasAntiCheat: true, inGameAccess: 'club_overlay' as const };
    expect(clubOverlayBlockedByAntiCheat(form)).toBe(true);
    expect(effectiveInGameAccess(form)).toBe('switch_screen');
    expect(buildGameRequest('o1', form)).toMatchObject({ hasAntiCheat: true, inGameAccess: 'club_overlay' });
  });
});
