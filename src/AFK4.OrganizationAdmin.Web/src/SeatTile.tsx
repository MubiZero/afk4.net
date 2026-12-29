import { Ban, BellRing, Hourglass, PauseCircle, Plus, Thermometer, TrendingUp, TriangleAlert, Unplug, Wrench, WifiOff } from 'lucide-react';
import type { ComponentType, MouseEvent as ReactMouseEvent } from 'react';
import { useI18n } from '@afk4/i18n';
import type { SeatSummary, SeatTone } from './operatorData';
import { formatDurationCompact } from './floorMapState';
import { isAttentionTone, seatTileLead } from './seatTilePresentation';
import { useLiveSeat } from './useLiveSeat';
import { healthIssueKey } from './management/destinations/halls/DeviceHealthReadings';

// Иконка типа проблемы для мест без сессии — настоящий сигнификатор «что не так», по тону.
// На занятом месте рядом с именем ПК показываем клиента (реальное имя из floor-map DTO или «Гость»),
// остальное наполнение — остаток времени-герой, статус и тип проблемы. Без заглушек.
const PROBLEM_ICON: Partial<Record<SeatTone, ComponentType<{ size?: number; 'aria-hidden'?: boolean }>>> = {
  pending: Hourglass,
  offline: WifiOff,
  // ПК на связи, но команда не прошла — не значок обрыва: связь цела, дело в самой команде.
  failed: TriangleAlert,
  service: Wrench
};

