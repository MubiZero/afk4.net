import {
  LauncherSignInRoutes,
  PlayerSettingNames,
  PlayerShellPreferencesLimits,
  type LauncherAppDto,
  type PlayerSettingName,
  type PlayerShellPreferencesDto,
  type ShellApplyPreferencesDto,
  type UpdatePlayerShellPreferencesRequest
} from '@afk4/contracts';

/**
 * «Мои настройки» игрока (docs/design/2026-12-20-player-shell-journey.md, §2): живут у аккаунта
 * AFK4, а не у клуба. Пустое поле — «как у клуба»: страница его не применяет, хост не трогает.
 */
export const EMPTY_PREFERENCES: PlayerShellPreferencesDto = {
  mouseSpeed: null,
  mouseAcceleration: null,
  mouseSwapButtons: null,
  doubleClickMs: null,
  volume: null,
  micMuted: null,
  keyboardLayout: null,
  locale: null,
  favoriteGames: [],
  recentGames: [],
  rememberLauncherSignIns: false,
  updatedAtUtc: null
};

const ALL_GROUPS: readonly PlayerSettingName[] = Object.values(PlayerSettingNames);

/** Какие поля применяет хост и к какой группе разрешений клуба каждое относится. */
export const APPLY_FIELDS: Record<keyof ShellApplyPreferencesDto, PlayerSettingName> = {
  mouseSpeed: PlayerSettingNames.Mouse,
  mouseAcceleration: PlayerSettingNames.Mouse,
  mouseSwapButtons: PlayerSettingNames.Mouse,
  doubleClickMs: PlayerSettingNames.Mouse,
  volume: PlayerSettingNames.Sound,
  micMuted: PlayerSettingNames.Sound,
  keyboardLayout: PlayerSettingNames.Keyboard
};

/** Ответ сервера без какого-то поля (старый сервер, пустое тело) — то же, что «как у клуба». */
export function normalizePreferences(raw: Partial<PlayerShellPreferencesDto> | null | undefined): PlayerShellPreferencesDto {
  const value = raw ?? {};
  return {
    ...EMPTY_PREFERENCES,
    ...value,
    favoriteGames: Array.isArray(value.favoriteGames) ? value.favoriteGames : [],
    recentGames: Array.isArray(value.recentGames) ? value.recentGames : [],
    rememberLauncherSignIns: value.rememberLauncherSignIns === true
  };
}

export function toUpdateRequest(prefs: PlayerShellPreferencesDto): UpdatePlayerShellPreferencesRequest {
  return {
    mouseSpeed: prefs.mouseSpeed,
    mouseAcceleration: prefs.mouseAcceleration,
    mouseSwapButtons: prefs.mouseSwapButtons,
    doubleClickMs: prefs.doubleClickMs,
    volume: prefs.volume,
    micMuted: prefs.micMuted,
    keyboardLayout: prefs.keyboardLayout,
    locale: prefs.locale,
    favoriteGames: prefs.favoriteGames,
    recentGames: prefs.recentGames,
    rememberLauncherSignIns: prefs.rememberLauncherSignIns
  };
}

/** Группы, которые клуб разрешил применять на своих ПК. null — все. */
export function allowedGroups(playerSettings: readonly string[] | null | undefined): ReadonlySet<PlayerSettingName> {
  if (playerSettings == null) return new Set(ALL_GROUPS);
  return new Set(ALL_GROUPS.filter((group) => playerSettings.includes(group)));
}

/**
 * Что отдать хосту: только разрешённые клубом группы и только заданные поля (`only` — те, что
 * игрок сейчас поменял). null — применять нечего.
 */
export function applyPayload(
  prefs: Partial<PlayerShellPreferencesDto>,
  allowed: ReadonlySet<PlayerSettingName>,
  only?: readonly string[]
): ShellApplyPreferencesDto | null {
  const payload: ShellApplyPreferencesDto = {
    mouseSpeed: null,
    mouseAcceleration: null,
    mouseSwapButtons: null,
    doubleClickMs: null,
    volume: null,
    micMuted: null,
    keyboardLayout: null
  };
  let any = false;
  for (const field of Object.keys(APPLY_FIELDS) as (keyof ShellApplyPreferencesDto)[]) {
    if (!allowed.has(APPLY_FIELDS[field])) continue;
    if (only && !only.includes(field)) continue;
    const value = prefs[field];
    if (value == null) continue;
    (payload as unknown as Record<string, unknown>)[field] = value;
    any = true;
  }
  return any ? payload : null;
}

/** Ключ «Избранного» и «Недавних»: игра каталога одна в любом клубе, своя игра клуба — по AppId. */
export function gameKeyOf(app: Pick<LauncherAppDto, 'appId' | 'gameKey'>): string {
  return app.gameKey?.trim() || app.appId;
}

const keyFits = (key: string) => key.length > 0 && key.length <= PlayerShellPreferencesLimits.MaxGameKeyLength;

/** Запущенная игра — первой в «Недавних», без повторов и не длиннее предела сервера. */
export function withRecent(recent: readonly string[], key: string): string[] {
  if (!keyFits(key)) return [...recent];
  return [key, ...recent.filter((existing) => existing !== key)].slice(0, PlayerShellPreferencesLimits.MaxRecentGames);
}

/** Звезда: новая избранная — первой; сверх предела уходит самая давняя. */
export function withFavoriteToggled(favorites: readonly string[], key: string): string[] {
  if (favorites.includes(key)) return favorites.filter((existing) => existing !== key);
  if (!keyFits(key)) return [...favorites];
  return [key, ...favorites].slice(0, PlayerShellPreferencesLimits.MaxFavoriteGames);
}

/** Адрес «Забыть» у одного лаунчера: `LauncherSignInRoutes.MineOne` сервера. */
export function launcherSignInPath(launcher: string): string {
  return `${LauncherSignInRoutes.Mine}/${encodeURIComponent(launcher)}`;
}
