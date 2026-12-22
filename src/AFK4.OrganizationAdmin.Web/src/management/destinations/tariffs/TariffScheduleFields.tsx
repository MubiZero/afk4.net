import { useI18n } from '@afk4/i18n';
import { Button } from '@afk4/ui/react';

import {
  DAY_LABEL_KEYS,
  EVERY_DAY_MASK,
  isDaySelected,
  isOvernight,
  toggleDay,
  type TariffScheduleForm
} from './tariffSchedule';

/**
 * Часы тарифа в форме кабинета. Те же часы задают и пакету (<c>kind="package"</c>): у него нет дней
 * недели, а правило другое — пакет тратится только в свои часы (docs/product/decisions.md).
 *
 * Пустые часы означают «круглосуточно», а не «не заполнено»: клуб без дешёвого утра ничего здесь
 * не трогает и живёт как раньше. Переход через полночь не запрещается, а называется словами —
 * ночной тариф с 22:00 до 06:00 нужен клубу так же, как утренний, и молчаливое «конец раньше
 * начала» читалось бы как опечатка.
 */
export function TariffScheduleFields({
  value,
  disabled,
  kind = 'tariff',
  onChange
}: {
  value: TariffScheduleForm;
  disabled?: boolean;
  kind?: 'tariff' | 'package';
  onChange: (next: TariffScheduleForm) => void;
}) {
  const { t } = useI18n();
  const isPackage = kind === 'package';

  return (
    <fieldset className="mgmt-schedule-set">
      <legend>{isPackage ? t('op.management.tariffs.packageHours.legend') : t('op.management.tariffs.schedule.legend')}</legend>

      <div className="mgmt-form-grid">
        <label>{t('op.management.tariffs.schedule.from')}
          <input
            type="time"
            value={value.from}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, from: event.currentTarget.value })}
          />
        </label>
        <label>{t('op.management.tariffs.schedule.to')}
          <input
            type="time"
            value={value.to}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, to: event.currentTarget.value })}
          />
        </label>
      </div>

      <p className="mgmt-schedule-hint">
        {isOvernight(value)
          ? (isPackage ? t('op.management.tariffs.packageHours.overnightNote') : t('op.management.tariffs.schedule.overnightNote'))
          : t('op.management.tariffs.schedule.allDayHint')}
      </p>
      {/* Правило старта называется там, где задают часы: владелец, поставивший 08:00–16:00, иначе
          ждёт, что в 16:00 сессия оборвётся или подорожает, а она до конца идёт по этому тарифу.
          У пакета правило обратное: за концом окна его время не тратится. */}
      {value.from !== '' && value.to !== '' && (
        <p className="mgmt-schedule-hint">
          {isPackage ? t('op.management.tariffs.packageHours.ruleHint') : t('op.management.tariffs.schedule.startRuleHint')}
        </p>
      )}

      {!isPackage && (
        <>
          <div className="mgmt-day-toggles" role="group" aria-label={t('op.management.tariffs.schedule.days')}>
            {DAY_LABEL_KEYS.map((labelKey, index) => (
              <Button
                key={labelKey}
                size="sm"
                className={isDaySelected(value.daysMask, index) ? 'is-selected' : undefined}
                aria-pressed={isDaySelected(value.daysMask, index)}
                disabled={disabled}
                onClick={() => onChange({ ...value, daysMask: toggleDay(value.daysMask, index) })}
              >
                {t(labelKey)}
              </Button>
            ))}
          </div>

          <p className="mgmt-schedule-hint">
            {value.daysMask === EVERY_DAY_MASK
              ? t('op.management.tariffs.schedule.everyDay')
              : t('op.management.tariffs.schedule.daysHint')}
          </p>
        </>
      )}
    </fieldset>
  );
}