export function SeatTile({
  seat: loadedSeat,
  selected,
  picked,
  onPick,
  onSelect,
  onStartSession,
  onContextMenu
}: {
  seat: SeatSummary;
  selected?: boolean;
  /** Место выбрано для общей команды нескольким ПК. */
  picked?: boolean;
  /** Ctrl/⌘-клик — добавить или убрать место, Shift-клик — несколько подряд. */
  onPick?: (mode: 'toggle' | 'range') => void;
  onSelect: () => void;
  onStartSession?: () => void;
  onContextMenu?: (event: ReactMouseEvent) => void;
}) {
  const { t } = useI18n();
  const seat = useLiveSeat(loadedSeat);
  const lead = seatTileLead(seat);
  const hasSession = seat.hasActiveSession === true || Boolean(seat.activeSessionId) || seat.tone === 'active';
  // Кто за местом: реальное имя из DTO, иначе «Гость» для сессии без аккаунта. Для свободного
  // и проблемного места без сессии — ничего (там приглашение «＋» или строка-причина).
  const clientName = hasSession ? (seat.playerDisplayName?.trim() || t('op.floor.player.guest')) : null;
  const className = ['seat-tile', `state-${seat.tone}`,
    isAttentionTone(seat.tone) ? 'seat-tile--alert' : '',
    selected ? 'selected' : '',
    picked ? 'picked' : ''].filter(Boolean).join(' ');
  // ПК вне тарифа и ПК без киоска — не ремонт: свой знак, иначе стойка пойдёт чинить исправный ПК.
  const ProblemIcon = lead.kind !== 'plain' ? undefined
    : seat.isPcMissing ? Unplug
      : seat.isOutsidePlan || seat.isKioskAbsent ? Ban : PROBLEM_ICON[seat.tone];
  // Сессия идёт, но ПК без связи: тон серый, время/сумма сессии остаются — значок обрыва говорит,
  // что деньги капают без контроля над ПК (сессия не теряется, см. модель SeatTone).
  const sessionOffline = seat.isDeviceOnline === false && (lead.kind === 'prepaid' || lead.kind === 'postpaid');
  // Игрок позвал оператора. Показываем не «кто-то зовёт», а сколько уже ждёт: из двух зовущих
  // мест стойка должна видеть, к какому идти первым.
  const callingForSeconds = seat.assistanceRequestedAtUtc
    ? Math.max(0, Math.round((Date.now() - new Date(seat.assistanceRequestedAtUtc).getTime()) / 1000))
    : null;
  // Тон места огрубляет состояние: пауза и игра одинаково «занято». Для оператора это разные
  // вещи — на паузе счётчик стоит, — поэтому паузу плитка называет словом.
  const paused = seat.sessionState === 'Paused';
  const pausedMark = paused ? (
    <span className="seat-paused-mark">
      <PauseCircle size={12} aria-hidden="true" />
      {t(seat.sessionPauseReason === 'checkout' ? 'op.map.seatAwaiting' : 'op.map.seatPaused')}
    </span>
  ) : null;
  // ПК не выполнил команду посреди сеанса — плитка игры выглядела бы как обычная. Это важнее
  // паузы: незапертый на паузе ПК играет бесплатно, неоткрытый берёт деньги за чёрный экран.
  const commandMark = hasSession && seat.lastFailedCommandType ? (
    <span className="seat-command-mark">
      <TriangleAlert size={12} aria-hidden="true" />
      {t(seat.lastFailedCommandType === 'unlock' ? 'op.map.seatNotUnlocked'
        : seat.lastFailedCommandType === 'lock' ? 'op.map.seatNotLocked' : 'op.map.seatCommandFailed')}
    </span>
  ) : null;
  const sessionMark = commandMark ?? pausedMark;
  // У сессии пауза стоит на месте подписи над цифрой: в шапке она наезжала на имя ПК.
  const metric = lead.kind === 'prepaid' || lead.kind === 'postpaid';
  // Приглашение «＋» — только тому, кто вправе посадить: остальным оно открывало бы тупик.
  const invites = lead.kind === 'free' && onStartSession !== undefined;
  // Свободная плитка — это и есть «＋»-приглашение: клик сразу открывает запуск сессии (выбрав место).
  // Остальные плитки просто выбираются (раскрывают карточку справа).
  const activate = invites ? onStartSession : onSelect;

  return (
    <article
      className={className}
      aria-label={picked ? `${seat.name} ${seat.stateLabel}, ${t('op.map.pick.picked')}` : `${seat.name} ${seat.stateLabel}`}
      aria-pressed={selected}
      onClick={(event) => {
        // С модификатором клик выбирает место для общей команды, а не запускает сессию на свободном.
        if (onPick && (event.ctrlKey || event.metaKey || event.shiftKey)) {
          event.preventDefault();
          onPick(event.shiftKey ? 'range' : 'toggle');
          return;
        }
        activate();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate();
        }
      }}
      role="button"
      tabIndex={0}
    >
      {picked && <span className="seat-picked-mark" aria-hidden="true" />}
      <header className="seat-head">
        <span className="seat-id">
          {/* Цвет точки = состояние места (--seat-color); имя ПК — главная идентификация,
              поэтому видно целиком, а статус-слово несут точка и тело плитки, не отдельный чип. */}
          <span className="seat-dot" aria-hidden="true" />
          <strong>{seat.name}</strong>
        </span>
        {callingForSeconds !== null && (
          <span className="seat-calling" aria-label={t('op.map.seatCalling')}>
            <BellRing size={12} aria-hidden="true" />
            {formatDurationCompact(callingForSeconds, t)}
          </span>
        )}
        {!metric && sessionMark}
        {sessionOffline && (
          <WifiOff className="seat-offline-mark" size={13} aria-label={t('op.floor.remaining.pcOffline')} />
        )}
        {/* ПК болен (перегрев, диск, место): знак на плитке, подробность — в карточке места. */}
        {seat.healthIssue && (
          <Thermometer className="seat-health-mark" size={13} aria-label={t(healthIssueKey(seat.healthIssue))} />
        )}
      </header>
      {/* Кто за местом — своей строкой под именем ПК. В шапке рядом с колокольчиком, паузой или
          суммой имя игрока сжималось до пары букв, а следом и имя ПК. */}
      {clientName && <span className="seat-client">{clientName}</span>}

      {invites ? (
        // Свободное место — приглашение: крупный «＋» по центру + подпись-аффорданс.
        <div className="seat-invite">
          <span className="seat-free" aria-hidden="true"><Plus size={22} strokeWidth={2.25} /></span>
          <span className="seat-invite-label">{t('op.map.seatInvite')}</span>
        </div>
      ) : lead.kind === 'prepaid' ? (
        // Предоплата: время-герой (компактное, без слова «осталось» — оно мелкой подписью над ним),
        // под ним убывающая полоса.
        <div className="seat-body seat-body--metric">
          <div className="seat-clock-wrap">
            {/* «осталось» — только пока время ещё идёт; при истечении герой сам несёт «Истекло». */}
            {sessionMark ?? (!lead.expired && <span className="seat-clock-label">{t('op.map.seatLeft')}</span>)}
            <strong className={`seat-clock${lead.expired ? ' seat-clock--expired' : ''}`}>
              {seat.remainingSeconds != null ? formatDurationCompact(seat.remainingSeconds, t) : lead.remaining}
            </strong>
          </div>
          {/* Время вышло — пустой трек (время «съедено»), подсвечен янтарём; иначе убывающая, low → янтарь. */}
          <span
            className={`seat-timebar${lead.expired ? ' seat-timebar--expired' : lead.low ? ' seat-timebar--low' : ''}`}
            aria-hidden="true"
          >
            <i style={{ width: `${Math.round(lead.barRatio * 100)}%` }} />
          </span>
        </div>
      ) : lead.kind === 'postpaid' ? (
        // Открытый счёт: сумма — герой тела, как время у предоплаты. Раньше она стояла в шапке
        // рядом с именем игрока и сжимала его до пары букв.
        <div className="seat-body seat-body--metric">
          {sessionMark ?? <span className="seat-open-tab">{t('op.map.seatOpenTab')}</span>}
          <strong className="seat-clock seat-amount" title={paused ? undefined : t('op.map.seatRising')}>
            {lead.amount}
            {/* На паузе сумма стоит — стрелка «растёт» соврала бы. */}
            {!paused && <TrendingUp size={13} aria-hidden="true" />}
          </strong>
        </div>
      ) : (
        // Проблемное / ожидающее место: иконка типа проблемы + человеческая строка состояния.
        <div className="seat-body seat-body--status">
          {ProblemIcon && <ProblemIcon size={18} aria-hidden={true} />}
          <strong className="seat-status-line">{lead.kind === 'plain' ? lead.remaining : seat.stateLabel}</strong>
        </div>
      )}
    </article>
  );
}
