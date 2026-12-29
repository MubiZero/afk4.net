import { Undo2 } from 'lucide-react';
import { formatDuration } from '@afk4/formatting';
import { useI18n } from '@afk4/i18n';
import { Money } from '../operatorPrimitives';
import type { LedgerEntryView } from './playersModel';
import { Button } from '@afk4/ui/react';

export function LedgerRow({
  view,
  currencyCode,
  compact = false,
  canRefund = false,
  onRefund
}: {
  view: LedgerEntryView;
  currencyCode: string;
  compact?: boolean;
  canRefund?: boolean;
  onRefund?: () => void;
}) {
  const { t } = useI18n();
  const accountKey = `ledger.account.${view.accountType}` as Parameters<typeof t>[0];
  const minutes = view.quantitySeconds === 0 ? null : Math.abs(view.quantitySeconds) / 60;
  const detail = [t(accountKey), minutes === null ? '' : formatDuration(minutes, t, 'round'), view.description, view.reason].filter(Boolean).join(' · ');
  const showRefund = !compact && canRefund && !view.isReversal && view.refundableMinorUnits > 0 && Boolean(onRefund);
  return (
    <div className={`ui-ledger-row${compact ? ' ui-ledger-row--compact' : ''}`}>
      <span className="ui-ledger-time">{view.timeLabel}</span>
      <div className="ui-ledger-body">
        <span className="ui-ledger-title">
          {view.typeLabel}
          {view.isReversal && <em className="ui-ledger-reversal">{t('op.players.history.reversalBadge')}</em>}
        </span>
        {!compact && detail && <span className="ui-ledger-detail">{detail}</span>}
      </div>
      <div className="ui-ledger-aside">
        {view.amountMinorUnits !== 0 || minutes === null
          ? <Money minorUnits={view.amountMinorUnits} currencyCode={view.currencyCode || currencyCode} signed />
          : <span>{view.quantitySeconds < 0 ? '\u2212' : ''}{formatDuration(minutes, t, 'round')}</span>}
        {showRefund && (
          <Button variant="ghost" size="sm" className="ui-ledger-refund" onClick={onRefund}>
            <Undo2 size={13} aria-hidden="true" />
            {t('op.players.refund.rowBtn')}
          </Button>
        )}
      </div>
    </div>
  );
}
