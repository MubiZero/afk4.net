import { useCallback, useState } from 'react';
import { Select, Button, Dialog, useLoadable } from '@afk4/ui/react';
import { useI18n } from '@afk4/i18n';
import { SessionStartForm, SessionStartSkeleton, createSessionStartSelection, type SessionStartSelection } from '../session/SessionStartForm';
import { DeferredSkeleton, SkeletonControl, SkeletonLine } from '../LoadingSkeleton';
import { createAuthenticatedOperatorClients, serverBillingMode } from '../operatorHelpers';
import { hasPermission, permissionNames } from '../operatorPermissions';
import { projectOperatorError } from '../apiErrors';
import { retryKeys } from '../unsettledKeys';
import type { PlayerClientItem } from '../operatorHelpers';
import type { OperatorBackendContext, SessionBillingModeId } from '../operatorTypes';
import { isSeatReadyForGuest } from '../floorMapState';
import { ShiftClosedNotice, startNeedsOpenShift } from '../ShiftClosedNotice';

interface FreeSeat {
  seatId: string;
  seatName: string;
  zoneName: string;
  zoneId: string;
}

/**
 * Посадить клиента за ПК прямо из его карточки.
 *
 * Раньше за этим уходили на Карту и искали того же человека третий раз за визит — после кассы и
 * после карточки. Форма запуска здесь та же, что на Карте, но клиент уже известен: перепутать
 * тёзку негде.
 */
const NO_SEATS: FreeSeat[] = [];

