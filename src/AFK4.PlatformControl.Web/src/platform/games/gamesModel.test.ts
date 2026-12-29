import { GameLibraryLimits } from '@afk4/contracts';
import { describe, expect, it } from 'bun:test';
import { PlatformApiError } from '@/api/platformTransport';
import type { CatalogGameDto } from '@/api/types';
import {
  ageOptions,
  describeGameError,
  emptyGameForm,
  formFromGame,
  formatAgeMark,
  inGameAccessOptions,
  inGameAccessWarningKey,
  requestFromForm,
  validateGameForm,
  type GameForm
} from './gamesModel';

const t = (key: string) => key;

function form(overrides: Partial<GameForm> = {}): GameForm {
  return { ...emptyGameForm(), name: 'Counter-Strike 2', launchTarget: '730', ...overrides };
}

function game(overrides: Partial<CatalogGameDto> = {}): CatalogGameDto {
  return {
    catalogGameId: '22222222-2222-2222-2222-222222222222',
    name: 'Fortnite',
    description: null,
    genre: 'Королевская битва',
    minAge: 12,
    launchKind: 'epic',
    launchTarget: 'Fortnite',
    coverUrl: null,
    isPublished: true,
    updatedAtUtc: '2026-09-25T10:00:00Z',
    hasAntiCheat: true,
    inGameAccess: 'switch_screen',
    ...overrides
  };
}

describe('проверка формы игры', () => {
  it('пропускает правильную игру Steam', () => {
    expect(validateGameForm(form())).toEqual({});
  });

  it('требует название', () => {
    expect(validateGameForm(form({ name: '   ' })).name?.key).toBe('platform.games.error.nameRequired');
  });

  it('у Steam — только цифры AppID, и пустым он быть не может', () => {
    expect(validateGameForm(form({ launchTarget: 'cs2' })).launchTarget?.key).toBe('platform.games.error.steamTarget');
    expect(validateGameForm(form({ launchTarget: '' })).launchTarget?.key).toBe('platform.games.error.steamTarget');
    expect(validateGameForm(form({ launchTarget: '12345678901' })).launchTarget?.key).toBe('platform.games.error.steamTarget');
  });

  it('у лаунчеров — имя без пробелов и лишних знаков', () => {
    expect(validateGameForm(form({ launchKind: 'epic', launchTarget: 'Fortnite' }))).toEqual({});
    expect(validateGameForm(form({ launchKind: 'riot', launchTarget: 'league_of_legends' }))).toEqual({});
    expect(validateGameForm(form({ launchKind: 'battlenet', launchTarget: 'Pro' }))).toEqual({});
    // Цель подставляется в командную строку лаунчера: пробел или кавычка сломали бы запуск на всём зале.
    expect(validateGameForm(form({ launchKind: 'epic', launchTarget: 'Fort nite' })).launchTarget?.key)
      .toBe('platform.games.error.launcherTarget');
    expect(validateGameForm(form({ launchKind: 'riot', launchTarget: '' })).launchTarget?.key)
      .toBe('platform.games.error.launcherTarget');
  });

  it('у своего exe путь необязателен, но если есть — полный путь Windows к .exe', () => {
    expect(validateGameForm(form({ launchKind: 'exe', launchTarget: '' }))).toEqual({});
    expect(validateGameForm(form({ launchKind: 'exe', launchTarget: 'C:\\Games\\Dota\\dota2.exe' }))).toEqual({});
    expect(validateGameForm(form({ launchKind: 'exe', launchTarget: 'dota2.exe' })).launchTarget?.key)
      .toBe('platform.games.error.exePath');
  });

  it('обложка — только https', () => {
    expect(validateGameForm(form({ coverUrl: 'https://cdn.example.com/cs2.jpg' }))).toEqual({});
    expect(validateGameForm(form({ coverUrl: 'http://cdn.example.com/cs2.jpg' })).coverUrl?.key).toBe('platform.games.error.coverUrl');
    expect(validateGameForm(form({ coverUrl: 'cs2.jpg' })).coverUrl?.key).toBe('platform.games.error.coverUrl');
  });

  it('называет предел длины в тексте ошибки', () => {
    const errors = validateGameForm(form({ name: 'x'.repeat(GameLibraryLimits.MaxNameLength + 1), genre: 'x'.repeat(GameLibraryLimits.MaxGenreLength + 1) }));
    expect(errors.name).toEqual({ key: 'platform.games.error.nameTooLong', values: { max: GameLibraryLimits.MaxNameLength } });
    expect(errors.genre).toEqual({ key: 'platform.games.error.genreTooLong', values: { max: GameLibraryLimits.MaxGenreLength } });
  });
});

