import { useLayoutEffect, useRef } from 'react';

/**
 * Кладёт свежий ответ загрузки в редактируемую форму. Делается до отрисовки: форма не успевает
 * мигнуть значениями по умолчанию, пока `ready` уже стоит, а поля ещё пусты. Каждый новый ответ
 * (смена филиала, «Повторить») перезаписывает правки: форма всегда показывает то, что у сервера.
 */
export function useAdoptLoaded<T>(data: T | null, adopt: (data: T) => void): void {
  const adoptRef = useRef(adopt);
  adoptRef.current = adopt;
  useLayoutEffect(() => {
    if (data !== null) adoptRef.current(data);
  }, [data]);
}
