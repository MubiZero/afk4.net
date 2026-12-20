import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PlayerSettingNames,
  PlayerShellPreferencesRoutes,
  ShellBridgeRequestTypeNames,
  type PlayerSettingName,
  type PlayerShellPreferencesDto
} from '@afk4/contracts';
import { isLocale, type Locale } from '@afk4/i18n';
import { getJson, putJson } from '../../api/playerApi';
import { requestHost } from '../../host/shellHost';
import {
  APPLY_FIELDS,
  allowedGroups,
  applyPayload,
  normalizePreferences,
  toUpdateRequest,
  withFavoriteToggled,
  withRecent
} from '../../model/preferences';

/** Пауза после движения ползунка, прежде чем сохранить: тащат его десятками шагов. */
export const SAVE_DEBOUNCE_MS = 600;
/** Пауза перед применением ползунка на ПК: скорость мыши чувствуется сразу, но не на каждом шаге. */
const APPLY_DEBOUNCE_MS = 120;

export type PreferencesStatus = 'off' | 'loading' | 'ready' | 'failed';

interface Options {
  baseUrl: string | null;
  /** Владелец сессии вошёл на этом ПК: только у него есть «Мои настройки». */
  enabled: boolean;
  /** Чьи настройки: сменился игрок — загрузить и применить заново. */
  accountId: string | null;
  sessionId: string | null;
  /** Группы, которые разрешил клуб (`PlayerShellStateDto.playerSettings`); null — все. */
  playerSettings: readonly string[] | null | undefined;
  /** Язык игрока из настроек: страница переключает его сама, хост запоминает до выхода. */
  onLocale?: (locale: Locale) => void;
}

export interface PlayerPreferences {
  status: PreferencesStatus;
  /** null — не вошёл владелец или ещё не загрузили: звёзд и полок нет. */
  prefs: PlayerShellPreferencesDto | null;
  allowed: ReadonlySet<PlayerSettingName>;
  /** Последнее сохранение не дошло до сервера; следующее изменение попробует снова. */
  saveFailed: boolean;
  reload: () => void;
  /** Поменять «Мои настройки»: сразу на экране и на этом ПК, на сервер — следом. */
  change: (patch: Partial<PlayerShellPreferencesDto>, options?: { slider?: boolean }) => void;
  toggleFavorite: (key: string) => void;
  pushRecent: (key: string) => void;
  /** Согласие на входы в лаунчеры. Выключение ждёт ответа сервера: он стирает сохранённое. */
  setRemember: (on: boolean) => Promise<boolean>;
}

/**
 * «Мои настройки» владельца сессии: загрузить после входа, один раз применить на ПК то, что разрешил
 * клуб, и сохранять каждое изменение целиком (PUT). Вернуть значения клуба при выходе — дело хоста:
 * страница об этом не просит, иначе зависшая страница оставила бы следующему гостю чужую мышь.
 */
