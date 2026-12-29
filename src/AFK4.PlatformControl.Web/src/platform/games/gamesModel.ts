import type { MessageKey } from '@afk4/i18n';
import {
  GameLaunchKindNames,
  GameLibraryErrorCodeNames,
  type GameLaunchKindName,
  GameLibraryLimits,
  GameLibraryPatterns,
  InGameAccessNames,
  type InGameAccessName
} from '@afk4/contracts';
import { PlatformApiError } from '@/api/platformTransport';
import { describeApiError } from '@/api/describeApiError';
import type { CatalogGameDto, UpsertCatalogGameRequest } from '@/api/types';
import type { FieldError } from '../useFieldErrors';

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** Порядок способов запуска в форме — тот, в котором их перечисляет контракт. */
export const LAUNCH_KINDS: readonly GameLaunchKindName[] = Object.values(GameLaunchKindNames);

/** Как игрок попадает в клуб из игры (docs/design/2026-12-20-player-shell-journey.md, §5), порядок контракта. */
export const IN_GAME_ACCESS_MODES: readonly InGameAccessName[] = Object.values(InGameAccessNames);

export interface GameForm {
  name: string;
  description: string;
  genre: string;
  /** '' — без отметки. */
  minAge: string;
  launchKind: GameLaunchKindName;
  launchTarget: string;
  coverUrl: string;
  isPublished: boolean;
  hasAntiCheat: boolean;
  /** Как есть с сервера: режим новее экрана не подменяется на auto при сохранении. */
  inGameAccess: string;
}

export type GameFormField = 'name' | 'description' | 'genre' | 'launchTarget' | 'coverUrl';
export type GameFormErrors = Partial<Record<GameFormField, FieldError>>;

export function emptyGameForm(): GameForm {
  return {
    name: '',
    description: '',
    genre: '',
    minAge: '',
    launchKind: GameLaunchKindNames.Steam,
    launchTarget: '',
    coverUrl: '',
    isPublished: false,
    hasAntiCheat: false,
    inGameAccess: InGameAccessNames.Auto
  };
}

export function formFromGame(game: CatalogGameDto): GameForm {
  return {
    name: game.name,
    description: game.description ?? '',
    genre: game.genre ?? '',
    minAge: game.minAge === null ? '' : String(game.minAge),
    // Как есть, без подмены: неизвестный способ, подменённый на exe, молча переписался бы при сохранении.
    launchKind: game.launchKind,
    launchTarget: game.launchTarget ?? '',
    coverUrl: game.coverUrl ?? '',
    isPublished: game.isPublished,
    hasAntiCheat: game.hasAntiCheat ?? false,
    inGameAccess: game.inGameAccess ?? InGameAccessNames.Auto
  };
}

function isLaunchKind(value: string): value is GameLaunchKindName {
  return (LAUNCH_KINDS as readonly string[]).includes(value);
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function requestFromForm(form: GameForm): UpsertCatalogGameRequest {
  return {
    name: form.name.trim(),
    description: blankToNull(form.description),
    genre: blankToNull(form.genre),
    minAge: form.minAge === '' ? null : Number(form.minAge),
    launchKind: form.launchKind,
    launchTarget: blankToNull(form.launchTarget),
    coverUrl: blankToNull(form.coverUrl),
    isPublished: form.isPublished,
    hasAntiCheat: form.hasAntiCheat,
    inGameAccess: form.inGameAccess
  };
}

/** Обложка годится для показа: https-адрес, как требует сервер. */
export function isHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > GameLibraryLimits.MaxCoverUrlLength) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

function targetError(kind: GameLaunchKindName, target: string): GameFormErrors['launchTarget'] {
  switch (kind) {
    case GameLaunchKindNames.Steam:
      return GameLibraryPatterns.SteamAppId.test(target) ? undefined : { key: 'platform.games.error.steamTarget' };
    case GameLaunchKindNames.Executable:
      // Путь в каталоге необязателен: клуб укажет свой, когда добавит игру.
      if (target === '') return undefined;
      return target.length <= GameLibraryLimits.MaxPathLength && GameLibraryPatterns.WindowsExe.test(target)
        ? undefined
        : { key: 'platform.games.error.exePath', values: { max: GameLibraryLimits.MaxPathLength } };
    default:
      return GameLibraryPatterns.LauncherTarget.test(target)
        ? undefined
        : { key: 'platform.games.error.launcherTarget', values: { max: GameLibraryLimits.MaxLaunchTargetLength } };
  }
}

export function validateGameForm(form: GameForm): GameFormErrors {
  const errors: GameFormErrors = {};
  const name = form.name.trim();
  if (name === '') errors.name = { key: 'platform.games.error.nameRequired' };
  else if (name.length > GameLibraryLimits.MaxNameLength) {
    errors.name = { key: 'platform.games.error.nameTooLong', values: { max: GameLibraryLimits.MaxNameLength } };
  }
  if (form.description.trim().length > GameLibraryLimits.MaxDescriptionLength) {
    errors.description = { key: 'platform.games.error.descriptionTooLong', values: { max: GameLibraryLimits.MaxDescriptionLength } };
  }
  if (form.genre.trim().length > GameLibraryLimits.MaxGenreLength) {
    errors.genre = { key: 'platform.games.error.genreTooLong', values: { max: GameLibraryLimits.MaxGenreLength } };
  }
  const launchTarget = targetError(form.launchKind, form.launchTarget.trim());
  if (launchTarget !== undefined) errors.launchTarget = launchTarget;
  if (form.coverUrl.trim() !== '' && !isHttpsUrl(form.coverUrl)) {
    errors.coverUrl = { key: 'platform.games.error.coverUrl' };
  }
  return errors;
}

