import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { InGameAccessNames, ShellBridgeRequestTypeNames, type LaunchedAppDto, type LauncherAppDto } from '@afk4/contracts';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { AppWindow, Keyboard, Play, Search, Star, X } from 'lucide-react';
import { requestHost } from '../../host/shellHost';
import { appActionErrorKey } from '../../model/launchedApps';
import { genresOf, inGameAccessHintKey, matchesGenre, matchesSearch, shelf } from '../../model/library';
import { gameKeyOf } from '../../model/preferences';

interface LibraryProps {
  apps: readonly LauncherAppDto[];
  /** Заголовок «Игры» нужен, когда вкладок нет: тогда секцию называет он. */
  titled: boolean;
  /** Избранное игрока; null — гость или настройки не загрузились: звёзд и полок нет. */
  favorites: readonly string[] | null;
  recent: readonly string[];
  onToggleFavorite?: (key: string) => void;
  /** Игра запустилась: оболочка допишет её в «Недавние». */
  onLaunched?: (key: string) => void;
  /** Что игрок уже запустил: нажатие на такую плитку возвращает в игру, а не открывает вторую копию. */
  running?: readonly LaunchedAppDto[];
}

/**
 * Библиотека сессии (§2 дизайна пути игрока): поиск по названию, жанры клуба, полки «Избранное» и
 * «Недавние» поверх общей сетки. Полки — только без поиска и фильтра: ищущему они мешают.
 */
