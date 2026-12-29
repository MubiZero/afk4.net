import { useState } from 'react';
import type { JSX } from 'react';
import { Download } from 'lucide-react';
import { Button, DateRange, Select } from '@afk4/ui/react';
import { localDayEnd, localDayStart } from '@afk4/formatting';
import { auditActionOptions, auditTargetOptions, useI18n } from '@afk4/i18n';
import { presetRange, isoToDateInput, type RangePreset, type UtcRange } from './dateRange';

export interface AuditDraft {
  action: string;
  outcome: string;
  targetType: string;
}

const PRESETS: { preset: RangePreset; labelKey: 'common.today' | 'op.network.journal.range.7d' | 'op.network.journal.range.30d' }[] = [
  { preset: 'today', labelKey: 'common.today' },
  { preset: '7d', labelKey: 'op.network.journal.range.7d' },
  { preset: '30d', labelKey: 'op.network.journal.range.30d' }
];

// Того, что делает только платформа у себя, в журнале клуба не бывает.
const isClubAction = (code: string) => !/^(platform|identity\.platform_admin)\./.test(code);

export function OrgAuditFilters({ range, onRangeChange, onApply, onReset, onExport, exportDisabled }: {
  range: UtcRange;
  onRangeChange: (range: UtcRange) => void;
  onApply: (draft: AuditDraft) => void;
  onReset: () => void;
  onExport: () => void;
  exportDisabled: boolean;
}): JSX.Element {
  const { t } = useI18n();
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState('all');
  const [targetType, setTargetType] = useState('');

  function reset() {
    setAction('');
    setOutcome('all');
    setTargetType('');
    onReset();
  }

  return (
    <div className="network-journal-filters mgmt-form">
      <div className="mgmt-form-grid">
        <DateRange
          value={{ from: isoToDateInput(range.fromUtc), to: isoToDateInput(range.toUtc) }}
          onChange={(next) => onRangeChange({ fromUtc: localDayStart(next.from), toUtc: localDayEnd(next.to) })}
          fromLabel={t('op.network.journal.range.from')}
          toLabel={t('op.network.journal.range.to')}
        />
        <label>
          {t('common.action')}
          <Select value={action} onChange={setAction} options={[{ value: '', label: t('audit.filter.allActions') }, ...auditActionOptions(t, isClubAction)]} />
        </label>
        <label>
          {t('common.targetType')}
          <Select value={targetType} onChange={setTargetType} options={[{ value: '', label: t('audit.filter.allTargets') }, ...auditTargetOptions(t)]} />
        </label>
        <label>
          {t('op.network.journal.filter.outcome')}
          <Select
            value={outcome}
            onChange={setOutcome}
            options={[
              { value: 'all', label: t('common.all') },
              { value: 'Succeeded', label: t('op.network.journal.outcome.succeeded') },
              { value: 'Denied', label: t('op.network.journal.outcome.denied') }
            ]}
          />
        </label>
      </div>
      <div className="mgmt-form-actions">
        <div className="network-journal-presets">
          {PRESETS.map((p) => (
            <Button key={p.preset} onClick={() => onRangeChange(presetRange(p.preset, new Date()))}>
              {t(p.labelKey)}
            </Button>
          ))}
        </div>
        <Button variant="primary" onClick={() => onApply({ action, outcome, targetType })}>
          {t('op.network.journal.filter.apply')}
        </Button>
        <Button onClick={reset}>
          {t('op.network.journal.filter.reset')}
        </Button>
        <Button onClick={onExport} disabled={exportDisabled}>
          <Download size={14} aria-hidden="true" />
          {t('op.network.journal.export')}
        </Button>
      </div>
    </div>
  );
}
