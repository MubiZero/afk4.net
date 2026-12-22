import { InGameAccessNames, type LauncherAppDto } from '@afk4/contracts';
import type { MessageKey } from '@afk4/i18n';
import { gameKeyOf } from './preferences';

/**
 * Поиск по названию без регистра и надстрочных знаков: «ё» находится по «е», «Ӣ» по «и».
 * `toLocaleLowerCase` не нужен: Intl в Miniblink знает только en, а `toLowerCase` и так понимает
 * кириллицу.
 */
export function searchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function matchesSearch(app: Pick<LauncherAppDto, 'displayName'>, query: string): boolean {
  const needle = searchText(query);
  return needle.length === 0 || searchText(app.displayName).includes(needle);
}

/** Жанры клуба в его порядке, без пустых и без повторов в другом регистре. */
export function genresOf(apps: readonly LauncherAppDto[]): string[] {
  const seen = new Set<string>();
  const genres: string[] = [];
  for (const app of apps) {
    const genre = app.category.trim();
    const key = searchText(genre);
    if (!genre || seen.has(key)) continue;
    seen.add(key);
    genres.push(genre);
  }
  return genres;
}

export function matchesGenre(app: Pick<LauncherAppDto, 'category'>, genre: string | null): boolean {
  return genre === null || searchText(app.category) === searchText(genre);
}

/** Полка по ключам игрока: в его порядке, только то, что есть в этом клубе. */
export function shelf(apps: readonly LauncherAppDto[], keys: readonly string[]): LauncherAppDto[] {
  const byKey = new Map(apps.map((app) => [gameKeyOf(app), app] as const));
  return keys.flatMap((key) => {
    const app = byKey.get(key);
    return app ? [app] : [];
  });
}

/** Как вернуться к клубу из этой игры (§5 дизайна): подсказка под названием плитки. */
export function inGameAccessHintKey(mode: string | null | undefined): MessageKey | null {
  switch (mode) {
    case InGameAccessNames.SteamOverlay:
      return 'playerShell.library.access.steamOverlay';
    case InGameAccessNames.ClubOverlay:
      return 'playerShell.library.access.clubOverlay';
    case InGameAccessNames.SwitchScreen:
      return 'playerShell.library.access.switchScreen';
    default:
      return null;
  }
}