const LAUNCH_KIND_LABEL_KEY: Record<GameLaunchKindName, MessageKey> = {
  steam: 'platform.games.kind.steam',
  epic: 'platform.games.kind.epic',
  riot: 'platform.games.kind.riot',
  battlenet: 'platform.games.kind.battlenet',
  exe: 'platform.games.kind.exe'
};

const LAUNCH_TARGET_LABEL_KEY: Record<GameLaunchKindName, MessageKey> = {
  steam: 'platform.games.target.steam',
  epic: 'platform.games.target.epic',
  riot: 'platform.games.target.riot',
  battlenet: 'platform.games.target.battlenet',
  exe: 'platform.games.target.exe'
};

const LAUNCH_TARGET_HINT_KEY: Record<GameLaunchKindName, MessageKey> = {
  steam: 'platform.games.target.steamHint',
  epic: 'platform.games.target.epicHint',
  riot: 'platform.games.target.riotHint',
  battlenet: 'platform.games.target.battlenetHint',
  exe: 'platform.games.target.exeHint'
};

const IN_GAME_ACCESS_LABEL_KEY: Record<InGameAccessName, MessageKey> = {
  auto: 'platform.games.inGameAccess.auto',
  steam_overlay: 'platform.games.inGameAccess.steam_overlay',
  club_overlay: 'platform.games.inGameAccess.club_overlay',
  switch_screen: 'platform.games.inGameAccess.switch_screen'
};

function isInGameAccess(value: string): value is InGameAccessName {
  return (IN_GAME_ACCESS_MODES as readonly string[]).includes(value);
}

/** Режим, пришедший с сервера новее этого экрана, показывается своим машинным именем. */
export function describeInGameAccess(mode: string, t: Translate): string {
  return isInGameAccess(mode) ? t(IN_GAME_ACCESS_LABEL_KEY[mode]) : mode;
}

/** Режимы для выбора: из контракта и тот, что уже стоит у игры, если экран его не знает. */
export function inGameAccessOptions(current: string): string[] {
  return isInGameAccess(current) ? [...IN_GAME_ACCESS_MODES] : [...IN_GAME_ACCESS_MODES, current];
}

/**
 * Предупреждение под выбором режима. Правило решения одно (InGameAccess.Resolve на сервере):
 * окна клуба поверх игры с античитом не бывает, оверлей Steam есть только у игр Steam.
 */
export function inGameAccessWarningKey(form: Pick<GameForm, 'launchKind' | 'hasAntiCheat' | 'inGameAccess'>): MessageKey | null {
  if (form.inGameAccess === InGameAccessNames.ClubOverlay && form.hasAntiCheat) return 'platform.games.inGameAccess.antiCheatHint';
  if (form.inGameAccess === InGameAccessNames.SteamOverlay && form.launchKind !== GameLaunchKindNames.Steam) return 'platform.games.inGameAccess.steamOnly';
  return null;
}

/** Способ запуска, пришедший с сервера новее этого экрана, показывается своим машинным именем. */
export function describeLaunchKind(kind: string, t: Translate): string {
  return isLaunchKind(kind) ? t(LAUNCH_KIND_LABEL_KEY[kind]) : kind;
}

export function launchTargetLabelKey(kind: GameLaunchKindName): MessageKey {
  return LAUNCH_TARGET_LABEL_KEY[kind];
}

export function launchTargetHintKey(kind: GameLaunchKindName): MessageKey {
  return LAUNCH_TARGET_HINT_KEY[kind];
}

/** «16+»; без отметки — null. */
export function formatAgeMark(minAge: number | null): string | null {
  return minAge === null ? null : `${minAge}+`;
}

/** Отметки для выпадающего списка: стандартные и та, что уже стоит у игры, если она нестандартная. */
export function ageOptions(current: string): number[] {
  const marks: readonly number[] = GameLibraryLimits.AgeMarks;
  const value = current === '' ? null : Number(current);
  return value === null || marks.includes(value) ? [...marks] : [...marks, value].sort((a, b) => a - b);
}

// Отказ `invalid_game` приходит с английской фразой про поле. Форма проверяет те же правила до
// отправки, поэтому сюда доходит только расхождение с сервером — его и называем, а не «сбой».
const ERROR_CODE_KEY: Record<string, MessageKey> = {
  [GameLibraryErrorCodeNames.InvalidGame]: 'platform.games.error.invalid',
  [GameLibraryErrorCodeNames.InvalidInGameAccess]: 'platform.games.error.inGameAccess'
};

export function describeGameError(cause: unknown, t: Translate): string {
  if (cause instanceof PlatformApiError && cause.code !== null) {
    const key = ERROR_CODE_KEY[cause.code];
    if (key !== undefined) return t(key);
  }
  return describeApiError(cause, t);
}
