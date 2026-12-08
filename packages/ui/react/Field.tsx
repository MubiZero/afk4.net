import type { ReactNode } from 'react';

// Поле формы: подпись сверху, контрол под ней, подсказка ниже. Вид задаёт kit.css («Поле ввода»),
// один и тот же у мастера, входа, форм Панели и Platform Control.
//
// Ошибка стоит у самого поля, а не общей полосой над формой: человек видит, что чинить, там, куда
// смотрит. Её id — `${htmlFor}-error`: контрол ссылается на него через aria-describedby.
export function fieldErrorId(htmlFor: string): string {
  return `${htmlFor}-error`;
}

export function Field({ label, htmlFor, hint, error, children }: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="ui-field">
      {label}
      {children}
      {error !== undefined ? <span id={fieldErrorId(htmlFor)} className="ui-field-error">{error}</span> : null}
      {hint !== undefined ? <span className="ui-field-hint">{hint}</span> : null}
    </label>
  );
}
