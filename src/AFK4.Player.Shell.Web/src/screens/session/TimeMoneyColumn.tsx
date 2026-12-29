import type { MoneyDto, PlayerShellStateDto, ShopOrderDto } from '@afk4/contracts';
import { formatMinorUnits, useI18n } from '@afk4/i18n';
import { ORDER_STATUS_KEYS } from '../../model/bar';
import { clubTime } from '../../model/offers';
import type { SessionRole } from '../../model/session';
import { AppWindow, ChevronRight, LogOut } from 'lucide-react';
import { AssistButton } from '../../ui/AssistButton';
import { Countdown, Elapsed } from '../../ui/Countdown';
import { sessionUntilUtc } from '../../model/sessionTime';
import { Button } from '@afk4/ui/react';

interface TimeMoneyColumnProps {
  state: PlayerShellStateDto;
  receivedAtMs: number | null;
  role: SessionRole;
  /** На ПК кто-то вошёл: выйти ему можно при любой сессии, даже чужой. */
  signedIn: boolean;
  /** Баланс владельца; null — не узнали или сессия не его: строки нет. */
  balance?: MoneyDto | null;
  /** Заказ бара в работе — статус виден, на какой бы вкладке ни был человек. */
  activeOrder?: ShopOrderDto | null;
  onOpenBar?: () => void;
  /** Без связи с клубом продлевать и заканчивать нечем — сервер недоступен. */
  offline: boolean;
  /** Время на исходе: остаток красным. */
  ending?: boolean;
  onExtend: () => void;
  onEndEarly: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  /** «Мои приложения»: что игрок запустил из библиотеки — вернуться в окно или закрыть. */
  onOpenApps?: () => void;
  /** Сколько запущенных из библиотеки ещё работает — число на кнопке. */
  runningApps?: number;
  /** Имя вошедшего владельца: кнопка профиля и «Моих настроек». */
  profileName?: string | null;
  onOpenProfile?: () => void;
}

/**
 * Колонка «время и деньги» (кадр 03 концепта, каркас как у Senet): сколько осталось, до скольки и
 * что с этим можно сделать. Денежные кнопки — только у того, чья это сессия.
 */
