import { useEffect, useId, useRef, useState } from 'react';
import { onHostMessage } from '@afk4/host-bridge';
import {
  PlatformFeatureNames,
  PlayerShellWarningKinds,
  ShellBridgeEventTypeNames,
  LauncherSignInNames,
  ShellBridgeRequestTypeNames,
  type PlayerSelfEndSessionResponse,
  type PlayerShellStateDto,
  type ShellAuthStateDto,
  type ShellSystemStateDto
} from '@afk4/contracts';
import { useI18n, type Locale, type MessageKey } from '@afk4/i18n';
import { AlertTriangle, CheckCircle2, WifiOff } from 'lucide-react';
import { apiBaseUrl } from '../api/playerApi';
import { requestHost } from '../host/shellHost';
import { isOrderActive } from '../model/bar';
import { clubTime } from '../model/offers';
import { sessionRole } from '../model/session';
import { withConfirmedEnd } from '../model/sessionTime';
import { SeatBadge } from '../ui/SeatBadge';
import { LanguageSwitch } from '../ui/SystemBar';
import { SystemControls } from '../ui/SystemControls';
import { BarTab } from './session/BarTab';
import { EndEarlySheet } from './session/EndEarlySheet';
import { ExtendSheet } from './session/ExtendSheet';
import { Library } from './session/Library';
import { MyAppsSheet } from './session/MyAppsSheet';
import { ProfileSheet } from './session/ProfileSheet';
import { TimeMoneyColumn } from './session/TimeMoneyColumn';
import { TopUpPanel } from './session/TopUpPanel';
import { useBarOrders } from './session/useBarOrders';
import { usePlayerPreferences } from './session/usePlayerPreferences';
import { useWalletBalance } from './session/useWalletBalance';

interface SessionScreenProps {
  state: PlayerShellStateDto;
  receivedAtMs: number | null;
  variant: 'session' | 'ending' | 'grace';
  /** Звук, микрофон, раскладка: системной строки в сессии нет, кнопки живут в шапке. */
  system?: ShellSystemStateDto | null;
  auth?: ShellAuthStateDto;
  /** Владелец сессии не вошёл на ПК — открыть окно входа поверх сессии. */
  onSignIn?: () => void;
  /** Встал раньше — итог показывает следующий экран. */
  onEnded?: (result: PlayerSelfEndSessionResponse) => void;
  /** Язык выбрали в шапке или он пришёл из «Моих настроек»: язык филиала его больше не перебивает. */
  onLocaleChosen?: () => void;
}

const signedOut: ShellAuthStateDto = { signedIn: false, displayName: null, playerAccountId: null };

/**
 * Идёт оплаченная сессия (кадр 03): игры клуба и колонка «время и деньги» — продлить, встать
 * раньше. Вкладки бара и пополнения — срез P4c-3.
 */
const WARNING_KEY: Partial<Record<string, MessageKey>> = {
  [PlayerShellWarningKinds.LowBalance]: 'playerShell.warning.lowBalance',
  [PlayerShellWarningKinds.CreditLimit]: 'playerShell.warning.creditLimit'
};

