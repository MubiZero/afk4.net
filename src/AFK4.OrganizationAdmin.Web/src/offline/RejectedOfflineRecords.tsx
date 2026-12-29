import { useState } from 'react';
import type { OfflineRejectedRecordDto } from '@afk4/contracts';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Button, Dialog, Money, useLoadable, useToast, Field } from '@afk4/ui/react';
import { projectOperatorError } from '../apiErrors';
import { PlatformApiError } from '../platformApi';
import { formatDateTime } from '../operatorHelpers';
import { PartialLoadFailure } from '../operatorPrimitives';

export interface RejectedRecordsClient {
  listRejected(branchId: string): Promise<OfflineRejectedRecordDto[]>;
  carryIntoOpenShift(branchId: string, recordId: string): Promise<{ status: string; code?: string | null }>;
  dismissRejected(branchId: string, recordId: string, reason: string): Promise<void>;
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
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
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
      if (result.status === 'duplicate') {
        toast.error(t('op.offline.rejected.handled'));
      } else if (result.status === 'rejected') {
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

  const dismiss = async (recordId: string) => {
    setBusy(true);
    try {
      await client.dismissRejected(branchId, recordId, reason.trim());
      toast.success(t('op.offline.rejected.dismissed'));
      setDismissing(null);
      loaded.retry();
    } catch (failure) {
      // Запись уже провели или убрали с другого места: говорим это и перечитываем список.
      if (failure instanceof PlatformApiError && failure.status === 409) {
        toast.error(t('op.offline.rejected.handled'));
        setDismissing(null);
        loaded.retry();
      } else {
        toast.error(projectOperatorError(failure, t).detail);
      }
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
            <span className="offline-rejected-actions">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setReason(''); setDismissing(row.id); }}>{t('op.offline.rejected.dismiss')}</Button>
              <Button size="sm" disabled={busy} onClick={() => void carry(row)}>{t('op.offline.rejected.apply')}</Button>
            </span>
          </li>
        ))}
      </ul>
      {dismissing !== null && (
        <Dialog title={t('op.offline.rejected.dismissTitle')} subtitle={t('op.offline.rejected.dismissHint')} onClose={() => setDismissing(null)} closeDisabled={busy}>
          <form className="cash-shift-form" onSubmit={(event) => { event.preventDefault(); void dismiss(dismissing); }}>
            <Field label={t('op.offline.rejected.reasonLabel')} htmlFor="offline-dismiss-reason">
              <input id="offline-dismiss-reason" autoFocus maxLength={200} value={reason} disabled={busy} onChange={(event) => setReason(event.currentTarget.value)} />
            </Field>
            <div className="critical-confirmation-actions">
              <Button disabled={busy} onClick={() => setDismissing(null)}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy || reason.trim() === ''}>{t('op.offline.rejected.dismiss')}</Button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
