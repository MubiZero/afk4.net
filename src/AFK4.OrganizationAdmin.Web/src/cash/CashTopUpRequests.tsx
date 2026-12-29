import { useRef, useState } from 'react';
import { TopUpMethodNames } from '@afk4/contracts';
import { useClubSuspended } from '../billing/clubStatus';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { useLoadable, usePolling } from '@afk4/ui/react';
import { displayPhone } from '@afk4/formatting';
import { formatMinorUnits, formatTime } from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { CriticalActionConfirmation, EmptyState, Money, PartialLoadFailure } from '../operatorPrimitives';
import type { Feedback } from '../operatorTypes';
import type { OperatorTopUpIntentDto } from '../operatorApiClients';
import { DeferredSkeleton, SkeletonControl, SkeletonLine } from '../LoadingSkeleton';
import { Button } from '@afk4/ui/react';

export interface TopUpQueueClient {
  listPending(branchId: string): Promise<OperatorTopUpIntentDto[]>;
  confirm(intentId: string): Promise<unknown>;
}

const METHOD_LABELS: Record<string, MessageKey> = {
  [TopUpMethodNames.Counter]: 'op.cash.topups.method.counter',
  [TopUpMethodNames.Dc]: 'op.cash.topups.method.dc',
  [TopUpMethodNames.Eskhata]: 'op.cash.topups.method.eskhata'
};

// Онлайн-оплату подтверждает банк своим колбэком. Кнопка «принять оплату» рядом с такой заявкой
// зачислила бы деньги, которых клуб не получил, — поэтому её там нет вовсе.
const BANK_CONFIRMED_METHODS = new Set<string>([TopUpMethodNames.Eskhata]);

// Хаб о заявках не сообщает, а игрок с деньгами стоит у стойки: очередь перечитывается сама.
export const TOP_UP_POLL_MS = 12_000;

/** Очередь заявок: читается, пока открыта «Касса», чтобы вкладка показывала, сколько ждут. */
export function useTopUpQueue(client: TopUpQueueClient | null, branchId: string, enabled: boolean, pollMs = TOP_UP_POLL_MS) {
  const { t } = useI18n();
  const shown = useRef<{ branchId: string; rows: OperatorTopUpIntentDto[] } | null>(null);
  const inFlight = useRef(0);
  const failed = useRef<{ branchId: string; error: ReturnType<typeof projectOperatorError> } | null>(null);
  const loaded = useLoadable(
    async (signal) => {
      inFlight.current += 1;
      try {
        const fresh = await client!.listPending(branchId);
        // Опоздавший ответ заменённого запроса не должен вернуть уже принятую заявку.
        if (signal.aborted) return fresh;
        // Уже показанные стоят на своих местах, новые встают в конец: кнопка не уезжает из-под пальца.
        const before = shown.current?.branchId === branchId ? shown.current.rows : [];
        const byId = new Map(fresh.map((row) => [row.paymentIntentId, row]));
        const kept = before.flatMap((row) => byId.get(row.paymentIntentId) ?? []);
        const keptIds = new Set(kept.map((row) => row.paymentIntentId));
        const rows = [...kept, ...fresh.filter((row) => !keptIds.has(row.paymentIntentId))];
        shown.current = { branchId, rows };
        return rows;
      } finally {
        inFlight.current -= 1;
      }
    },
    [client, branchId],
    { enabled: enabled && client !== null, projectError: (error) => projectOperatorError(error, t) }
  );
  // На плохой связи ответ идёт дольше паузы: новый опрос не обрывает тот, что ещё в пути.
  usePolling(() => { if (inFlight.current === 0) loaded.retry(); }, pollMs, enabled && client !== null);
  // Неудавшийся фоновый опрос не стирает уже прочитанную очередь.
  const last = shown.current?.branchId === branchId ? shown.current.rows : null;
  // Повтор по таймеру после отказа не прячет его причину под заглушку каждые 12 секунд.
  if (loaded.status === 'error') failed.current = { branchId, error: loaded.error };
  else if (loaded.status === 'ready') failed.current = null;
  return {
    rows: loaded.status === 'ready' ? loaded.data : last,
    failure: last === null && failed.current?.branchId === branchId ? failed.current.error : null,
    // Нажатие человека, наоборот, показывает, что идёт новая попытка.
    retry: () => { failed.current = null; loaded.retry(); },
    drop: (intentId: string) => {
      if (shown.current !== null) shown.current.rows = shown.current.rows.filter((row) => row.paymentIntentId !== intentId);
    }
  };
}

/**
 * Очередь заявок на пополнение: игрок просит из приложения, кассир видит здесь и принимает деньги.
 * До этого экрана заявку было видно только тому, кто знает её идентификатор.
 */
