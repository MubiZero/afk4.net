import type { ReactNode } from 'react';

// Поле формы: подпись сверху, контрол под ней, подсказка ниже. Вид задаёт kit.css («Поле ввода»),
// один и тот же у мастера, входа, форм Панели и Platform Control.
//
// С `htmlFor` подпись — отдельный <label> над контролом, и доступное имя поля — только её текст.
// Подсказка и ошибка стоят рядом, а не внутри подписи: иначе экранный диктор читал бы их как
// часть названия поля. Без `htmlFor` подпись оборачивает контрол целиком, и связь даёт
// вложенность: так проще, когда контролу не нужен ни id, ни `aria-describedby`.
//
// Ошибка стоит у самого поля, а не общей полосой над формой: человек видит, что чинить, там, куда
// смотрит. Её id — `${htmlFor}-error`: контрол ссылается на него через aria-describedby.
export function fieldErrorId(htmlFor: string): string {
  return `${htmlFor}-error`;
}

export function Field({ label, htmlFor, hint, error, className, children }: {
  label: ReactNode;
  htmlFor?: string;
  /** Класс экрана рядом с `ui-field`: ширина или место в сетке, а не вид самого поля. */
  className?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  const notes = (
    <>
      {error !== undefined ? <span id={htmlFor === undefined ? undefined : fieldErrorId(htmlFor)} className="ui-field-error">{error}</span> : null}
      {hint !== undefined ? <span className="ui-field-hint">{hint}</span> : null}
    </>
  );
  const classes = className === undefined ? 'ui-field' : `ui-field ${className}`;
  if (htmlFor === undefined) {
    return (
      <label className={classes}>
        {label}
        {children}
        {notes}
      </label>
    );
  }
  return (
    <div className={classes}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {notes}
    </div>
  );
}
