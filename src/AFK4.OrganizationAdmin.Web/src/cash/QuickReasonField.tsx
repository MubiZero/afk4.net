import type { InputHTMLAttributes, ReactNode } from 'react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { Field, FilterChip } from '@afk4/ui/react';

/**
 * Причина денежного действия: частые одним нажатием, остальное словами. Поле пустое, пока человек не
 * выбрал или не написал, иначе в журнал уходит подставленная причина.
 */
export function QuickReasonField({ id, label, quick, value, disabled, onChange, inputProps, note }: {
  id: string;
  label: string;
  quick: readonly MessageKey[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  inputProps?: InputHTMLAttributes<HTMLInputElement>;
  note?: ReactNode;
}) {
  const { t } = useI18n();
  const reasons = quick.map((key) => t(key));
  return (
    <Field label={label} htmlFor={id}>
      <div className="cash-reason-chips" role="group" aria-label={t('op.cash.movement.quick')}>
        {reasons.map((reason) => (
          <FilterChip key={reason} label={reason} pressed={value === reason} disabled={disabled} onClick={() => onChange(reason)} />
        ))}
        {/* «Другое» само по себе ничего не говорит: оно очищает поле и зовёт написать. */}
        <FilterChip
          label={t('op.cash.movement.reason.other')}
          pressed={value !== '' && !reasons.includes(value)}
          disabled={disabled}
          onClick={() => {
            if (reasons.includes(value)) onChange('');
            document.getElementById(id)?.focus();
          }}
        />
      </div>
      <input
        {...inputProps}
        id={id}
        value={value}
        maxLength={200}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {note}
    </Field>
  );
}
