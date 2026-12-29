import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

/**
 * Ошибки формы стоят у самих полей, а не всплывашкой в углу: человек видит, что заполнить, там, куда
 * смотрит. Всплывашка остаётся для отказов сервера.
 *
 * `check` получает по строке на поле (пусто значит поле в порядке) и переводит фокус на первое
 * неверное. Ошибка уходит, как только поле начали править: для этого на форму вешается `formProps`.
 * `subject` — о чём форма (выбранная строка): сменился объект, его ошибок у нового нет.
 */
export function useFormErrors<Field extends string>(subject?: string | null) {
  const id = useId();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [seenSubject, setSeenSubject] = useState(subject);
  if (seenSubject !== subject) {
    setSeenSubject(subject);
    setErrors({});
  }
  const focusNext = useRef<Field | null>(null);

  useEffect(() => {
    const field = focusNext.current;
    if (field === null) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`[data-field="${field}"][aria-invalid="true"]`)?.focus();
  }, [errors]);

  const check = (rules: Partial<Record<Field, string | false | null>>): boolean => {
    const failed = (Object.entries(rules) as [Field, string | false | null][])
      .filter((entry): entry is [Field, string] => typeof entry[1] === 'string');
    focusNext.current = failed[0]?.[0] ?? null;
    setErrors(Object.fromEntries(failed) as Partial<Record<Field, string>>);
    return failed.length === 0;
  };

  return {
    errors,
    check,
    reset: () => setErrors({}),
    formProps: {
      noValidate: true,
      onInput: (event: FormEvent<HTMLElement>) => {
        const field = (event.target as HTMLElement).dataset.field as Field | undefined;
        if (field !== undefined && errors[field] !== undefined) {
          setErrors((current) => ({ ...current, [field]: undefined }));
        }
      }
    },
    fieldProps: (field: Field) => ({
      'data-field': field,
      'aria-invalid': errors[field] !== undefined ? true : undefined,
      'aria-describedby': errors[field] !== undefined ? `${id}-${field}` : undefined
    }),
    note: (field: Field) => errors[field] !== undefined
      ? <span id={`${id}-${field}`} className="ui-field-error" role="alert">{errors[field]}</span>
      : null
  };
}