export function Library({ apps, titled, favorites, recent, onToggleFavorite, onLaunched, running = [] }: LibraryProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState<string | null>(null);
  const genres = useMemo(() => genresOf(apps), [apps]);
  const searchRef = useRef<HTMLInputElement>(null);

  // Жанр пропал из библиотеки (клуб поменял список) — фильтр по нему показал бы пустоту.
  useEffect(() => {
    if (genre !== null && !genres.includes(genre)) setGenre(null);
  }, [genre, genres]);

  if (apps.length === 0) {
    return (
      <>
        {titled ? <h2 id="library-title" className="library__title">{t('playerShell.session.library')}</h2> : null}
        <p className="library__empty">{t('playerShell.session.libraryEmpty')}</p>
      </>
    );
  }

  const filtering = query.trim().length > 0 || genre !== null;
  const shown = apps.filter((app) => matchesSearch(app, query) && matchesGenre(app, genre));
  const favoriteShelf = !filtering && favorites ? shelf(apps, favorites) : [];
  const recentShelf = !filtering && favorites ? shelf(apps, recent) : [];
  const shelves = favoriteShelf.length > 0 || recentShelf.length > 0;
  const favoriteSet = favorites ? new Set(favorites) : null;

  const renderGrid = (list: readonly LauncherAppDto[], prefix: string, label?: string) => (
    <ul className="library__grid" aria-label={label}>
      {list.map((app) => (
        <li key={`${prefix}:${app.appId}`}>
          <LibraryItem
            app={app}
            favorite={favoriteSet ? favoriteSet.has(gameKeyOf(app)) : null}
            onToggleFavorite={onToggleFavorite}
            running={running.find((launched) => launched.appId === app.appId)}
            onLaunched={onLaunched}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <div className="library__bar">
        {titled ? <h2 id="library-title" className="library__title">{t('playerShell.session.library')}</h2> : null}
        <div className="library__search">
          <Search aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            className="library__search-input"
            value={query}
            placeholder={t('playerShell.library.search')}
            aria-label={t('playerShell.library.search')}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              // Esc стирает поиск, а не закрывает экран: листов здесь нет.
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                setQuery('');
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="library__search-clear"
              aria-label={t('playerShell.library.searchClear')}
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {genres.length > 1 ? (
        <div className="library__genres" role="group" aria-label={t('playerShell.library.genres')}>
          <button type="button" className="library-chip" aria-pressed={genre === null} onClick={() => setGenre(null)}>
            {t('playerShell.library.allGenres')}
          </button>
          {genres.map((name) => (
            <button
              key={name}
              type="button"
              className="library-chip"
              aria-pressed={genre === name}
              onClick={() => setGenre(genre === name ? null : name)}
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="library__scroll">
        {favoriteShelf.length > 0 ? (
          <>
            <h3 className="library__shelf-title">{t('playerShell.library.favorites')}</h3>
            {renderGrid(favoriteShelf, 'favorite', t('playerShell.library.favorites'))}
          </>
        ) : null}
        {recentShelf.length > 0 ? (
          <>
            <h3 className="library__shelf-title">{t('playerShell.library.recent')}</h3>
            {renderGrid(recentShelf, 'recent', t('playerShell.library.recent'))}
          </>
        ) : null}
        {shelves ? <h3 className="library__shelf-title">{t('playerShell.library.all')}</h3> : null}
        {shown.length === 0 ? (
          <div className="library__nothing" role="status">
            <p>{t('playerShell.library.nothingFound')}</p>
            <button
              type="button"
              className="ui-btn"
              onClick={() => {
                setQuery('');
                setGenre(null);
              }}
            >
              {t('playerShell.library.searchClear')}
            </button>
          </div>
        ) : (
          renderGrid(shown, 'all')
        )}
      </div>
    </>
  );
}

interface LibraryItemProps {
  app: LauncherAppDto;
  /** null — звезды нет (гость). */
  favorite: boolean | null;
  onToggleFavorite?: (key: string) => void;
  onLaunched?: (key: string) => void;
  running?: LaunchedAppDto;
}

/** Плитка и звезда рядом, а не внутри: кнопка в кнопке не нажимается и не читается диктором. */
function LibraryItem({ app, favorite, onToggleFavorite, onLaunched, running }: LibraryItemProps) {
  const { t } = useI18n();
  return (
    <div className="library-item">
      <LibraryTile app={app} onLaunched={onLaunched} running={running} />
      {favorite !== null && onToggleFavorite ? (
        <button
          type="button"
          className="library-item__star"
          aria-pressed={favorite}
          aria-label={t(favorite ? 'playerShell.library.favoriteRemove' : 'playerShell.library.favoriteAdd', { name: app.displayName })}
          onClick={() => onToggleFavorite(gameKeyOf(app))}
        >
          <Star aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} />
        </button>
      ) : null}
    </div>
  );
}

type LaunchState = 'idle' | 'launching' | 'failed';

/**
 * Сколько плитка держит «Запускается…» после ответа хоста. Хост отвечает, как только процесс
 * создан, а окно игры появляется через секунды: вернись кнопка сразу — человек нажал бы второй раз
 * и получил две копии игры.
 */
const LAUNCH_SETTLE_MS = 8000;

function LibraryTile({
  app,
  onLaunched,
  running
}: {
  app: LauncherAppDto;
  onLaunched?: (key: string) => void;
  running?: LaunchedAppDto;
}) {
  const { t } = useI18n();
  const [launch, setLaunch] = useState<LaunchState>('idle');
  const settle = useRef<number | null>(null);
  const hintId = useId();
  useEffect(() => () => {
    if (settle.current !== null) window.clearTimeout(settle.current);
  }, []);

  const [focusError, setFocusError] = useState<MessageKey | null>(null);
  // Окно могло открыться позже: вернувшись из игры, человек не должен читать, что его не видно.
  useEffect(() => {
    if (!focusError) return undefined;
    const timer = window.setTimeout(() => setFocusError(null), LAUNCH_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [focusError]);

  // Открытая игра второй раз не запускается (две копии вешают слабый ПК): нажатие возвращает в неё,
  // тем же вызовом, что «Вернуться» в «Моих приложениях».
  const comeBack = async (launched: LaunchedAppDto) => {
    setFocusError(null);
    try {
      await requestHost(ShellBridgeRequestTypeNames.AppFocus, { launchId: launched.launchId });
    } catch (reason) {
      setFocusError(appActionErrorKey(reason));
    }
  };

  const start = async () => {
    if (running) return comeBack(running);
    if (launch === 'launching') return;
    setFocusError(null);
    setLaunch('launching');
    try {
      await requestHost(ShellBridgeRequestTypeNames.AppLaunch, { appId: app.appId });
      settle.current = window.setTimeout(() => setLaunch('idle'), LAUNCH_SETTLE_MS);
      onLaunched?.(gameKeyOf(app));
    } catch {
      setLaunch('failed');
    }
  };

  // Жанр не задан в клубе — не показываем ничего, а не выдуманное слово.
  const category = app.category.trim();
  const cover = app.iconUri
    ? <img className="library-tile__cover" src={app.iconUri} alt="" loading="lazy" decoding="async" />
    : <span className="library-tile__cover library-tile__cover--name" aria-hidden="true">{app.displayName.slice(0, 1)}</span>;
  const title = (
    <span className="library-tile__name">
      {app.displayName}
      {app.minAge ? <span className="library-tile__age">{app.minAge}+</span> : null}
    </span>
  );

  // Недоступную игру не нажать: плитка — не кнопка, и причина написана на ней.
  if (app.ageLocked || !app.isAvailable) {
    return (
      <div className={app.ageLocked ? 'library-tile library-tile--locked' : 'library-tile library-tile--unavailable'}>
        {cover}
        {title}
        {category ? <span className="library-tile__category">{category}</span> : null}
        <span className="library-tile__missing">
          {app.ageLocked
            // Возраст из дня рождения в профиле: агент такую игру и не запустит.
            ? t('playerShell.session.ageLocked', { age: app.minAge ?? 0 })
            : t('playerShell.session.unavailable')}
        </span>
      </div>
    );
  }

  const accessKey = inGameAccessHintKey(app.inGameAccess);
  // Нажимается вся плитка, как в любом лаунчере: раньше попасть надо было в кнопку «Играть»
  // внизу. Сама кнопка видна на наведении и фокусе — остальное время плитку читают по обложке.
  const launching = !running && launch === 'launching';
  const launchLabel = running
    ? t('playerShell.apps.return')
    : launching ? t('playerShell.session.launching') : t('playerShell.session.launch');
  return (
    <>
      <button
        type="button"
        className="library-tile library-tile--playable"
        data-launching={launching || undefined}
        data-running={running ? true : undefined}
        aria-label={`${launchLabel}: ${app.displayName}`}
        aria-describedby={accessKey ? hintId : undefined}
        onClick={start}
        disabled={launching}
      >
        <span className="library-tile__art">
          {cover}
          {running ? <span className="library-tile__running">{t('playerShell.apps.running')}</span> : null}
          <span className="library-tile__play ui-btn ui-btn--primary" aria-hidden="true">
            <Play aria-hidden="true" />
            {launchLabel}
          </span>
        </span>
        {title}
        {category ? <span className="library-tile__category">{category}</span> : null}
        {accessKey ? (
          // Как вернуться к клубу из этой игры: у игры с античитом окна поверх неё не будет.
          <span id={hintId} className="library-tile__access">
            {app.inGameAccess === InGameAccessNames.ClubOverlay ? <AppWindow aria-hidden="true" /> : <Keyboard aria-hidden="true" />}
            {t(accessKey)}
          </span>
        ) : null}
      </button>
      {running && focusError ? <p className="banner banner--danger library-tile__error" role="alert">{t(focusError)}</p> : null}
      {!running && launch === 'failed' ? <p className="banner banner--danger library-tile__error" role="alert">{t('playerShell.session.launchFailed')}</p> : null}
    </>
  );
}
