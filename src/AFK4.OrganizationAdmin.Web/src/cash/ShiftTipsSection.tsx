import { useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { useLoadable } from '@afk4/ui/react';
import type { ShiftTipsDto } from '@afk4/contracts';
import { useClubSuspended } from '../billing/clubStatus';
import { hasPermission, permissionNames } from '../operatorPermissions';
import { formatMoney, formatTime } from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { CriticalActionConfirmation, Money, PartialLoadFailure } from '../operatorPrimitives';
import type { OperatorAuthSession } from '../authClient';
import { Button } from '@afk4/ui/react';

interface TipsClient {
  forShift(shiftId: string, signal?: AbortSignal): Promise<ShiftTipsDto>;
  reverse(shiftId: string, ledgerEntryId: string): Promise<ShiftTipsDto>;
  payOut(shiftId: string): Promise<ShiftTipsDto>;
}

// Ответ не той формы (старый сервер без чаевых, прокси с заглушкой) — блока нет, а не упавший экран кассы.
function shaped(result: ShiftTipsDto | null | undefined): ShiftTipsDto | null {
  return result && Array.isArray(result.tips) && result.total ? result : null;
}

type Pending = { kind: 'reverse'; ledgerEntryId: string; amount: number } | { kind: 'payout'; amount: number };

/**
 * Чаевые за смену: сколько пришло с экранов ПК, кому, что уже выдано. Пока чаевых нет, блока нет
 * вовсе — у клуба, который их не включал, это вечный ноль. Имени игрока здесь нет: сумма и ПК.
 */
export function ShiftTipsSection({
  client,
  session,
  shiftId,
  currencyCode,
  shiftNonce = 0,
  onShiftChanged = () => {}
}: {
  // Клиента передаёт экран кассы — тот же, из которого он берёт смену; нет клиента — нет блока.
  client: TipsClient | null;
  session: OperatorAuthSession | null;
  shiftId: string;
  currencyCode: string;
  shiftNonce?: number;
  onShiftChanged?: () => void;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  // Приостановленному клубу сервер не проведёт ни выдачу, ни отмену.
  const clubSuspended = useClubSuspended();
  const [error, setError] = useState<string | null>(null);

  // Отказ списка чаевых — не повод трогать остальную смену, но и молчать нельзя: пропавший блок
  // читался как «чаевых нет», и кассир не узнавал, что где-то ждут невыданные деньги.
  const loaded = useLoadable(
    async (signal) => shaped(await client!.forShift(shiftId, signal)),
    [client, shiftId],
    { quietDeps: [shiftNonce], enabled: client !== null, projectError: (failure) => projectOperatorError(failure, t) }
  );
  const tips = loaded.status === 'ready' ? loaded.data : null;
  const loadFailure = loaded.status === 'error' ? loaded.error : null;

  if (client !== null && loadFailure !== null) {
    return (
      <PartialLoadFailure
        text={t('op.cash.tips.loadFailed', { detail: loadFailure.detail })}
        failure={loadFailure}
        onRetry={loaded.retry}
      />
    );
  }

  if (client === null || tips === null || tips.tips.length === 0) return null;

  const canReverse = hasPermission(session, permissionNames.manageTips);
  const canPayOut = hasPermission(session, permissionNames.manageShiftCash);
  const paidOut = tips.paidOut?.minorUnits ?? 0;
  const unpaid = Math.max(0, tips.total.minorUnits - paidOut);
  const money = (minorUnits: number) => formatMoney({ currencyCode: tips.total.currencyCode || currencyCode, minorUnits }, currencyCode);

  const run = async () => {
    if (pending === null) return;
    const action = pending;
    setPending(null);
    setBusy(true);
    setError(null);
    try {
      if (action.kind === 'reverse') {
        loaded.apply(shaped(await client.reverse(shiftId, action.ledgerEntryId)));
      } else {
        loaded.apply(shaped(await client.payOut(shiftId)));
        // Выдача — движение наличных: ожидаемая сумма в ящике и список движений должны обновиться.
        onShiftChanged();
      }
    } catch (failure) {
      setError(projectOperatorError(failure, t).detail);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cash-shift-movement-ledger cash-shift-tips" aria-label={t('op.cash.tips.title')}>
      <header>
        <h2>{t('op.cash.tips.title')}</h2>
        <strong><Money minorUnits={tips.total.minorUnits} currencyCode={tips.total.currencyCode || currencyCode} /></strong>
      </header>
      <p className="cash-shift-tips-lead">
        {t('op.cash.tips.lead', { name: tips.recipientName || t('op.cash.shift.operatorFallback') })}
      </p>
      <ul className="cash-shift-movements">
        {tips.tips.map((tip) => (
          <li key={tip.ledgerEntryId} className={tip.reversed ? 'reversed' : 'in'}>
            <span>{formatTime(tip.createdAtUtc)}</span>
            <strong>{tip.seatLabel ?? '—'}</strong>
            <em>{tip.reversed ? t('op.cash.tips.reversed') : ''}</em>
            <span>
              {canReverse && !tip.reversed ? (
                <Button
                  size="sm"
                  disabled={busy || clubSuspended}
                  onClick={() => setPending({ kind: 'reverse', ledgerEntryId: tip.ledgerEntryId, amount: tip.amount.minorUnits })}
                >
                  {t('op.cash.tips.reverse')}
                </Button>
              ) : null}
            </span>
            <b><Money minorUnits={tip.amount.minorUnits} currencyCode={tip.amount.currencyCode || currencyCode} /></b>
          </li>
        ))}
      </ul>
      <footer>
        <span>{paidOut > 0 ? t('op.cash.tips.paidOut', { amount: money(paidOut) }) : t('op.cash.tips.notPaidOut')}</span>
        {canPayOut && unpaid > 0 ? (
          <Button variant="primary" size="sm" disabled={busy || clubSuspended} onClick={() => setPending({ kind: 'payout', amount: unpaid })}>
            {t('op.cash.tips.payOut')} <Money minorUnits={unpaid} currencyCode={currencyCode} />
          </Button>
        ) : null}
      </footer>
      {clubSuspended && <p className="ui-blocked-reason">{t('op.shell.club.blocked')}</p>}
      {error && <p className="ui-inline-error" role="alert">{error}</p>}

      {pending?.kind === 'reverse' && (
        <CriticalActionConfirmation
          title={t('op.cash.tips.reverseTitle', { amount: money(pending.amount) })}
          detail={t('op.cash.tips.reverseDetail')}
          impact={t('op.cash.tips.reverseImpact')}
          confirmLabel={t('op.cash.tips.reverse')}
          onCancel={() => setPending(null)}
          onConfirm={() => void run()}
        />
      )}
      {pending?.kind === 'payout' && (
        <CriticalActionConfirmation
          tone="warning"
          title={t('op.cash.tips.payOutTitle', { amount: money(pending.amount), name: tips.recipientName || t('op.cash.shift.operatorFallback') })}
          detail={t('op.cash.tips.payOutDetail')}
          impact={t('op.cash.tips.payOutImpact')}
          confirmLabel={t('op.cash.tips.payOut')}
          onCancel={() => setPending(null)}
          onConfirm={() => void run()}
        />
      )}
    </section>
  );
}
