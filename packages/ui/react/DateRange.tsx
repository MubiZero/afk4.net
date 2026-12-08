/** Период в днях: «2026-06-01» по обеим границам, как отдаёт и принимает `<input type="date">`. */
export interface DateRangeValue {
  from: string;
  to: string;
}

/**
 * Два поля даты «С» и «По» одним куском: подписи подставляет приложение. Рисует пару подписанных
 * полей без обёртки, а раскладку (строка фильтров, сетка формы) задаёт контейнер вокруг.
 *
 * Границы друг друга не проверяет: «с» позже «по» — вопрос формы, у которой есть своя ошибка и свой
 * предел периода. Перевод дней в границы для сервера — `utcDayStart` и `utcDayEnd` из @afk4/formatting.
 */
export function DateRange({ value, onChange, fromLabel, toLabel }: {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  fromLabel: string;
  toLabel: string;
}) {
  return (
    <>
      <label className="ui-field">
        <span>{fromLabel}</span>
        <input type="date" className="ui-input" value={value.from} onChange={(event) => onChange({ from: event.target.value, to: value.to })} />
      </label>
      <label className="ui-field">
        <span>{toLabel}</span>
        <input type="date" className="ui-input" value={value.to} onChange={(event) => onChange({ from: value.from, to: event.target.value })} />
      </label>
    </>
  );
}
