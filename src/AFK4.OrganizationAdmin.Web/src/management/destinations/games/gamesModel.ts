import { GameLaunchKindNames, GameLibraryLimits, GameLibraryPatterns, InGameAccessNames, type InGameAccessName } from '@afk4/contracts';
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

/** Порядок выбора «Как игрок попадает в клуб из игры» — порядок контракта. */
export const inGameAccessModes = [
  InGameAccessNames.Auto,
  InGameAccessNames.SteamOverlay,
  InGameAccessNames.ClubOverlay,
  InGameAccessNames.SwitchScreen
] as const;

/** Действующий режим: всё, кроме auto. */
export type EffectiveInGameAccess = Exclude<InGameAccessName, typeof InGameAccessNames.Auto>;

export const inGameAccessLabel: Record<InGameAccessName, MessageKey> = {
  auto: 'op.games.inGameAccess.auto',
  steam_overlay: 'op.games.inGameAccess.steam_overlay',
  club_overlay: 'op.games.inGameAccess.club_overlay',
  switch_screen: 'op.games.inGameAccess.switch_screen'
};

/** Что игрок делает в этом режиме: строка под выбором. */
export const inGameAccessHint: Record<EffectiveInGameAccess, MessageKey> = {
  steam_overlay: 'op.games.inGameAccess.hint.steam_overlay',
  club_overlay: 'op.games.inGameAccess.hint.club_overlay',
  switch_screen: 'op.games.inGameAccess.hint.switch_screen'
};

/** Короткая отметка режима в строке списка игр. */
export const inGameAccessBadge: Record<EffectiveInGameAccess, MessageKey> = {
  steam_overlay: 'op.games.inGameAccess.badge.steam_overlay',
  club_overlay: 'op.games.inGameAccess.badge.club_overlay',
  switch_screen: 'op.games.inGameAccess.badge.switch_screen'
};

function isInGameAccess(value: string | null | undefined): value is InGameAccessName {
  return (inGameAccessModes as readonly string[]).includes(value ?? '');
}

export function isEffectiveInGameAccess(value: string | null | undefined): value is EffectiveInGameAccess {
  return isInGameAccess(value) && value !== InGameAccessNames.Auto;
}

/**
 * Копия InGameAccess.Resolve (Games/GameLibraryContracts.cs) для несохранённой формы: сервер и
 * агент решают тем же правилом, тесты держат копии вместе. Окно клуба поверх игры с античитом не
 * рисуется никогда; оверлей Steam только у игр, которые запускает Steam.
 */
export function resolveInGameAccess(launchKind: string, hasAntiCheat: boolean, requested: string | null | undefined): EffectiveInGameAccess {
  let mode: InGameAccessName = isInGameAccess(requested) ? requested : InGameAccessNames.Auto;
  if (mode === InGameAccessNames.SteamOverlay && launchKind !== GameLaunchKindNames.Steam) mode = InGameAccessNames.Auto;
  if (mode === InGameAccessNames.ClubOverlay && hasAntiCheat) return InGameAccessNames.SwitchScreen;
  if (mode !== InGameAccessNames.Auto) return mode;
  if (launchKind === GameLaunchKindNames.Steam) return InGameAccessNames.SteamOverlay;
  return hasAntiCheat ? InGameAccessNames.SwitchScreen : InGameAccessNames.ClubOverlay;
}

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
  /** У игры из каталога признак каталожный и только показывается; у своей игры клуб ставит его сам. */
  hasAntiCheat: boolean;
  /** Выбор клуба; auto у игры из каталога берёт выбор каталога. */
  inGameAccess: InGameAccessName;
  /** Выбор каталога, когда он известен (игру только что взяли из каталога): по нему решается auto. */
  catalogInGameAccess: InGameAccessName | null;
  /** Что сервер решил для сохранённой игры и при каких полях: пока они те же, показываем его ответ. */
  saved: { launchKind: string; hasAntiCheat: boolean; inGameAccess: InGameAccessName; effective: EffectiveInGameAccess } | null;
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
  catalogCoverUrl: null,
  hasAntiCheat: false,
  inGameAccess: InGameAccessNames.Auto,
  catalogInGameAccess: null,
  saved: null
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
    catalogCoverUrl: game.coverUrl,
    hasAntiCheat: game.hasAntiCheat ?? false,
    catalogInGameAccess: isInGameAccess(game.inGameAccess) ? game.inGameAccess : InGameAccessNames.Auto
  };
}

export function formFromGame(game: BranchGameDto): GameForm {
  const inGameAccess = isInGameAccess(game.inGameAccess) ? game.inGameAccess : InGameAccessNames.Auto;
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
    catalogCoverUrl: game.catalogGameId ? game.coverUrl : null,
    hasAntiCheat: game.hasAntiCheat ?? false,
    inGameAccess,
    catalogInGameAccess: null,
    saved: isEffectiveInGameAccess(game.effectiveInGameAccess)
      ? { launchKind: game.launchKind, hasAntiCheat: game.hasAntiCheat ?? false, inGameAccess, effective: game.effectiveInGameAccess }
      : null
  };
}

/**
 * Режим, который будет на ПК. Пока поля, от которых он зависит, не тронуты, это ответ сервера
 * (у игры из каталога auto решает выбор каталога, которого в библиотеке нет); после правки форма
 * считает сама тем же правилом.
 */
export function effectiveInGameAccess(form: GameForm): EffectiveInGameAccess {
  const saved = form.saved;
  if (saved !== null && saved.launchKind === form.launchKind && saved.hasAntiCheat === form.hasAntiCheat && saved.inGameAccess === form.inGameAccess) {
    return saved.effective;
  }
  const requested = form.inGameAccess === InGameAccessNames.Auto && form.catalogGameId !== null
    ? (form.catalogInGameAccess ?? InGameAccessNames.Auto)
    : form.inGameAccess;
  return resolveInGameAccess(form.launchKind, form.hasAntiCheat, requested);
}

/** Клуб выбрал окно поверх игры, а в игре античит: окна не будет, об этом строка под выбором. */
export function clubOverlayBlockedByAntiCheat(form: GameForm): boolean {
  return form.inGameAccess === InGameAccessNames.ClubOverlay && form.hasAntiCheat;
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
    launchOnSessionStart: form.launchOnSessionStart,
    // У игры из каталога сервер берёт каталожный признак; форма шлёт его же, чтобы не спорить.
    hasAntiCheat: form.hasAntiCheat,
    inGameAccess: form.inGameAccess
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