export function TimeMoneyColumn({
  state,
  receivedAtMs,
  role,
  signedIn,
  balance = null,
  activeOrder = null,
  onOpenBar = () => {},
  offline,
  ending = false,
  onExtend,
  onEndEarly,
  onSignIn,
  onSignOut,
  onOpenApps,
  runningApps = 0,
  profileName = null,
  onOpenProfile
}: TimeMoneyColumnProps) {
  const { t, locale } = useI18n();
  const until = sessionUntilUtc(state);

  return (
    <aside className="time-money" aria-label={t('playerShell.session.remaining')}>
      {role === 'owner' && onOpenProfile ? (
        // Профиль — первым в колонке: чья это сессия, видно сразу, и настройки под рукой.
        <button type="button" className="time-money__profile" onClick={onOpenProfile}>
          <span className="time-money__avatar" aria-hidden="true">{(profileName || t('playerShell.profile.fallbackName')).slice(0, 1)}</span>
          <span className="time-money__profile-text">
            <span className="time-money__profile-name">{profileName || t('playerShell.profile.fallbackName')}</span>
            <span className="time-money__label">{t('playerShell.profile.caption')}</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
      ) : null}
      <div className={ending ? 'time-money__time time-money__time--ending' : 'time-money__time'}>
        {until ? (
          <>
            <span className="time-money__label">{t('playerShell.session.remaining')}</span>
            <Countdown
              className="time-money__countdown"
              untilUtc={until}
              observedAtUtc={state.observedAtUtc}
              receivedAtMs={receivedAtMs}
            />
            <span className="time-money__until">
              {t('playerShell.session.until', { time: clubTime(until, undefined, locale) })}
            </span>
          </>
        ) : (
          // Открытый счёт: конца нет, честно показать можно только, сколько уже идёт.
          <>
            <span className="time-money__label">{t('playerShell.session.elapsed')}</span>
            <Elapsed
              className="time-money__countdown"
              sinceUtc={state.sessionStartedAtUtc}
              observedAtUtc={state.observedAtUtc}
              receivedAtMs={receivedAtMs}
            />
          </>
        )}
      </div>

      {/* Сколько денег осталось — рядом с тем, сколько времени: решать, продлевать ли, по одному
          взгляду на колонку. */}
      {balance ? (
        <p className="time-money__balance">
          <span className="time-money__label">{t('playerShell.session.balance')}</span>
          <span className="time-money__balance-amount">{formatMinorUnits(balance.minorUnits, balance.currencyCode)}</span>
        </p>
      ) : null}

      {activeOrder ? (
        <button type="button" className="time-money__order" onClick={onOpenBar} aria-live="polite">
          <span className="time-money__label">{t('common.player.orderTitle')}</span>
          <span className="time-money__order-status">{t(ORDER_STATUS_KEYS[activeOrder.status] ?? 'playerShell.bar.status.placed')}</span>
        </button>
      ) : null}

      {onOpenApps ? (
        // Кнопка — выше денежных действий и у любой роли: вернуться в игру или закрыть зависшую
        // нужно и гостю стойки. Диспетчера задач Windows в сессии нет, это его замена.
        <Button block className="time-money__apps" onClick={onOpenApps}>
          <AppWindow aria-hidden="true" />
          {t('playerShell.apps.open')}
          {runningApps > 0 ? <span className="time-money__apps-count" aria-hidden="true">{runningApps}</span> : null}
        </Button>
      ) : null}

      {role === 'owner' ? (
        <div className="time-money__actions">
          <Button variant="primary" block onClick={onExtend} disabled={offline}>
            {t('playerShell.session.extend')}
          </Button>
          <Button block onClick={onEndEarly} disabled={offline}>
            {t('playerShell.session.endEarly')}
          </Button>
          {offline ? <p className="time-money__hint" role="status">{t('playerShell.session.graceHint')}</p> : null}
          {/* Позвать администратора нужно и тому, кто играет со своего счёта: мышь сломалась,
              игра не запускается. Раньше кнопка была только у сессии со стойки. */}
          <AssistButton wide />
          <SignOutButton onSignOut={onSignOut} />
        </div>
      ) : role === 'signInToManage' ? (
        <div className="time-money__actions">
          <p className="time-money__hint">{t('playerShell.session.signInToManage')}</p>
          <Button variant="primary" block onClick={onSignIn}>
            {t('common.signIn')}
          </Button>
          <AssistButton wide />
        </div>
      ) : role === 'otherPlayer' ? (
        // Стойка посадила сюда чужую сессию, пока этот человек был вошедшим: «Войти» ему не
        // поможет — окно входа для вошедшего не откроется. Нужен выход.
        <div className="time-money__actions">
          <p className="time-money__hint">{t('playerShell.session.otherPlayer')}</p>
          <Button variant="primary" block onClick={onSignOut}>
            {t('common.signOut')}
          </Button>
          <AssistButton wide />
        </div>
      ) : (
        <div className="time-money__actions">
          {role === 'counter' ? <p className="time-money__hint">{t('playerShell.session.counterHint')}</p> : null}
          <AssistButton wide />
          {signedIn ? <SignOutButton onSignOut={onSignOut} /> : null}
        </div>
      )}
    </aside>
  );
}

/**
 * «Выйти» — пунктом колонки той же ширины, что остальные, и последним: раньше это была
 * подчёркнутая ссылка под «Позвать администратора», и её путали с отменой «Встать раньше».
 */
function SignOutButton({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useI18n();
  return (
    <Button block className="time-money__leave" onClick={onSignOut}>
      <LogOut aria-hidden="true" />
      {t('common.signOut')}
    </Button>
  );
}