export function CashTopUpRequests({
  queue,
  client,
  currencyCode,
  onFeedback,
  onMoneyChanged
}: {
  queue: ReturnType<typeof useTopUpQueue>;
  client: TopUpQueueClient;
  currencyCode: string;
  onFeedback?: (feedback: Feedback) => void;
  onMoneyChanged?: () => void;
}) {
  const { t } = useI18n();
  const clubSuspended = useClubSuspended();

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [asking, setAsking] = useState<OperatorTopUpIntentDto | null>(null);
  const phoneOf = (intent: OperatorTopUpIntentDto) => intent.phoneNumber ? displayPhone(intent.phoneNumber) : null;
  // У нового игрока имени может не быть: тогда его зовут по номеру.
  const nameOf = (intent: OperatorTopUpIntentDto) => intent.displayName || phoneOf(intent) || '';
  const requests = queue.rows ?? [];

  const confirm = async (intent: OperatorTopUpIntentDto) => {
    setAsking(null);
    setConfirmingId(intent.paymentIntentId);
    try {
      await client.confirm(intent.paymentIntentId);
      onMoneyChanged?.();
      onFeedback?.({
        label: t('op.cash.topups.feedbackLabel'),
        state: 'confirmed',
        result: `${t('op.cash.topups.confirmed')} · ${nameOf(intent)}`
      });
      queue.drop(intent.paymentIntentId);
      queue.retry();
    } catch (error) {
      onFeedback?.({
        label: t('op.cash.topups.feedbackLabel'),
        state: 'failed',
        detail: projectOperatorError(error, t).detail
      });
    } finally {
      setConfirmingId(null);
    }
  };

  if (queue.failure !== null) {
    return (
      <section className="cash-ledger-failure">
        <PartialLoadFailure text={queue.failure.detail} failure={queue.failure} onRetry={queue.retry} />
      </section>
    );
  }
  if (queue.rows === null) return <DeferredSkeleton><TopUpQueueSkeleton /></DeferredSkeleton>;

  if (requests.length === 0) {
    return (
      <section className="cash-topups">
        <EmptyState title={t('op.cash.topups.empty')} next={{ kind: 'calm', hint: t('op.cash.topups.emptyHint') }} />
      </section>
    );
  }

  return (
    <section className="cash-topups" aria-label={t('op.cash.topups.listAria')}>
      {clubSuspended && <p className="ui-blocked-reason">{t('op.shell.club.blocked')}</p>}
      {/* Наличные и зачисление не откатить одним нажатием: сначала имя, номер и сумма. */}
      {asking && (
        <CriticalActionConfirmation
          title={t('op.cash.topups.askTitle')}
          detail={[asking.displayName, phoneOf(asking), formatMinorUnits(asking.amountMinorUnits, asking.currencyCode || currencyCode)].filter(Boolean).join(' · ')}
          impact={t('op.cash.topups.askImpact')}
          confirmLabel={t('op.cash.topups.askConfirm')}
          tone="warning"
          disabled={confirmingId !== null}
          onConfirm={() => void confirm(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
      {requests.map((intent) => {
        const bankConfirmed = BANK_CONFIRMED_METHODS.has(intent.method);
        const methodKey = METHOD_LABELS[intent.method];
        return (
          <article key={intent.paymentIntentId} className="ui-ledger-row cash-topup-row">
            <span className="ui-ledger-time">{formatTime(intent.createdAtUtc)}</span>
            <div className="ui-ledger-body">
              <span className="ui-ledger-title">{nameOf(intent)}</span>
              <span className="ui-ledger-detail">
                {intent.displayName && phoneOf(intent) ? `${phoneOf(intent)} · ` : ''}
                {intent.seatName ?? t('op.cash.topups.seatUnknown')}
                {' · '}
                {methodKey ? t(methodKey) : intent.method}
              </span>
            </div>
            <span className="ui-ledger-aside">
              <Money minorUnits={intent.amountMinorUnits} currencyCode={intent.currencyCode || currencyCode} />
            </span>
            {bankConfirmed ? (
              <span className="cash-topup-waiting" title={t('op.cash.topups.waitingBankHint')}>
                {t('op.cash.topups.waitingBank')}
              </span>
            ) : (
              <Button
                variant="primary"
                size="sm"
                className="cash-topup-confirm"
                disabled={clubSuspended || confirmingId !== null}
                onClick={() => setAsking(intent)}
              >
                {t('op.cash.topups.confirm')}
              </Button>
            )}
          </article>
        );
      })}
    </section>
  );
}

// Очередь заявок — теми же строками ленты: время, кто и откуда, сумма и кнопка приёма.
function TopUpQueueSkeleton() {
  return (
    <section className="cash-topups" data-skeleton="list" aria-hidden="true">
      {Array.from({ length: 3 }, (_, row) => (
        <article key={row} className="ui-ledger-row cash-topup-row">
          <span className="ui-ledger-time"><SkeletonLine width="3em" /></span>
          <div className="ui-ledger-body"><span className="ui-ledger-title"><SkeletonLine width="8em" /></span><span className="ui-ledger-detail"><SkeletonLine width="11em" /></span></div>
          <span className="ui-ledger-aside"><SkeletonLine width="4em" /></span>
          <SkeletonControl width="8rem" size="sm" />
        </article>
      ))}
    </section>
  );
}
