import { useId, useState, type ReactNode } from 'react';
import {
  LauncherSignInRoutes,
  PlayerSettingNames,
  PlayerShellPreferencesLimits,
  ShellKeyboardLayoutNames,
  SupportedLocales,
  type PlayerLauncherSignInDto,
  type PlayerShellPreferencesDto
} from '@afk4/contracts';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Button, Segmented, Switch, useLoadable } from '@afk4/ui/react';
import { deleteJson, getJson } from '../../api/playerApi';
import { launcherSignInPath } from '../../model/preferences';
import { Sheet } from '../../ui/Sheet';
import type { PlayerPreferences } from './usePlayerPreferences';

interface ProfileSheetProps {
  name: string;
  baseUrl: string;
  preferences: PlayerPreferences;
  /** Лаунчеры, вход в которые этот клуб помнит за аккаунтом; пусто — раздела нет. */
  keepLauncherSignIns: readonly string[];
  onClose: () => void;
}

// Названия лаунчеров — марки, их не переводят.
const LAUNCHER_NAMES: Record<string, string> = { steam: 'Steam' };
const launcherName = (launcher: string) => LAUNCHER_NAMES[launcher] ?? launcher;

/** Где стоит ползунок, пока значение «как у клуба»: середина шкалы Windows, а не ноль. */
const CLUB_POSITION = { mouseSpeed: 10, doubleClickMs: 500, volume: 50 } as const;

type Tri = 'club' | 'on' | 'off';
const toTri = (value: boolean | null): Tri => (value === null ? 'club' : value ? 'on' : 'off');
const fromTri = (value: Tri): boolean | null => (value === 'club' ? null : value === 'on');

/**
 * Профиль игрока: «Мои настройки» и согласие на входы в лаунчеры. У каждой настройки честно два
 * состояния: своё значение или «как у клуба» — второе не трогает ПК вовсе.
 */
export function ProfileSheet({ name, baseUrl, preferences, keepLauncherSignIns, onClose }: ProfileSheetProps) {
  const { t } = useI18n();
  const { prefs, status, allowed } = preferences;

  return (
    <Sheet title={name} onClose={onClose}>
      <section className="profile__section" aria-labelledby="profile-settings">
        <h3 id="profile-settings" className="profile__heading">{t('playerShell.profile.settings')}</h3>
        <p className="sheet__note">{t('playerShell.profile.settingsNote')}</p>
        {status === 'failed' ? (
          <div className="banner banner--danger offers__failed" role="alert">
            <p>{t('playerShell.profile.loadFailed')}</p>
            <Button onClick={preferences.reload}>{t('playerShell.chooseTime.retry')}</Button>
          </div>
        ) : !prefs ? (
          <ul className="sheet__facts" aria-hidden="true">
            <li><span className="skeleton skeleton--title" /></li>
            <li><span className="skeleton skeleton--title" /></li>
          </ul>
        ) : allowed.size === 0 ? (
          <p className="sheet__note">{t('playerShell.profile.none')}</p>
        ) : (
          <MySettings prefs={prefs} preferences={preferences} />
        )}
        {preferences.saveFailed ? <p className="profile__soft-error" role="status">{t('playerShell.prefs.saveFailed')}</p> : null}
      </section>

      {keepLauncherSignIns.length > 0 && prefs ? (
        <LauncherSignIns baseUrl={baseUrl} prefs={prefs} preferences={preferences} launchers={keepLauncherSignIns} />
      ) : null}
    </Sheet>
  );
}