export function SessionScreen({
  state,
  receivedAtMs,
  variant,
  system = null,
  auth = signedOut,
  onSignIn = () => {},
  onEnded = () => {},
  onLocaleChosen
}: SessionScreenProps) {
  const { t, locale, setLocale } = useI18n();
  const [sheet, setSheet] = useState<'extend' | 'end' | 'apps' | 'profile' | null>(null);
  const [extendedUntil, setExtendedUntil] = useState<string | null>(null);
  // В отличие от плашки «Продлено до …», не гаснет: агент может догнать конец и позже тридцати секунд.
  const [confirmedEnd, setConfirmedEnd] = useState<{ sessionId: string; endsAtUtc: string } | null>(null);
  const baseUrl = apiBaseUrl(state);
  const role = sessionRole(state, auth);
  const offline = variant === 'grace' || !state.isOnline;
  // Бар — только владельцу, вошедшему на ПК: заказ списывается с его кошелька. И только если у
  // клуба это право по тарифу: вкладка, которая отвечает «нет доступа», хуже её отсутствия.
  const features = state.features ?? [];
  const barAvailable = role === 'owner' && Boolean(baseUrl) && features.includes(PlatformFeatureNames.PlayerShop);
  const topUpAvailable = role === 'owner' && Boolean(baseUrl) && features.includes(PlatformFeatureNames.OnlineTopUp);
  const tabsShown = barAvailable || topUpAvailable;
  const [tab, setTab] = useState<'games' | 'bar' | 'topUp'>('games');
  const tabsId = useId();
  const warningKey = state.warningKind ? WARNING_KEY[state.warningKind] : undefined;
  const bar = useBarOrders(baseUrl, barAvailable);
  const wallet = useWalletBalance(baseUrl, role === 'owner');
  const { reload: reloadBalance } = wallet;
  const applyOrder = (order: Parameters<typeof bar.apply>[0]) => {
    bar.apply(order);
    void reloadBalance();
  };
  const activeOrder = barAvailable ? bar.orders.find(isOrderActive) ?? null : null;
  const preferences = usePlayerPreferences({
    baseUrl,
    enabled: role === 'owner',
    accountId: role === 'owner' ? auth.playerAccountId ?? null : null,
    sessionId: state.sessionId,
    playerSettings: state.playerSettings,
    onLocale: (next: Locale) => {
      onLocaleChosen?.();
      setLocale(next);
    }
  });
  const { prefs } = preferences;
  const steamRestored = useSteamRestoredNotice(state);

  // Сочетание клавиш «Мои приложения» нажато в игре: хост вывел оболочку вперёд и зовёт открыть лист.
  useEffect(() => onHostMessage(ShellBridgeEventTypeNames.AppsPanelRequested, () => setSheet('apps')), []);

  // «Продлено до …» — подтверждение, а не вывеска: через полминуты уходит, остаток и так в колонке.
  useEffect(() => {
    if (!extendedUntil) return undefined;
    const timer = window.setTimeout(() => setExtendedUntil(null), 30_000);
    return () => window.clearTimeout(timer);
  }, [extendedUntil]);

  return (
    <main className="session-screen">
      {/* Полосы — в шапке, поверх пустого места между номером ПК и звуком: раньше каждая
          вставала строкой над телом и сдвигала таймер и кнопки вниз, пока не уйдёт. */}
      <header className="session-screen__top">
        <SeatBadge seatLabel={state.seatLabel} zoneName={state.zoneName} />
        <div className="session-screen__notices">
          {variant === 'grace' ? (
            <p className="banner banner--warning" role="status">
              <WifiOff aria-hidden="true" />
              {t('playerShell.grace.banner')}
            </p>
          ) : null}
          {variant === 'ending' ? (
            <p className="banner banner--danger" role="status">
              <AlertTriangle aria-hidden="true" />
              {t('playerShell.ending.banner')}
            </p>
          ) : null}
          {steamRestored ? (
            <p className="banner banner--success" role="status">
              <CheckCircle2 aria-hidden="true" />
              {t('playerShell.session.steamRestored')}
            </p>
          ) : null}
          {extendedUntil ? (
            <p className="banner banner--success" role="status">
              <CheckCircle2 aria-hidden="true" />
              {t('playerShell.extend.done', { time: clubTime(extendedUntil, undefined, locale) })}
            </p>
          ) : null}
          {/* Звезда или «Недавние» не сохранились: тихо, без красного, следующее изменение повторит. */}
          {preferences.saveFailed && sheet !== 'profile' ? (
            <p className="banner banner--warning" role="status">
              <AlertTriangle aria-hidden="true" />
              {t('playerShell.prefs.saveFailed')}
            </p>
          ) : null}
          {/* Предупреждения агента: деньги кончаются, упёрлись в лимит долга. Связь и «мало
              времени» уже сказаны полосами выше — второй раз не повторяем. */}
          {warningKey ? (
            <p className="banner banner--warning" role="status">
              <AlertTriangle aria-hidden="true" />
              {t(warningKey)}
            </p>
          ) : null}
        </div>
        <div className="session-screen__system">
          <LanguageSwitch onLocaleChosen={onLocaleChosen} />
          <SystemControls system={system} />
        </div>
      </header>

      <div className="session-screen__body">
      <div className="session-screen__main">
        {tabsShown ? (
          <div className="tabs" role="tablist" aria-label={t('playerShell.tabs.label')}>
            <button
              type="button"
              role="tab"
              id={`${tabsId}-games`}
              aria-controls={`${tabsId}-panel`}
              aria-selected={tab === 'games'}
              className="tabs__tab"
              onClick={() => setTab('games')}
            >
              {t('playerShell.session.library')}
            </button>
            {barAvailable ? (
              <button
                type="button"
                role="tab"
                id={`${tabsId}-bar`}
                aria-controls={`${tabsId}-panel`}
                aria-selected={tab === 'bar'}
                className="tabs__tab"
                onClick={() => setTab('bar')}
              >
                {t('playerShell.tabs.bar')}
              </button>
            ) : null}
            {topUpAvailable ? (
              <button
                type="button"
                role="tab"
                id={`${tabsId}-topUp`}
                aria-controls={`${tabsId}-panel`}
                aria-selected={tab === 'topUp'}
                className="tabs__tab"
                onClick={() => setTab('topUp')}
              >
                {t('playerShell.tabs.topUp')}
              </button>
            ) : null}
          </div>
        ) : null}

        {barAvailable && tab === 'bar' && baseUrl ? (
          <section className="session-panel" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-bar`}>
            <BarTab baseUrl={baseUrl} orders={bar.orders} onOrderChanged={applyOrder} reloadOrders={bar.reload} />
          </section>
        ) : topUpAvailable && tab === 'topUp' && baseUrl ? (
          <section className="session-panel" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-topUp`}>
            <TopUpPanel baseUrl={baseUrl} onPaid={() => void reloadBalance()} onDone={() => setTab('games')} />
          </section>
        ) : (
          <section
            className="library"
            {...(tabsShown
              ? { role: 'tabpanel', id: `${tabsId}-panel`, 'aria-labelledby': `${tabsId}-games` }
              : { 'aria-labelledby': 'library-title' })}
          >
            <Library
              apps={state.launcherApps}
              titled={!tabsShown}
              favorites={prefs ? prefs.favoriteGames : null}
              recent={prefs ? prefs.recentGames : []}
              onToggleFavorite={preferences.toggleFavorite}
              onLaunched={preferences.pushRecent}
              running={state.launchedApps ?? []}
            />
          </section>
        )}
      </div>

      <TimeMoneyColumn
        state={withConfirmedEnd(state, confirmedEnd)}
        receivedAtMs={receivedAtMs}
        role={role}
        signedIn={auth.signedIn}
        balance={wallet.balance}
        activeOrder={tab === 'bar' ? null : activeOrder}
        onOpenBar={() => setTab('bar')}
        offline={offline || !baseUrl}
        ending={variant === 'ending'}
        onExtend={() => setSheet('extend')}
        onEndEarly={() => setSheet('end')}
        onSignIn={onSignIn}
        onSignOut={() => void requestHost(ShellBridgeRequestTypeNames.AuthSignOut).catch(() => {})}
        onOpenApps={() => setSheet('apps')}
        runningApps={state.launchedApps?.length ?? 0}
        profileName={auth.displayName ?? null}
        onOpenProfile={baseUrl ? () => setSheet('profile') : undefined}
      />
      </div>

      {sheet === 'profile' && baseUrl && role === 'owner' ? (
        <ProfileSheet
          name={auth.displayName || t('playerShell.profile.fallbackName')}
          baseUrl={baseUrl}
          preferences={preferences}
          keepLauncherSignIns={state.keepLauncherSignIns ?? []}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'apps' ? (
        <MyAppsSheet apps={state.launchedApps ?? []} library={state.launcherApps} onClose={() => setSheet(null)} />
      ) : null}
      {sheet === 'extend' && baseUrl && state.sessionId ? (
        <ExtendSheet
          baseUrl={baseUrl}
          sessionId={state.sessionId}
          onClose={() => setSheet(null)}
          onExtended={(endsAtUtc) => {
            setSheet(null);
            setExtendedUntil(endsAtUtc);
            if (state.sessionId) setConfirmedEnd({ sessionId: state.sessionId, endsAtUtc });
            void reloadBalance();
          }}
        />
      ) : null}
      {sheet === 'end' && baseUrl && state.sessionId ? (
        <EndEarlySheet
          baseUrl={baseUrl}
          sessionId={state.sessionId}
          onClose={() => setSheet(null)}
          onEnded={(result) => {
            setSheet(null);
            onEnded(result);
          }}
        />
      ) : null}
    </main>
  );
}

/** Сколько держится «Steam уже вошёл»: подтверждение, а не вывеска. */
const STEAM_NOTICE_MS = 30_000;

/**
 * «Steam уже вошёл» — один раз за сессию: агент вернул вход игрока в начале сессии. Повторное
 * состояние с тем же признаком плашку не возвращает.
 */
function useSteamRestoredNotice(state: PlayerShellStateDto): boolean {
  const restored = Boolean(state.sessionId) && (state.restoredLauncherSignIns ?? []).includes(LauncherSignInNames.Steam);
  const shownFor = useRef<string | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!restored || !state.sessionId || shownFor.current === state.sessionId) return;
    shownFor.current = state.sessionId;
    setVisible(true);
  }, [restored, state.sessionId]);
  useEffect(() => {
    if (!visible) return undefined;
    const timer = window.setTimeout(() => setVisible(false), STEAM_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [visible]);
  return visible;
}