export function usePlayerPreferences({ baseUrl, enabled, accountId, sessionId, playerSettings, onLocale }: Options): PlayerPreferences {
  const active = enabled && Boolean(baseUrl) && Boolean(accountId);
  const [status, setStatus] = useState<PreferencesStatus>(active ? 'loading' : 'off');
  const [prefs, setPrefs] = useState<PlayerShellPreferencesDto | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const settingsKey = playerSettings == null ? null : playerSettings.join(',');
  // Список сравнивается по содержимому: агент присылает новый массив с каждым состоянием.
  const allowed = useMemo(() => allowedGroups(settingsKey === null ? null : settingsKey.split(',')), [settingsKey]);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const onLocaleRef = useRef(onLocale);
  onLocaleRef.current = onLocale;
  const prefsRef = useRef<PlayerShellPreferencesDto | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const baseUrlRef = useRef(baseUrl);
  baseUrlRef.current = baseUrl;
  // Применено на ПК для этого игрока в этой сессии — второй раз в начале не применяем.
  const appliedFor = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const applyTimer = useRef<number | null>(null);
  const pendingApply = useRef<Set<string>>(new Set());
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const applyLocale = useCallback((locale: string | null) => {
    if (!allowedRef.current.has(PlayerSettingNames.Keyboard) || !isLocale(locale)) return;
    onLocaleRef.current?.(locale);
    void requestHost(ShellBridgeRequestTypeNames.UiSetLocale, { locale }).catch(() => {});
  }, []);

  // Загрузка: вошёл владелец — его настройки; вышел — ничего, и экран забывает чужое. attempt
  // перезапускает загрузку по «Ещё раз», новая сессия — применяет настройки в её начале заново.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !baseUrl) {
      prefsRef.current = null;
      loadedFor.current = null;
      setPrefs(null);
      setStatus('off');
      return undefined;
    }
    if (loadedFor.current !== accountId) {
      // Другой игрок: его звёзды и ползунки не должны мелькнуть следующему.
      prefsRef.current = null;
      loadedFor.current = accountId;
      setPrefs(null);
    }
    const controller = new AbortController();
    setStatus('loading');
    getJson<PlayerShellPreferencesDto>(baseUrl, PlayerShellPreferencesRoutes.Preferences, controller.signal)
      .then((raw) => {
        if (controller.signal.aborted) return;
        const loaded = normalizePreferences(raw);
        // Тот же игрок поменял что-то, пока шла перезагрузка: его изменение свежее ответа.
        const merged = prefsRef.current ?? loaded;
        prefsRef.current = merged;
        setPrefs(merged);
        setStatus('ready');
        const appliedKey = `${accountId}:${sessionId ?? ''}`;
        if (appliedFor.current !== appliedKey) {
          appliedFor.current = appliedKey;
          const payload = applyPayload(merged, allowedRef.current);
          if (payload) void requestHost(ShellBridgeRequestTypeNames.SystemApplyPreferences, payload).catch(() => {});
          applyLocale(merged.locale);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('failed');
      });
    return () => controller.abort();
  }, [active, baseUrl, accountId, sessionId, attempt, applyLocale]);

  const save = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const url = baseUrlRef.current;
    const current = prefsRef.current;
    if (!url || !current || !activeRef.current) return Promise.resolve(false);
    const body = toUpdateRequest(current);
    // По очереди: иначе медленный старый ответ мог бы лечь на сервер позже нового.
    const next = saving.current.then(() => putJson(url, PlayerShellPreferencesRoutes.Preferences, body)).then(
      () => {
        setSaveFailed(false);
        return true;
      },
      () => {
        setSaveFailed(true);
        return false;
      }
    );
    saving.current = next;
    return next;
  }, []);

  const flushApply = useCallback(() => {
    applyTimer.current = null;
    const current = prefsRef.current;
    const fields = [...pendingApply.current];
    pendingApply.current.clear();
    if (!current || !activeRef.current) return;
    const payload = applyPayload(current, allowedRef.current, fields);
    if (payload) void requestHost(ShellBridgeRequestTypeNames.SystemApplyPreferences, payload).catch(() => {});
  }, []);

  // Ушёл со страницы сессии, не дождавшись паузы ползунка, — сохранить сразу, пока вход жив.
  useEffect(() => () => {
    if (applyTimer.current !== null) window.clearTimeout(applyTimer.current);
    if (saveTimer.current !== null && activeRef.current) void save();
    else if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
  }, [save]);

  const update = useCallback(
    (patch: Partial<PlayerShellPreferencesDto>, slider = false) => {
      const current = prefsRef.current;
      if (!current) return;
      const next = { ...current, ...patch };
      prefsRef.current = next;
      setPrefs(next);

      const applied = Object.keys(patch).filter((field) => field in APPLY_FIELDS);
      if (applied.length > 0) {
        for (const field of applied) pendingApply.current.add(field);
        if (applyTimer.current !== null) window.clearTimeout(applyTimer.current);
        if (slider) applyTimer.current = window.setTimeout(flushApply, APPLY_DEBOUNCE_MS);
        else flushApply();
      }
      if ('locale' in patch) applyLocale(patch.locale ?? null);

      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      if (slider) saveTimer.current = window.setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
      else void save();
    },
    [applyLocale, flushApply, save]
  );

  const change = useCallback(
    (patch: Partial<PlayerShellPreferencesDto>, options?: { slider?: boolean }) => update(patch, options?.slider ?? false),
    [update]
  );

  const toggleFavorite = useCallback((key: string) => {
    const current = prefsRef.current;
    if (current) update({ favoriteGames: withFavoriteToggled(current.favoriteGames, key) });
  }, [update]);

  const pushRecent = useCallback((key: string) => {
    const current = prefsRef.current;
    if (current) update({ recentGames: withRecent(current.recentGames, key) });
  }, [update]);

  const setRemember = useCallback(async (on: boolean) => {
    const current = prefsRef.current;
    if (!current) return false;
    if (on) {
      update({ rememberLauncherSignIns: true });
      return true;
    }
    // Выключение стирает сохранённое на сервере: показываем «выключено» только после ответа.
    prefsRef.current = { ...current, rememberLauncherSignIns: false };
    const saved = await save();
    if (saved) {
      setPrefs(prefsRef.current);
    } else if (prefsRef.current) {
      prefsRef.current = { ...prefsRef.current, rememberLauncherSignIns: true };
    }
    return saved;
  }, [save, update]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    status: active ? status : 'off',
    prefs: active ? prefs : null,
    allowed,
    saveFailed: active && saveFailed,
    reload,
    change,
    toggleFavorite,
    pushRecent,
    setRemember
  };
}
