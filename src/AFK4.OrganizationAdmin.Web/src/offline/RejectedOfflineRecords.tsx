import { useState } from 'react';
import type { OfflineRejectedRecordDto } from '@afk4/contracts';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Button, Money, useLoadable, useToast } from '@afk4/ui/react';
import { projectOperatorError } from '../apiErrors';
import { formatDateTime } from '../operatorHelpers';
import { PartialLoadFailure } from '../operatorPrimitives';

export interface RejectedRecordsClient {
  listRejected(branchId: string): Promise<OfflineRejectedRecordDto[]>;
  carryIntoOpenShift(branchId: string, recordId: string): Promise<{ status: string; code?: string | null }>;
}

const KINDS: Record<string, MessageKey> = {
  sale: 'op.offline.rejected.sale',
  session_started: 'op.offline.rejected.sessionStarted',
  session_extended: 'op.offline.rejected.sessionExtended'
};

const REASONS: Record<string, MessageKey> = {
  offline_shift_closed: 'op.offline.rejected.reason.shiftClosed',
  offline_unknown_target: 'op.offline.rejected.reason.unknownTarget',
  offline_record_invalid: 'op.offline.rejected.reason.invalid',
  offline_not_allowed: 'op.offline.rejected.reason.notAllowed',
  offline_shift_already_open: 'op.offline.rejected.reason.alreadyOpen',
  offline_conflict: 'op.offline.rejected.reason.conflict'
};

/**
 * Деньги, взятые без связи, которые сервер не принял (смену закрыли с другого места и т. п.): что, когда,
 * сколько и почему, и «провести в текущую смену». Нет таких записей — нет и блока.
 */
export function RejectedOfflineRecords({
  client,
  branchId,
  shiftNonce = 0,
  onShiftChanged = () => {}
}: {
  client: RejectedRecordsClient;
  branchId: string;
  shiftNonce?: number;
  onShiftChanged?: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const loaded = useLoadable(
    async () => {
      const rows = await client.listRejected(branchId);
      return Array.isArray(rows) ? rows : [];
    },
    [branchId],
    { quietDeps: [shiftNonce], projectError: (failure) => projectOperatorError(failure, t) }
  );

  if (loaded.status === 'error') {
    return <PartialLoadFailure text={t('op.offline.rejected.loadFailed')} failure={loaded.error} onRetry={loaded.retry} />;
  }
  const rows = loaded.status === 'ready' ? loaded.data : [];
  if (rows.length === 0) return null;

  const carry = async (row: OfflineRejectedRecordDto) => {
    setBusy(true);
    try {
      const result = await client.carryIntoOpenShift(branchId, row.id);
      if (result.status === 'rejected') {
        // Отказ «смены нет» здесь значит: в клубе сейчас не открыта ни одна.
        toast.error(t(result.code === 'offline_shift_closed' ? 'op.offline.rejected.noShift' : REASONS[result.code ?? ''] ?? 'op.offline.rejected.reason.invalid'));
      } else {
        toast.success(t('op.offline.rejected.applied'));
        onShiftChanged();
      }
      loaded.retry();
    } catch (failure) {
      toast.error(projectOperatorError(failure, t).detail);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="offline-rejected" aria-label={t('op.offline.rejected.title', { count: rows.length })}>
      <h2>{t('op.offline.rejected.title', { count: rows.length })}</h2>
      <p className="offline-seat-hint">{t('op.offline.rejected.hint')}</p>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <span className="ui-num">{formatDateTime(row.occurredAtUtc)}</span>
            <span>{t(KINDS[row.kind] ?? 'op.offline.rejected.sale')}{row.description ? ` · ${row.description}` : ''}</span>
            <Money minorUnits={row.amountMinorUnits} currencyCode={row.currencyCode} />
            <span className="offline-seat-hint">{t(REASONS[row.code] ?? 'op.offline.rejected.reason.invalid')}</span>
            <Button size="sm" disabled={busy} onClick={() => void carry(row)}>{t('op.offline.rejected.apply')}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
