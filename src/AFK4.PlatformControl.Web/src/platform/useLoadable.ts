import { useCallback } from 'react';
import { retryCanHelp } from '@afk4/i18n';
import { useLoadable as useKitLoadable, type LoadableOptions as KitLoadableOptions } from '@afk4/ui/react';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';

export type Loadable<T> =
  | { status: 'loading'; retry: () => void }
  | { status: 'error'; message: string; canRetry: boolean; retry: () => void }
  | { status: 'ready'; data: T; refreshing: boolean; apply: (next: T) => void; retry: () => void };

export type LoadableOptions = Pick<KitLoadableOptions<never>, 'refreshMs'>;

/**
 * Загрузка данных раздела Platform Control: ожидание, причина отказа, повтор.
 *
 * Причина — главное, ради чего отказ проецируется здесь. Раньше каждый раздел клал в состояние
 * техническую английскую строку транспорта, а на экран выводил общее «Не удалось загрузить данные»:
 * сотрудник без права на биллинг, отключённый интернет и упавший сервер выглядели одинаково, хотя
 * первое чинится начальником, второе — проводом, а третье не чинится вовсе. Сервер присылает код,
 * `describeApiError` знает все коды — здесь они доезжают до глаз. Сама загрузка, тихий повтор и
 * опрос — общий `useLoadable` кита.
 */
export function useLoadable<T>(
  load: () => Promise<T>,
  deps: readonly unknown[] = [],
  options: LoadableOptions = {}
): Loadable<T> {
  const { t } = useI18n();
  // Проекция читается по ссылке внутри кита, поэтому смена языка не перезапускает запрос.
  const projectError = useCallback(
    (cause: unknown) => ({ message: describeApiError(cause, t), canRetry: retryCanHelp(cause) }),
    [t]
  );
  const state = useKitLoadable(load, deps, { ...options, projectError });
  if (state.status === 'error') return { status: 'error', message: state.error.message, canRetry: state.error.canRetry, retry: state.retry };
  return state;
}