function MySettings({ prefs, preferences }: { prefs: PlayerShellPreferencesDto; preferences: PlayerPreferences }) {
  const { t } = useI18n();
  const { allowed, change } = preferences;
  const triOptions = [
    { value: 'club' as const, label: t('playerShell.profile.clubValue') },
    { value: 'on' as const, label: t('playerShell.profile.on') },
    { value: 'off' as const, label: t('playerShell.profile.off') }
  ];
  const triRow = (label: string, value: boolean | null, onChange: (next: boolean | null) => void) => (
    <SettingRow label={label}>
      <Segmented<Tri> label={label} options={triOptions} value={toTri(value)} onChange={(next) => onChange(fromTri(next))} />
    </SettingRow>
  );

  return (
    <div className="profile__groups">
      {allowed.has(PlayerSettingNames.Mouse) ? (
        <fieldset className="profile__group">
          <legend className="profile__group-title">{t('playerShell.profile.mouse')}</legend>
          <SliderRow
            label={t('playerShell.profile.mouseSpeed')}
            value={prefs.mouseSpeed}
            min={PlayerShellPreferencesLimits.MinMouseSpeed}
            max={PlayerShellPreferencesLimits.MaxMouseSpeed}
            step={1}
            clubPosition={CLUB_POSITION.mouseSpeed}
            format={String}
            onChange={(mouseSpeed, slider) => change({ mouseSpeed }, { slider })}
          />
          {triRow(t('playerShell.profile.mouseAcceleration'), prefs.mouseAcceleration, (mouseAcceleration) => change({ mouseAcceleration }))}
          {triRow(t('playerShell.profile.mouseSwap'), prefs.mouseSwapButtons, (mouseSwapButtons) => change({ mouseSwapButtons }))}
          <SliderRow
            label={t('playerShell.profile.doubleClick')}
            value={prefs.doubleClickMs}
            min={PlayerShellPreferencesLimits.MinDoubleClickMs}
            max={PlayerShellPreferencesLimits.MaxDoubleClickMs}
            step={50}
            clubPosition={CLUB_POSITION.doubleClickMs}
            format={(ms) => t('playerShell.profile.doubleClickValue', { ms })}
            onChange={(doubleClickMs, slider) => change({ doubleClickMs }, { slider })}
          />
        </fieldset>
      ) : null}

      {allowed.has(PlayerSettingNames.Sound) ? (
        <fieldset className="profile__group">
          <legend className="profile__group-title">{t('playerShell.profile.sound')}</legend>
          <SliderRow
            label={t('playerShell.profile.volume')}
            value={prefs.volume}
            min={0}
            max={PlayerShellPreferencesLimits.MaxVolume}
            step={5}
            clubPosition={CLUB_POSITION.volume}
            format={String}
            onChange={(volume, slider) => change({ volume }, { slider })}
          />
          {/* Вопрос о микрофоне — «включён ли», а в настройке хранится «выключен ли». */}
          {triRow(t('playerShell.profile.mic'), prefs.micMuted === null ? null : !prefs.micMuted, (on) => change({ micMuted: on === null ? null : !on }))}
        </fieldset>
      ) : null}

      {allowed.has(PlayerSettingNames.Keyboard) ? (
        <fieldset className="profile__group">
          <legend className="profile__group-title">{t('playerShell.profile.keyboard')}</legend>
          <SettingRow label={t('playerShell.profile.layout')}>
            <Segmented<string>
              label={t('playerShell.profile.layout')}
              value={prefs.keyboardLayout ?? 'club'}
              options={[
                { value: 'club', label: t('playerShell.profile.clubValue') },
                ...Object.values(ShellKeyboardLayoutNames).map((layout) => ({ value: layout, label: layout }))
              ]}
              onChange={(next) => change({ keyboardLayout: next === 'club' ? null : (next as PlayerShellPreferencesDto['keyboardLayout']) })}
            />
          </SettingRow>
          <SettingRow label={t('playerShell.profile.language')}>
            <Segmented<string>
              label={t('playerShell.profile.language')}
              value={prefs.locale ?? 'club'}
              options={[
                { value: 'club', label: t('playerShell.profile.clubValue') },
                // Названия языков — на самих языках, как на полосе внизу экрана.
                { value: SupportedLocales.Russian, label: 'Рус' },
                { value: SupportedLocales.Tajik, label: 'Тоҷ' },
                { value: SupportedLocales.English, label: 'Eng' }
              ]}
              onChange={(next) => change({ locale: next === 'club' ? null : next })}
            />
          </SettingRow>
        </fieldset>
      ) : null}

      <p className="sheet__note profile__club-note">{t('playerShell.profile.clubValueNote')}</p>
    </div>
  );
}

function SettingRow({ label, value, children }: { label: string; value?: ReactNode; children: ReactNode }) {
  return (
    <div className="profile__row">
      <div className="profile__row-head">
        <span className="profile__label">{label}</span>
        {value !== undefined ? <span className="profile__value">{value}</span> : null}
      </div>
      {children}
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  clubPosition: number;
  format: (value: number) => string;
  /** slider — значение тянут: сохранить после паузы, а не на каждом шаге. */
  onChange: (value: number | null, slider: boolean) => void;
}

function SliderRow({ label, value, min, max, step, clubPosition, format, onChange }: SliderRowProps) {
  const { t } = useI18n();
  const id = useId();
  const club = value === null;
  return (
    <SettingRow label={label} value={club ? t('playerShell.profile.clubValue') : format(value)}>
      <div className="profile__slider" data-club={club || undefined}>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value ?? clubPosition}
          aria-label={label}
          aria-valuetext={club ? t('playerShell.profile.clubValue') : format(value)}
          onChange={(event) => onChange(Number(event.currentTarget.value), true)}
        />
        {/* «Как у клуба» — только когда своё значение есть: иначе кнопка ничего бы не сделала. */}
        {club ? null : (
          <Button size="sm" variant="ghost" onClick={() => onChange(null, false)} aria-label={`${label}: ${t('playerShell.profile.clubValue')}`}>
            {t('playerShell.profile.clubValue')}
          </Button>
        )}
      </div>
    </SettingRow>
  );
}

