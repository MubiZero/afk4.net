import { useState } from 'react';
import { Eye, LogOut, RefreshCw, Unlock } from 'lucide-react';
import { Button, Spinner, Alert, Field } from '@afk4/ui/react';
import { useI18n } from '@afk4/i18n';
import { AuthFrame } from './AuthFrame';
import { parseMoneyInput } from '@afk4/money';
import { usePrefillStartingCash, type LastClosedShiftReader } from './cash/useLastClosingCash';
import type { OperatorBackendContext } from './operatorTypes';
import type { PostAuthShiftGateController } from './usePostAuthShiftGate';

export function PostAuthShiftGate({
  controller,
  backend = null,
  lastClosedShift,
  organizationId,
  currencyCode,
  onSignOut
}: {
  controller: PostAuthShiftGateController;
  /** Откуда взять остаток прошлой смены для «Старта наличных»; нет — поле начинается с нуля. */
  backend?: OperatorBackendContext | null;
  lastClosedShift?: LastClosedShiftReader;
  organizationId: string;
  currencyCode: string;
  onSignOut: () => void;
}) {
  const { t } = useI18n();
  const [startingCash, setStartingCash] = useState('0');
  // Пусто, а не «Утренняя смена»: подстановка врала в любое время суток, а комментарий необязателен.
  const [openingNote, setOpeningNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const checking = controller.status === 'checking';
  const opening = controller.status === 'opening';
  const checkFailed = controller.status === 'failed' && controller.failureKind === 'check';
  const showForm = controller.status === 'required'
    || opening
    || (controller.status === 'failed' && controller.failureKind === 'open');

  usePrefillStartingCash(backend, showForm, setStartingCash, lastClosedShift);

  const submit = () => {
    if (opening) return;
    const minorUnits = parseMoneyInput(startingCash);
    if (minorUnits === null) {
      setLocalError(t('op.shiftGate.cashInvalid'));
      return;
    }

    setLocalError(null);
    void controller.openShift({
      organizationId,
      startingCash: { currencyCode, minorUnits },
      openingNote: openingNote.trim()
    });
  };

  return (
    <AuthFrame>
      <section className="auth-panel shift-gate-panel" aria-busy={checking || opening}>
        <header className="auth-panel-head">
          <Unlock className="shift-gate-mark" size={36} aria-hidden="true" />
          <h1>{t('op.shiftGate.title')}</h1>
          <p>{t('op.shiftGate.subtitle')}</p>
        </header>

        {checking && (
          <div className="shift-gate-loading" role="status">
            <Spinner size={20} />
            <span>{t('op.shiftGate.checking')}</span>
          </div>
        )}

        {checkFailed && (
          <>
            <Alert icon>{controller.error}</Alert>
            <Button variant="primary" block onClick={controller.retry}>
              <RefreshCw size={16} aria-hidden="true" />
              <span>{t('op.shiftGate.retry')}</span>
            </Button>
          </>
        )}

        {showForm && (
          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Field label={t('op.cash.open.startingCashLabel')}>
              <input
                inputMode="decimal"
                value={startingCash}
                disabled={opening}
                onChange={(event) => setStartingCash(event.currentTarget.value)}
              />
            </Field>
            <Field label={t('op.cash.open.noteLabel')}>
              <input
                value={openingNote}
                disabled={opening}
                onChange={(event) => setOpeningNote(event.currentTarget.value)}
              />
            </Field>
            {(localError ?? controller.error) && (
              <Alert icon>{localError ?? controller.error}</Alert>
            )}
            <Button type="submit" variant="primary" block busy={opening}>
              {opening ? null : <Unlock size={16} aria-hidden="true" />}
              <span>{t('op.cash.open.submit')}</span>
            </Button>
          </form>
        )}

        {controller.canBrowseWithoutShift && (showForm || checkFailed) && !opening && (
          <div className="shift-gate-browse">
            <Button variant="secondary" block onClick={controller.browseWithoutShift}>
              <Eye size={16} aria-hidden="true" />
              <span>{t('op.shiftGate.browse')}</span>
            </Button>
            <p>{t('op.shiftGate.browseHint')}</p>
          </div>
        )}

        <button type="button" className="shift-gate-signout" onClick={onSignOut}>
          <LogOut size={15} aria-hidden="true" />
          <span>{t('op.shiftGate.signOut')}</span>
        </button>
      </section>
    </AuthFrame>
  );
}