export function ClientSessionModal({ backend, player, currencyCode, onClose, onStarted }: {
  backend: OperatorBackendContext;
  player: PlayerClientItem & { playerAccountId: string };
  currencyCode: string;
  onClose: () => void;
  onStarted: (seatName: string) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [pickedSeatId, setPickedSeatId] = useState('');
  const [selection, setSelection] = useState<SessionStartSelection>(() => createSessionStartSelection('prepaid_wallet'));
  const [formValid, setFormValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  // Форма перезапрашивает тарифы и пакеты, когда меняется загрузчик, и ждёт, что родитель его
  // запоминает. Здесь загрузчики были новыми стрелками на каждой отрисовке: ответ тарифов менял
  // выбор, выбор перерисовывал диалог, новая стрелка запрашивала тарифы снова — пять запросов на
  // одно открытие.
  const loadTariffs = useCallback(
    () => hasPermission(backend.session, permissionNames.viewTariffs)
      ? createAuthenticatedOperatorClients(backend.config, backend.session).settings.getTariffOptions(backend.branchId)
      : Promise.resolve([]),
    [backend.branchId, backend.config, backend.session]
  );
  const loadPackages = useCallback(
    (playerAccountId: string) => hasPermission(backend.session, permissionNames.viewBilling)
      ? createAuthenticatedOperatorClients(backend.config, backend.session).players.getPlayerPackages(playerAccountId)
      : Promise.resolve([]),
    [backend.config, backend.session]
  );

  const loadedSeats = useLoadable<FreeSeat[], string>(
    async () => {
      const map = await createAuthenticatedOperatorClients(backend.config, backend.session).floorMap.getFloorMap(backend.branchId);
      // Свободные места и без активной сессии — те же, что на Карте предлагают под запуск.
      return map.seats
        .filter(isSeatReadyForGuest)
        .map((seat) => ({ seatId: seat.seatId, seatName: seat.seatName, zoneName: seat.zoneName, zoneId: seat.zoneId }));
    },
    [backend.branchId, backend.config, backend.session],
    { projectError: (reason) => projectOperatorError(reason, t).detail }
  );
  // Та же проверка, что в окне посадки на Карте: без смены сервер откажет после заполнения.
  const loadedShift = useLoadable<boolean, string>(
    async () => hasPermission(backend.session, permissionNames.viewShift)
      && await createAuthenticatedOperatorClients(backend.config, backend.session).shifts.getCurrentShift(backend.branchId) === null,
    [backend.branchId, backend.config, backend.session],
    { projectError: (reason) => projectOperatorError(reason, t).detail }
  );
  const needsShift = loadedShift.status === 'ready' && loadedShift.data && startNeedsOpenShift(selection);
  const seats = loadedSeats.status === 'loading' ? null : loadedSeats.status === 'ready' ? loadedSeats.data : NO_SEATS;
  // Пока выбор не сделан (или выбранное место ушло), предложено первое свободное.
  const seatId = seats?.some((seat) => seat.seatId === pickedSeatId) ? pickedSeatId : (seats?.[0]?.seatId ?? '');
  const error = startError ?? (loadedSeats.status === 'error' ? loadedSeats.error : null);

  const selectedSeat = seats?.find((seat) => seat.seatId === seatId) ?? null;

  const start = async () => {
    if (selectedSeat === null || busy) return;
    setBusy(true);
    setStartError(null);
    try {
      if (!hasPermission(backend.session, permissionNames.startSession)) {
        throw new Error(t('op.shell.err.noPermStart'));
      }
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const isOpenTab = selection.durationMode === 'open';
      const branchId = backend.branchId;
      const start = {
        organizationId: backend.session.organizationId,
        seatId: selectedSeat.seatId,
        durationMode: isOpenTab ? 'open' : 'fixed',
        durationMinutes: isOpenTab ? null : selection.durationMinutes,
        tariffRuleVersionId: selection.tariffRuleVersionId,
        playerAccountId: player.playerAccountId,
        billingMode: serverBillingMode(selection.billingMode as SessionBillingModeId, selection.durationMode, selection.isComp),
        tariffVersionId: selection.tariffVersionId,
        playerPackageId: selection.playerPackageId,
        isComp: selection.isComp,
        compReason: selection.compReason
      };
      // Тот же ключ, что у карты места: повтор после обрыва вернёт начатую сессию, а не «ПК занят».
      await retryKeys.send('session-start', [branchId, start], (idempotencyKey) =>
        clients.sessions.startGuestSession(branchId, { ...start, idempotencyKey }));
      await onStarted(selectedSeat.seatName);
    } catch (reason) {
      setStartError(projectOperatorError(reason, t).detail);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t('op.players.session.title')}
      subtitle={player.name}
      onClose={onClose}
      closeDisabled={busy}
    >
      {seats === null ? (
        <DeferredSkeleton>
          {/* Та же форма, что придёт: место, форма запуска и две кнопки внизу. */}
          <div className="clients-new-form" data-skeleton="form" aria-hidden="true">
            <label>{t('common.seat')}</label>
            <SkeletonControl size="sm" />
            <SessionStartSkeleton />
            <div className="critical-confirmation-actions">
              {[0, 1].map((button) => <button key={button} type="button" tabIndex={-1}><SkeletonLine width="6em" /></button>)}
            </div>
          </div>
        </DeferredSkeleton>
      ) : seats.length === 0 ? (
        <p>{error ?? t('op.players.session.noFreeSeats')}</p>
      ) : (
        <div className="clients-new-form">
          <label htmlFor="client-session-seat">{t('common.seat')}</label>
          <Select
            id="client-session-seat"
            value={seatId}
            disabled={busy}
            onChange={setPickedSeatId}
            options={seats.map((seat) => ({ value: seat.seatId, label: `${seat.zoneName} · ${seat.seatName}` }))}
          />

          <SessionStartForm
            seatName={selectedSeat?.seatName ?? ''}
            zoneId={selectedSeat?.zoneId}
            currencyCode={currencyCode}
            disabled={busy}
            value={selection}
            onChange={setSelection}
            fixedClient={{
              playerAccountId: player.playerAccountId,
              name: player.name,
              phoneNumber: player.phoneNumber,
              balanceMinorUnits: player.balanceMinorUnits ?? null,
              debtMinorUnits: player.debtMinorUnits
            }}
            loadTariffs={loadTariffs}
            loadPackages={loadPackages}
            onValidityChange={(valid) => setFormValid(valid)}
            actions={
              <>
                {needsShift && <ShiftClosedNotice session={backend.session} messageKey="op.map.shiftClosed.text" />}
                {error !== null && <p role="alert">{error}</p>}

                <div className="critical-confirmation-actions">
                  <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
                  <Button
                    variant="primary"
                    disabled={busy || !formValid || selectedSeat === null || needsShift}
                    onClick={() => void start()}
                  >
                    {t('op.players.session.start')}
                  </Button>
                </div>
              </>
            }
          />
        </div>
      )}
    </Dialog>
  );
}