interface LauncherSignInsProps {
  baseUrl: string;
  prefs: PlayerShellPreferencesDto;
  preferences: PlayerPreferences;
  launchers: readonly string[];
}

/**
 * Согласие на входы в лаунчеры (§3 дизайна): по умолчанию выключено, выключение стирает
 * сохранённое на сервере сразу — поэтому сначала спрашиваем.
 */
function LauncherSignIns({ baseUrl, prefs, preferences, launchers }: LauncherSignInsProps) {
  const { t, formatDate } = useI18n();
  const switchId = useId();
  const [confirmingOff, setConfirmingOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const remember = prefs.rememberLauncherSignIns;

  const saved = useLoadable(
    (signal) => getJson<PlayerLauncherSignInDto[]>(baseUrl, LauncherSignInRoutes.Mine, signal),
    [baseUrl],
    { enabled: remember }
  );
  const items = saved.status === 'ready' && Array.isArray(saved.data)
    ? saved.data.filter((item) => launchers.includes(item.launcher))
    : [];

  const turnOff = async () => {
    setBusy(true);
    setError(null);
    const done = await preferences.setRemember(false);
    setBusy(false);
    if (done) {
      setConfirmingOff(false);
      saved.apply([]);
    } else {
      setError('playerShell.profile.turnOffFailed');
    }
  };

  const forget = async (launcher: string) => {
    setError(null);
    try {
      await deleteJson(baseUrl, launcherSignInPath(launcher));
      saved.apply(items.filter((item) => item.launcher !== launcher));
    } catch {
      setError('playerShell.profile.forgetFailed');
    }
  };

  const names = launchers.map(launcherName).join(', ');
  return (
    <section className="profile__section" aria-labelledby="profile-launchers">
      <h3 id="profile-launchers" className="profile__heading">{t('playerShell.profile.launchers')}</h3>
      <div className="profile__consent">
        <label className="profile__switch" htmlFor={switchId}>
          <span className="profile__label">{t('playerShell.profile.remember', { launchers: names })}</span>
          <Switch
            id={switchId}
            checked={remember || confirmingOff}
            disabled={busy}
            onCheckedChange={(on) => {
              setError(null);
              if (on) {
                setConfirmingOff(false);
                void preferences.setRemember(true);
              } else {
                setConfirmingOff(true);
              }
            }}
          />
        </label>
        <p className="sheet__note">{t('playerShell.profile.rememberHow')}</p>
        <p className="sheet__note">{t('playerShell.profile.rememberSteamGuard')}</p>
      </div>

      {confirmingOff ? (
        <div className="profile__confirm" role="group" aria-label={t('playerShell.profile.turnOffTitle')}>
          <p className="profile__confirm-title">{t('playerShell.profile.turnOffTitle')}</p>
          <div className="sheet__actions">
            <Button onClick={() => setConfirmingOff(false)} disabled={busy}>{t('playerShell.profile.turnOffCancel')}</Button>
            <Button variant="danger" busy={busy} onClick={() => void turnOff()}>{t('playerShell.profile.turnOffConfirm')}</Button>
          </div>
        </div>
      ) : null}

      {remember && saved.status === 'ready' ? (
        items.length === 0 ? (
          <p className="sheet__note">{t('playerShell.profile.nothingSaved')}</p>
        ) : (
          <ul className="profile__sign-ins">
            {items.map((item) => (
              <li key={item.launcher} className="profile__sign-in">
                <span className="profile__sign-in-name">{launcherName(item.launcher)}</span>
                <span className="profile__sign-in-meta">
                  {item.capturedAtClubName
                    ? t('playerShell.profile.savedAtClub', { date: formatDate(item.capturedAtUtc), club: item.capturedAtClubName })
                    : t('playerShell.profile.savedAt', { date: formatDate(item.capturedAtUtc) })}
                </span>
                <Button
                  size="sm"
                  aria-label={t('playerShell.profile.forgetLabel', { launcher: launcherName(item.launcher) })}
                  onClick={() => void forget(item.launcher)}
                >
                  {t('playerShell.profile.forget')}
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : remember && saved.status === 'error' ? (
        <p className="profile__soft-error" role="status">{t('playerShell.profile.signInsLoadFailed')}</p>
      ) : null}

      {error ? <p className="banner banner--danger" role="alert">{t(error)}</p> : null}
    </section>
  );
}