describe('запрос из формы', () => {
  it('обрезает пробелы, пустое шлёт как null, возраст — числом', () => {
    expect(requestFromForm(form({
      name: '  Counter-Strike 2 ',
      description: '  ',
      genre: ' Шутер ',
      minAge: '16',
      launchTarget: ' 730 ',
      coverUrl: '',
      isPublished: true
    }))).toEqual({
      name: 'Counter-Strike 2',
      description: null,
      genre: 'Шутер',
      minAge: 16,
      launchKind: 'steam',
      launchTarget: '730',
      coverUrl: null,
      isPublished: true,
      hasAntiCheat: false,
      inGameAccess: 'auto'
    });
  });

  it('без отметки возраста шлёт null, а не ноль: «0+» — это тоже отметка', () => {
    expect(requestFromForm(form({ minAge: '' })).minAge).toBeNull();
    expect(requestFromForm(form({ minAge: '0' })).minAge).toBe(0);
  });

  it('форма правки повторяет игру из каталога', () => {
    const source = game();
    const { catalogGameId: _id, updatedAtUtc: _at, ...expected } = source;
    expect(requestFromForm(formFromGame(source))).toEqual(expected);
  });
});

describe('вход в клуб из игры', () => {
  it('игра, сохранённая до этих полей, читается как без античита и auto', () => {
    const { hasAntiCheat: _a, inGameAccess: _m, ...old } = game();
    const form = formFromGame(old);
    expect(form.hasAntiCheat).toBe(false);
    expect(form.inGameAccess).toBe('auto');
  });

  // Режим новее экрана остаётся как есть: подмена на auto молча переписала бы его при сохранении.
  it('незнакомый режим не теряется', () => {
    const form = formFromGame(game({ inGameAccess: 'future_mode' as never }));
    expect(requestFromForm(form).inGameAccess).toBe('future_mode');
    expect(inGameAccessOptions('future_mode')).toEqual(['auto', 'steam_overlay', 'club_overlay', 'switch_screen', 'future_mode']);
  });

  it('предупреждает там, где правило решит иначе, чем выбрано', () => {
    expect(inGameAccessWarningKey({ launchKind: 'exe', hasAntiCheat: true, inGameAccess: 'club_overlay' })).toBe('platform.games.inGameAccess.antiCheatHint');
    expect(inGameAccessWarningKey({ launchKind: 'exe', hasAntiCheat: false, inGameAccess: 'club_overlay' })).toBeNull();
    expect(inGameAccessWarningKey({ launchKind: 'epic', hasAntiCheat: false, inGameAccess: 'steam_overlay' })).toBe('platform.games.inGameAccess.steamOnly');
    expect(inGameAccessWarningKey({ launchKind: 'steam', hasAntiCheat: true, inGameAccess: 'steam_overlay' })).toBeNull();
  });

  it('invalid_in_game_access называет своей фразой', () => {
    const cause = new PlatformApiError(400, 'Unknown in-game access mode.', { code: 'invalid_in_game_access' });
    expect(describeGameError(cause, t)).toBe('platform.games.error.inGameAccess');
  });
});

describe('возраст', () => {
  it('пишется отметкой «N+», без отметки — пусто', () => {
    expect(formatAgeMark(16)).toBe('16+');
    expect(formatAgeMark(0)).toBe('0+');
    expect(formatAgeMark(null)).toBeNull();
  });

  it('нестандартную отметку, заведённую раньше, список не теряет', () => {
    expect(ageOptions('')).toEqual([0, 6, 12, 16, 18]);
    expect(ageOptions('21')).toEqual([0, 6, 12, 16, 18, 21]);
    expect(ageOptions('16')).toEqual([0, 6, 12, 16, 18]);
  });
});

describe('отказ сервера', () => {
  it('invalid_game называет своей фразой, а не английским текстом сервера', () => {
    const cause = new PlatformApiError(400, 'A Steam game needs its AppID (digits).', { code: 'invalid_game' });
    expect(describeGameError(cause, t)).toBe('platform.games.error.invalid');
  });

  it('нехватку прав отдаёт общему разбору', () => {
    expect(describeGameError(new PlatformApiError(403, 'Forbidden'), t)).toBe('error.status.forbidden');
  });
});
