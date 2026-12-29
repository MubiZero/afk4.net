import { useId, type ComponentProps } from 'react';
import { formatLocal, formatPhoneInput, isForeignPhone, PHONE_PREFIX } from '@afk4/formatting';
import { Field } from './Field';

// Поле телефона: код страны пришит слева, остальное — маска «93 738 00 70». Один на вход Панели,
// вход и сброс пароля в мастере, приглашение сотрудника и вход игрока: маска и вид правятся здесь.
//
// `onChange` отдаёт уже отформатированный локальный номер; в `value` годится и сырой ввод.
// `hint` — что не так с номером; он показан, только когда номер не годится, поэтому он же
// помечает поле неверным и привязывается к нему как описание.
export interface PhoneFieldProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode' | 'className'> {
  label: string;
  value: string;
  onChange: (formatted: string) => void;
  hint?: string | null;
  /** Принимать номера других стран: с «+» они не режутся, и пришитый код убирается. */
  allowForeign?: boolean;
}

export function PhoneField({ label, value, onChange, hint, allowForeign, id, 'aria-describedby': describedBy, ...inputProps }: PhoneFieldProps) {
  const format = allowForeign ? formatPhoneInput : formatLocal;
  const foreign = allowForeign && isForeignPhone(value);
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = `${inputId}-hint`;
  const invalid = hint !== undefined && hint !== null;
  return (
    <Field label={label} htmlFor={inputId}>
      <div className="ui-phone-field">
        {foreign ? null : <span className="ui-phone-prefix" aria-hidden="true">{PHONE_PREFIX}</span>}
        <input
          autoComplete="tel"
          spellCheck={false}
          placeholder="93 738 00 70"
          {...inputProps}
          id={inputId}
          className="ui-phone-input"
          type="tel"
          inputMode="tel"
          value={format(value)}
          onChange={(event) => onChange(format(event.target.value))}
          aria-invalid={invalid}
          aria-describedby={invalid ? hintId : describedBy}
        />
      </div>
      {invalid ? <span id={hintId} className="ui-field-hint">{hint}</span> : null}
    </Field>
  );
}
