import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import { formatDuration } from '@afk4/formatting';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Button, Money, Select } from '@afk4/ui/react';
import type { SeatSummary } from '../operatorData';
import { isHeldByOnlineSession } from '../floorMapState';
import { formatTime } from '../operatorHelpers';
import { useOfflineDeskContext } from './useOfflineDesk';
import { offlineFailureKey } from './offlineFailure';

const DURATIONS = [30, 60, 120, 180];
const EXTENSIONS = [15, 30];

const REASON_KEYS: Record<string, MessageKey> = {
  'no-host': 'op.offline.reason.noHost',
  'no-cache': 'op.offline.reason.noCache',
  'no-shift': 'op.offline.reason.noShift',
  'shift-closed': 'op.offline.reason.shiftClosed',
  'no-address': 'op.offline.reason.noAddress'
};

/**
 * Место, которое касса без связи вообще берётся вести. Вне плана и на обслуживании закрыты для гостей и при
 * связи: офлайн-посадка их не обходит. Консоль и ПК без киоска открыть нечем.
 */
export function isOfflineDeskSeat(seat: SeatSummary): boolean {
  return Boolean(seat.deviceId) && seat.isConsole !== true && seat.isKioskAbsent !== true
    && seat.isOutsidePlan !== true && !seat.maintenanceSinceUtc;
}

/**
 * Касса без связи в карточке места: посадить гостя за наличные, продлить, закончить. Деньги берутся у
 * стойки, ПК открывается арендой с ключом этого ПК, запись ложится в журнал и уйдёт на сервер, когда
 * связь вернётся (docs/roadmap/offline-front-desk.md).
 */
export function OfflineSeatActions({ seat }: { seat: SeatSummary }) {
  const { t } = useI18n();
  const desk = useOfflineDeskContext();
  const [tariffId, setTariffId] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!desk || !desk.isOffline || !isOfflineDeskSeat(seat)) return null;

  const session = desk.sessionsBySeat.get(seat.id) ?? null;
  const reason = desk.unavailableReason ?? (seat.deviceNetworkAddress ? null : 'no-address');
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(t(offlineFailureKey(failure)));
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <p className="offline-seat-title"><WifiOff aria-hidden="true" size={14} /> {t('op.offline.title')}</p>
  );

  // Гостя посадили при связи: касса без связи его не ведёт, и карточка говорит, что делать.
  if (session === null && isHeldByOnlineSession(seat)) {
    const hint = seat.sessionState === 'Paused'
      ? 'op.offline.online.paused'
      : seat.remainingDeadlineMs === null || seat.remainingDeadlineMs === undefined ? 'op.offline.online.open' : 'op.offline.online.fixed';
    // «Посадить заново» не выйдет там, где касса без связи сама не работает: причину называем тут же.
    return (
      <section className="offline-seat">
        {header}
        <p className="offline-seat-hint">{t(hint)}</p>
        {hint === 'op.offline.online.fixed' && reason !== null && <p className="offline-seat-hint">{t(REASON_KEYS[reason])}</p>}
      </section>
    );
  }

  if (reason !== null && session === null) {
    return <section className="offline-seat">{header}<p className="offline-seat-hint">{t(REASON_KEYS[reason])}</p></section>;
  }

  if (session !== null) {
    return (
      <section className="offline-seat" aria-label={t('op.offline.title')}>
        {header}
        <p className="offline-seat-hint">
          {t('op.offline.sessionUntil', { time: formatTime(session.endsAtUtc) })} · <Money minorUnits={session.paidMinorUnits} currencyCode={session.currencyCode} />
        </p>
        <div className="offline-seat-actions">
          {EXTENSIONS.map((extra) => (
            <Button key={extra} size="sm" disabled={busy || desk.shiftId === null} onClick={() => void run(() => desk.extend(session, extra))}>
              +{formatDuration(extra, t)} · <Money minorUnits={desk.extensionPriceFor(session, extra)} currencyCode={session.currencyCode} />
            </Button>
          ))}
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(() => desk.end(session))}>{t('op.offline.end')}</Button>
        </div>
        {desk.shiftId === null && <p className="offline-seat-hint">{t('op.offline.extendNeedsShift')}</p>}
        {error !== null && <p className="offline-seat-error" role="alert">{error}</p>}
      </section>
    );
  }

  const tariff = desk.tariffsNow.find((option) => option.tariffRuleVersionId === tariffId) ?? desk.tariffsNow[0] ?? null;
  if (tariff === null) {
    return <section className="offline-seat">{header}<p className="offline-seat-hint">{t('op.offline.reason.noTariffNow')}</p></section>;
  }

  const price = desk.priceFor(tariff, minutes);
  return (
    <section className="offline-seat" aria-label={t('op.offline.title')}>
      {header}
      <label className="offline-seat-field">
        {t('op.offline.tariff')}
        <Select
          value={tariff.tariffRuleVersionId}
          disabled={busy}
          onChange={setTariffId}
          options={desk.tariffsNow.map((option) => ({ value: option.tariffRuleVersionId, label: option.name }))}
        />
      </label>
      <div className="offline-seat-actions" role="group" aria-label={t('common.time')}>
        {DURATIONS.map((value) => (
          <Button key={value} size="sm" variant={value === minutes ? 'primary' : 'secondary'} aria-pressed={value === minutes} disabled={busy} onClick={() => setMinutes(value)}>
            {formatDuration(value, t)}
          </Button>
        ))}
      </div>
      <Button variant="primary" block disabled={busy} onClick={() => void run(() => desk.seatGuest(seat, tariff, minutes))}>
        {t('op.offline.seat')} · <Money minorUnits={price} currencyCode={tariff.currencyCode} />
      </Button>
      <p className="offline-seat-hint">{t('op.offline.cashNote')}</p>
      {error !== null && <p className="offline-seat-error" role="alert">{error}</p>}
    </section>
  );
}
