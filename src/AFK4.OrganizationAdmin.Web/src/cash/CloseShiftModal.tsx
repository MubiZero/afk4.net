import { parseMoneyInput } from '@afk4/money';
import { useI18n } from '@afk4/i18n';
import { Lock } from 'lucide-react';
import { Button, Select, Alert, Dialog, Field } from '@afk4/ui/react';
import { formatMoney } from '../operatorHelpers';
import { Money } from '../operatorPrimitives';

/**
 * Презентационная модалка закрытия смены со сверкой. Превью расхождения = факт − ожидается,
 * считается живо при валидном вводе (включая 0 — реально пустая касса валидна).
 * Критичное действие (tone="danger"). Реальный вызов — снаружи.
 *
 * Расхождение больше допуска филиала смену не закрывает: нужна подпись второго менеджера —
 * не того, кто смену открыл, и не того, кто закрывает (анти-фрод §5.7). Подписывающий вводит свой
 * ПИН-код: одного имени из списка мало. Владелец (или тот, кроме кого подписать некому) подписывает
 * сам, с причиной. Спросить всё это здесь,
 * до отправки, честнее, чем отказать после: раньше отправить подпись было нечем вовсе, и
 * смена с крупным расхождением не закрывалась никак.
 */
export function CloseShiftModal({
  expectedCash,
  unpaidTips = null,
  counted,
  note,
  currencyCode,
  toleranceMinorUnits,
  signOffCandidates,
  selfSigner = null,
  signOffStaffUserId,
  signOffReason,
  signOffPin,
  signOffDemanded,
  onChangeCounted,
  onChangeNote,
  onChangeSignOffStaffUserId,
  onChangeSignOffReason,
  onChangeSignOffPin,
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
  /** Допуск филиала. null — пока не загружен: подпись тогда не требуем, решает сервер. */
  toleranceMinorUnits: number | null;
  /** Кто может подписать: уже без открывшего смену и без текущего оператора. */
  signOffCandidates: { staffUserId: string; displayName: string }[];
  /// Сам закрывающий, если сервер разрешает ему подписать.
  selfSigner?: { staffUserId: string; displayName: string } | null;
  signOffStaffUserId: string;
  signOffReason: string;
  signOffPin: string;
  /// Сервер уже отказал «нужна подпись старшего» по этой смене.
  signOffDemanded: boolean;
  onChangeCounted: (value: string) => void;
  onChangeNote: (value: string) => void;
  onChangeSignOffStaffUserId: (value: string) => void;
  onChangeSignOffReason: (value: string) => void;
  onChangeSignOffPin: (value: string) => void;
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
  // Допуск филиала мог не подгрузиться (сеть моргнула) — тогда заранее подпись не спрашивается.
  // Но если сервер уже ответил «нужна подпись», поле обязано появиться: иначе кассир крутится
  // в кольце «отправил — отказ» и не может закрыть смену с реальной недостачей.
  const needsSignOff = signOffDemanded
    || (difference !== null && toleranceMinorUnits !== null && Math.abs(difference.minorUnits) > toleranceMinorUnits);
  const selfSigning = selfSigner !== null && signOffStaffUserId === selfSigner.staffUserId;
  const blocked = needsSignOff
    && (signOffStaffUserId === '' || signOffPin === '' || (selfSigning && signOffReason.trim() === ''));
  const signers = [
    ...signOffCandidates.map((candidate) => ({ value: candidate.staffUserId, label: candidate.displayName })),
    ...(selfSigner ? [{ value: selfSigner.staffUserId, label: t('op.cash.close.signOffSelf', { name: selfSigner.displayName }) }] : [])
  ];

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
                : t(selfSigning && signOffCandidates.length === 0 ? 'op.cash.close.signOffRequiredSelf' : 'op.cash.close.signOffRequired', { tolerance: toleranceMinorUnits / 100 })}
            </Alert>
            <Field label={t('op.cash.close.signOffLabel')} htmlFor="close-shift-signoff">
              <Select
                id="close-shift-signoff"
                value={signOffStaffUserId}
                disabled={busy}
                onChange={onChangeSignOffStaffUserId}
                options={[{ value: '', label: t('op.cash.close.signOffPlaceholder') }, ...signers]}
              />
              {toleranceMinorUnits !== null && signers.length === 0 && <span className="ui-field-hint">{t('op.cash.close.signOffNobody')}</span>}
            </Field>
            <Field label={t('op.cash.close.signOffReasonLabel')} htmlFor="close-shift-signoff-reason">
              <input
                id="close-shift-signoff-reason"
                value={signOffReason}
                maxLength={500}
                disabled={busy}
                onChange={(event) => onChangeSignOffReason(event.currentTarget.value)}
              />
            </Field>
            <Field label={t(selfSigning ? 'op.cash.close.signOffPinSelf' : 'op.cash.close.signOffPin')} htmlFor="close-shift-signoff-pin">
              {/* new-password: браузер не подставляет сюда ПИН-код вошедшего. */}
              <input
                id="close-shift-signoff-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={signOffPin}
                disabled={busy}
                onChange={(event) => onChangeSignOffPin(event.currentTarget.value)}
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
