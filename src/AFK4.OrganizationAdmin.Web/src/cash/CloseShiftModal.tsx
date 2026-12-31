import { parseMoneyInput } from '@afk4/money';
import { useI18n } from '@afk4/i18n';
import { Lock } from 'lucide-react';
import { Button, Alert, Dialog, Field } from '@afk4/ui/react';
import { formatMoney } from '../operatorHelpers';
import { Money } from '../operatorPrimitives';

/**
 * Презентационная модалка закрытия смены со сверкой. Превью расхождения = факт − ожидается,
 * считается живо при валидном вводе (включая 0 — реально пустая касса валидна).
 * Критичное действие (tone="danger"). Реальный вызов — снаружи.
 *
 * Расхождение больше допуска филиала закрывающий подтверждает сам и пишет причину (решение владельца
 * 2026-12-29): её видит владелец. Спрашиваем здесь, до отправки, а не отказом после.
 */
export function CloseShiftModal({
  expectedCash,
  unpaidTips = null,
  counted,
  note,
  currencyCode,
  toleranceMinorUnits,
  signOffReason,
  signOffDemanded,
  onChangeCounted,
  onChangeNote,
  onChangeSignOffReason,
  onClose,
  onSubmit,
  busy
}: {
  expectedCash: { currencyCode: string; minorUnits: number } | null;
  /** Невыданные чаевые смены: закрыть можно, долг перед администратором остаётся и виден в кассе. */
  unpaidTips?: { minorUnits: number; name: string } | null;
  counted: string;
  note: string;
  currencyCode: string;
  /** Допуск филиала. null — пока не загружен: причину тогда не требуем, решает сервер. */
  toleranceMinorUnits: number | null;
  signOffReason: string;
  /// Сервер уже отказал «нужна причина расхождения» по этой смене.
  signOffDemanded: boolean;
  onChangeCounted: (value: string) => void;
  onChangeNote: (value: string) => void;
  onChangeSignOffReason: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const countedMinor = parseMoneyInput(counted);
  const difference =
    countedMinor === null || expectedCash === null
      ? null
      : { currencyCode, minorUnits: countedMinor - expectedCash.minorUnits };
  // Допуск филиала мог не подгрузиться (сеть моргнула) — тогда заранее причина не спрашивается.
  // Но если сервер уже её потребовал, поле обязано появиться: иначе кассир крутится
  // в кольце «отправил — отказ» и не может закрыть смену с реальной недостачей.
  const needsSignOff = signOffDemanded
    || (difference !== null && toleranceMinorUnits !== null && Math.abs(difference.minorUnits) > toleranceMinorUnits);
  const blocked = needsSignOff && signOffReason.trim() === '';

  return (
    <Dialog title={t('op.cash.close.title')} subtitle={t('op.cash.close.subtitle')} onClose={onClose} tone="danger" closeDisabled={busy}>
      <form
        className="cash-shift-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="cash-close-reconcile">
          <div><span>{t('op.cash.close.expected')}</span><strong>{expectedCash === null ? '—' : <Money minorUnits={expectedCash.minorUnits} currencyCode={currencyCode} />}</strong></div>
          <div className={difference && difference.minorUnits !== 0 ? 'attention' : undefined}>
            <span>{t('common.difference')}</span>
            <strong>{difference === null ? '—' : <Money minorUnits={difference.minorUnits} currencyCode={currencyCode} />}</strong>
          </div>
        </div>
        <Field label={t('op.cash.close.countedLabel')} htmlFor="close-shift-counted">
          <input
            id="close-shift-counted"
            autoFocus
            inputMode="decimal"
            value={counted}
            disabled={busy}
            onChange={(event) => onChangeCounted(event.currentTarget.value)}
          />
        </Field>
        <Field label={t('op.cash.close.noteLabel')} htmlFor="close-shift-note">
          <input
            id="close-shift-note"
            value={note}
            disabled={busy}
            onChange={(event) => onChangeNote(event.currentTarget.value)}
          />
        </Field>
        {needsSignOff && (
          <section className="cash-close-signoff">
            <Alert>
              {toleranceMinorUnits === null
                ? t('op.cash.close.signOffDemanded')
                : t('op.cash.close.signOffRequired', { tolerance: toleranceMinorUnits / 100 })}
            </Alert>
            <Field label={t('op.cash.close.signOffReasonLabel')} htmlFor="close-shift-signoff-reason">
              <input
                id="close-shift-signoff-reason"
                value={signOffReason}
                maxLength={500}
                disabled={busy}
                onChange={(event) => onChangeSignOffReason(event.currentTarget.value)}
              />
            </Field>
          </section>
        )}
        {unpaidTips ? (
          <Alert tone="warning">
            {t('op.cash.close.unpaidTips', {
              amount: formatMoney({ currencyCode, minorUnits: unpaidTips.minorUnits }, currencyCode),
              name: unpaidTips.name || t('op.cash.shift.operatorFallback')
            })}
          </Alert>
        ) : null}
        <p className="cash-close-impact">{t('op.cash.close.impact')}</p>
        {/* Закрытую смену не открыть заново — кнопка опасная, а не главная заливкой. */}
        <div className="critical-confirmation-actions">
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="danger" disabled={busy || blocked}>
            <Lock size={15} aria-hidden="true" />
            {t('op.cash.close.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
