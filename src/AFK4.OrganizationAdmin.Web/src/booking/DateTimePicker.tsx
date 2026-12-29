import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { activeLocaleTag, useI18n } from '@afk4/i18n';
import { Select } from '@afk4/ui/react';
import { formatDateParts, toDateTimeLocalValue } from '@afk4/formatting';

const MINUTE_STEPS = [0, 15, 30, 45];

const pad = (n: number) => String(n).padStart(2, '0');
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function parse(value: string): Date {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/**
 * Компактный выбор даты+времени вместо нативного datetime-local: дата стрелками ‹ › (как навигатор
 * дат вверху экрана), время — два дропдауна часы:минуты (Select, шаг минут 15 в тон таймлайну).
 */
export function DateTimePicker({
  value,
  disabled = false,
  ariaLabel,
  onChange
}: {
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const tag = activeLocaleTag();
  const selected = parse(value);
  // Таджикские месяцы — из общего форматтера: Intl браузера пишет их по-английски.
  const formatDay = (date: Date) => formatDateParts(date, tag, { day: 'numeric', month: 'long' });

  const hourOptions = useMemo(() => Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: pad(hour) })), []);
  // Минуты вне шага (бронь из приложения на 23:35) остаются в списке: подмена на соседний шаг
  // показывала бы не то время, что у брони.
  const minuteOptions = [...new Set([...MINUTE_STEPS, selected.getMinutes()])]
    .sort((a, b) => a - b)
    .map((minute) => ({ value: String(minute), label: pad(minute) }));

  function emit(next: Date) {
    onChange(toDateTimeLocalValue(next));
  }
  function shiftDay(delta: number) {
    emit(new Date(selected.getFullYear(), selected.getMonth(), selected.getDate() + delta, selected.getHours(), selected.getMinutes()));
  }
  function setHour(hour: number) {
    emit(new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(), hour, selected.getMinutes()));
  }
  function setMinute(minute: number) {
    emit(new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(), selected.getHours(), minute));
  }

  return (
    <div className="booking-dtp" aria-label={ariaLabel}>
      <div className="booking-dtp-date">
        <button type="button" aria-label={t('op.booking.dateNav.prev')} disabled={disabled} onClick={() => shiftDay(-1)}><ChevronLeft size={15} /></button>
        <strong>{capitalize(formatDay(selected))}</strong>
        <button type="button" aria-label={t('op.booking.dateNav.next')} disabled={disabled} onClick={() => shiftDay(1)}><ChevronRight size={15} /></button>
      </div>
      <div className="booking-dtp-time">
        <Select
          className="booking-dtp-select"
          aria-label={t('op.booking.dtp.hours')}
          value={String(selected.getHours())}
          options={hourOptions}
          disabled={disabled}
          onChange={(hour) => setHour(Number(hour))}
        />
        <span className="booking-dtp-colon" aria-hidden="true">:</span>
        <Select
          className="booking-dtp-select"
          aria-label={t('op.booking.dtp.minutes')}
          value={String(selected.getMinutes())}
          options={minuteOptions}
          disabled={disabled}
          onChange={(minute) => setMinute(Number(minute))}
        />
      </div>
    </div>
  );
}
