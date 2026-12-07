import { GameLaunchKindNames, GameLibraryLimits, GameLibraryPatterns } from '@afk4/contracts';
import type { MessageKey } from '@afk4/i18n';
import type { BranchGameDto, CatalogGameDto, UpsertBranchGameRequest } from '../../../api/clients/games';

export const launchKinds = [
  GameLaunchKindNames.Steam,
  GameLaunchKindNames.Epic,
  GameLaunchKindNames.Riot,
  GameLaunchKindNames.BattleNet,
  GameLaunchKindNames.Executable
] as const;

export type LaunchKind = (typeof launchKinds)[number];

export const launchKindLabel: Record<LaunchKind, MessageKey> = {
  steam: 'op.games.kind.steam',
  epic: 'op.games.kind.epic',
  riot: 'op.games.kind.riot',
  battlenet: 'op.games.kind.battlenet',
  exe: 'op.games.kind.exe'
};

/** Что спросить в поле цели запуска — у каждого лаунчера своё имя игры. */
export const launchTargetLabel: Record<LaunchKind, MessageKey> = {
  steam: 'op.games.target.steam',
  epic: 'op.games.target.epic',
  riot: 'op.games.target.riot',
  battlenet: 'op.games.target.battlenet',
  exe: 'op.games.target.exe'
};

export interface GameForm {
  id: string | null;
  catalogGameId: string | null;
  name: string;
  genre: string;
  minAge: string;
  launchKind: LaunchKind;
  launchTarget: string;
  executablePath: string;
  arguments: string;
  availableWithoutSession: boolean;
  isEnabled: boolean;
  launchOnSessionStart: boolean;
  /** Обложка и возраст из каталога — только показываются: их обновляет платформа. */
  catalogCoverUrl: string | null;
}

export const emptyGameForm: GameForm = {
  id: null,
  catalogGameId: null,
  name: '',
  genre: '',
  minAge: '',
  launchKind: GameLaunchKindNames.Steam,
  launchTarget: '',
  executablePath: '',
  arguments: '',
  availableWithoutSession: false,
  isEnabled: true,
  launchOnSessionStart: false,
  catalogCoverUrl: null
};

export function formFromCatalog(game: CatalogGameDto): GameForm {
  return {
    ...emptyGameForm,
    catalogGameId: game.catalogGameId,
    name: game.name,
    genre: game.genre ?? '',
    minAge: game.minAge === null ? '' : String(game.minAge),
    launchKind: asKind(game.launchKind),
    launchTarget: game.launchKind === GameLaunchKindNames.Executable ? '' : (game.launchTarget ?? ''),
    executablePath: game.launchKind === GameLaunchKindNames.Executable ? (game.launchTarget ?? '') : '',
    catalogCoverUrl: game.coverUrl
  };
}

export function formFromGame(game: BranchGameDto): GameForm {
  return {
    id: game.branchGameId,
    catalogGameId: game.catalogGameId,
    name: game.name,
    genre: game.genre ?? '',
    minAge: game.minAge === null ? '' : String(game.minAge),
    launchKind: asKind(game.launchKind),
    launchTarget: game.launchTarget ?? '',
    executablePath: game.executablePath ?? '',
    arguments: game.arguments ?? '',
    availableWithoutSession: game.availableWithoutSession,
    isEnabled: game.isEnabled,
    launchOnSessionStart: game.launchOnSessionStart ?? false,
    catalogCoverUrl: game.catalogGameId ? game.coverUrl : null
  };
}

function asKind(kind: string): LaunchKind {
  return (launchKinds as readonly string[]).includes(kind) ? (kind as LaunchKind) : GameLaunchKindNames.Executable;
}

export interface GameProblem {
  key: MessageKey;
  values?: Record<string, number>;
}

function isAgeMark(value: string): boolean {
  if (!/^\d+$/.test(value)) return false;
  const age = Number(value);
  return age >= 0 && age <= GameLibraryLimits.MaxAge;
}

/** Та же проверка, что на сервере, — чтобы человек узнал об ошибке у поля, а не отказом после. */
export function validateGame(form: GameForm): GameProblem | null {
  if (!form.name.trim()) return { key: 'op.games.error.name' };
  if (form.minAge !== '' && !isAgeMark(form.minAge)) return { key: 'op.games.error.age', values: { max: GameLibraryLimits.MaxAge } };
  const path = form.executablePath.trim();
  if (path && !GameLibraryPatterns.WindowsExe.test(path)) return { key: 'op.games.error.path' };
  if (form.launchKind === GameLaunchKindNames.Executable) {
    return path ? null : { key: 'op.games.error.pathRequired' };
  }

  if (path) return null;
  const target = form.launchTarget.trim();
  if (form.launchKind === GameLaunchKindNames.Steam) return GameLibraryPatterns.SteamAppId.test(target) ? null : { key: 'op.games.error.steam' };
  return GameLibraryPatterns.LauncherTarget.test(target) ? null : { key: 'op.games.error.target' };
}

export function buildGameRequest(organizationId: string, form: GameForm): UpsertBranchGameRequest {
  const blank = (value: string) => (value.trim() === '' ? null : value.trim());
  return {
    organizationId,
    catalogGameId: form.catalogGameId,
    name: form.name.trim(),
    genre: blank(form.genre),
    minAge: form.minAge === '' ? null : Number(form.minAge),
    launchKind: form.launchKind,
    launchTarget: form.launchKind === GameLaunchKindNames.Executable ? null : blank(form.launchTarget),
    executablePath: blank(form.executablePath),
    arguments: blank(form.arguments),
    availableWithoutSession: form.availableWithoutSession,
    isEnabled: form.isEnabled,
    launchOnSessionStart: form.launchOnSessionStart
  };
}

/**
 * «Steam», «Программа на ПК · C:\Games\…». Номер игры в лаунчере (AppID 730) человеку в списке
 * ничего не говорит — он в карточке игры; путь к программе говорит: по нему техник узнаёт, что
 * запустится на ПК.
 */
export function launchSummary(game: BranchGameDto, kindLabel: (kind: LaunchKind) => string): string {
  const kind = asKind(game.launchKind);
  const path = game.executablePath ?? (kind === GameLaunchKindNames.Executable ? game.launchTarget : null);
  return path ? `${kindLabel(kind)} · ${path}` : kindLabel(kind);
}

export function moved(ids: string[], id: string, delta: -1 | 1): string[] | null {
  const index = ids.indexOf(id);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= ids.length) return null;
  const result = [...ids];
  [result[index], result[next]] = [result[next], result[index]];
  return result;
}
