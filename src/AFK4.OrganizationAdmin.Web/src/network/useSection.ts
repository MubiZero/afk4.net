import { useLoadable } from '@afk4/ui/react';

// Одна секция экрана, которая грузится своим запросом. Экраны «Сети» собраны из независимых
// панелей (подписка и счета, состояние обновления и окно обслуживания), и одним ожиданием на
// все их грузить нельзя: отказ одной панели стирал бы соседнюю, которая уже пришла.
//
// Отказ хранится как есть: словами его называет экран (projectOperatorError), хуку переводчик
// не нужен.
export type Section<T> =
  | { status: 'loading' }
  | { status: 'error'; error: unknown; retry: () => void }
  // `apply` кладёт в секцию свежую запись, которую вернуло сохранение, — без повторной загрузки.
  | { status: 'ready'; data: T; retry: () => void; apply: (next: T) => void };

/**
 * `key` — то, от чего зависит сам запрос (организация, филиал): его смена загружает заново, как
 * и `retry()`. Пустой ключ значит «спрашивать пока не о чем» — секция остаётся в ожидании.
 */
export function useSection<T>(load: (signal: AbortSignal) => Promise<T>, key: string): Section<T> {
  const state = useLoadable(load, [key], { enabled: key !== '' });
  if (state.status === 'error') return { status: 'error', error: state.error, retry: state.retry };
  if (state.status === 'ready') return { status: 'ready', data: state.data, retry: state.retry, apply: state.apply };
  return { status: 'loading' };
}
