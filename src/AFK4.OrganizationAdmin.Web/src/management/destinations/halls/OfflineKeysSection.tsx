import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BranchOfflineLeaseKeyDto } from '@afk4/contracts';
import { useI18n } from '@afk4/i18n';
import { KeyRound } from 'lucide-react';
import { Button } from '@afk4/ui/react';
import { CriticalActionConfirmation, EmptyState, PartialLoadFailure, Skeleton } from '../../../operatorPrimitives';
import { projectOperatorError } from '../../../apiErrors';
import { createAuthenticatedOperatorClients } from '../../../operatorHelpers';
import type { Feedback, OperatorBackendContext } from '../../../operatorTypes';

type KeysState =
  | { status: 'loading' }
  | { status: 'ready'; keys: BranchOfflineLeaseKeyDto[] }
  | { status: 'failed'; error: unknown };

/**
 * Ключи ПК администраторов, которым агенты филиала верят офлайн-аренды (docs/roadmap/offline-front-desk.md).
 * Ключ регистрирует сама Панель на ПК стойки; управляющий видит их здесь и отзывает украденный или
 * потерянный: без отзыва тот, кто завладел ПК стойки, открывает ПК в зале без денег, пока нет интернета.
 */
export function OfflineKeysSection({
  backend,
  canManage,
  onFeedback
}: {
  backend: OperatorBackendContext | null;
  canManage: boolean;
  onFeedback: (feedback: Feedback) => void;
}) {
  const { t, formatDate } = useI18n();
  const [state, setState] = useState<KeysState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<BranchOfflineLeaseKeyDto | null>(null);
  const clients = useMemo(
    () => (backend === null ? null : createAuthenticatedOperatorClients(backend.config, backend.session)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session]
  );
  const branchId = backend?.branchId ?? null;

  const load = useCallback(async () => {
    if (clients === null || branchId === null || !canManage) return;
    try {
      setState({ status: 'ready', keys: await clients.offlineDesk.listKeys(branchId) });
    } catch (error) {
      setState({ status: 'failed', error });
    }
  }, [branchId, canManage, clients]);

  useEffect(() => { void load(); }, [load]);

  const revoke = async (key: BranchOfflineLeaseKeyDto) => {
    setRevokeTarget(null);
    if (clients === null || branchId === null) return;
    const label = t('op.management.halls.offlineKeys.revokeAction');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      await clients.offlineDesk.revokeKey(branchId, key.keyId);
      await load();
      onFeedback({ label, state: 'confirmed', result: t('op.result.keyRevoked') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  if (!canManage) return null;

  const failure = state.status === 'failed' ? projectOperatorError(state.error, t) : null;
  return (
    <section className="mgmt-drawer-section">
      <div className="mgmt-section-title">
        <span><KeyRound size={14} aria-hidden="true" /> {t('op.management.halls.offlineKeys.title')}</span>
      </div>
      <p className="mgmt-drawer-hint">{t('op.management.halls.offlineKeys.lead')}</p>
      {state.status === 'loading' && <Skeleton variant="text" lines={2} />}
      {failure !== null && (
        <PartialLoadFailure
          text={t('op.management.halls.offlineKeys.failed', { reason: failure.detail })}
          failure={failure}
          onRetry={() => void load()}
        />
      )}
      {state.status === 'ready' && state.keys.length === 0 && (
        <EmptyState
          inline
          className="mgmt-drawer-hint"
          title={t('op.management.halls.offlineKeys.empty')}
          next={{ kind: 'calm', hint: t('op.management.halls.offlineKeys.emptyHint') }}
        />
      )}
      {state.status === 'ready' && state.keys.length > 0 && (
        <ul>
          {state.keys.map((key) => (
            <li key={key.keyId} className="mgmt-zone-row">
              <span>
                <code>{key.keyId}</code>
                {' · '}
                {key.revokedAtUtc
                  ? t('op.management.halls.offlineKeys.revokedAt', { date: formatDate(key.revokedAtUtc) })
                  : t('op.management.halls.offlineKeys.activeSince', { date: formatDate(key.registeredAtUtc) })}
              </span>
              {!key.revokedAtUtc && (
                <Button size="sm" disabled={busy} onClick={() => setRevokeTarget(key)}>
                  {t('common.revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {revokeTarget !== null && (
        <CriticalActionConfirmation
          title={t('op.management.halls.offlineKeys.revokeTitle')}
          detail={revokeTarget.keyId}
          impact={t('op.management.halls.offlineKeys.revokeImpact')}
          confirmLabel={t('common.revoke')}
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => void revoke(revokeTarget)}
        />
      )}
    </section>
  );
}
