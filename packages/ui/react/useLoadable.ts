import { useCallback, useEffect, useRef, useState } from 'react';
import { usePolling } from './usePolling';

// `apply` кладёт в состояние свежую запись, которую вернуло сохранение, без повторной загрузки.
export type Loadable<T, E = unknown> =
  | { status: 'loading'; apply: (next: T) => void; retry: () => void }
  | { status: 'error'; error: E; apply: (next: T) => void; retry: () => void }
  | { status: 'ready'; data: T; refreshing: boolean; apply: (next: T) => void; retry: () => void };

export interface LoadableOptions<E> {
  /**
   * Как часто перечитывать данные самому, в миллисекундах. Для дежурных экранов: их держат
   * открытыми, и снимок часовой давности там опаснее пустого экрана. Фоновое обновление не
   * показывает ожидания и не стирает то, что уже на экране; скрытая вкладка не опрашивает.
   */
  refreshMs?: number;
  /**
   * Во что превратить отказ. У приложений свои словари причин («нет прав», «сервер не ответил»),
   * поэтому хук кладёт в состояние то, что вернёт проекция; без неё отказ лежит как есть.
   */
  projectError?: (cause: unknown) => E;
  /**
   * Смена `deps` поверх уже показанных данных идёт тихо: данные стоят до прихода новых. Для
   * отчёта за другой период, где заглушка вместо всего экрана хуже слегка устаревших цифр.
   * Без флага смена `deps` ставит ожидание, а тихо идут только `retry()` и `refreshMs`.
   */
  keepOnDepsChange?: boolean;
  /**
   * Что перезагружает тихо, не трогая `deps`: счётчик «смена перечитана», собственное действие
   * человека («Внести», «Принять оплату»). Смена `deps` (филиал) по-прежнему ставит ожидание:
   * чужие данные под новым адресом хуже заглушки. Тихо — только поверх уже показанного.
   */
  quietDeps?: readonly unknown[];
  /** `false`: спрашивать пока не о чем (нет организации, филиала), состояние остаётся «loading». */
  enabled?: boolean;
}

type State<T, E> = { status: 'loading' } | { status: 'error'; error: E } | { status: 'ready'; data: T };

/**
 * Загрузка данных раздела: ожидание, причина отказа, повтор.
 *
 * `deps` — то, от чего зависит сам запрос (организация, период): их смена загружает заново, как и
 * `retry()`. Повтор поверх показанных данных идёт тихо: раздел зовёт `retry()` и после собственного
 * успешного действия, и подмена содержимого скелетоном на полсекунды читается как сбой. Скелетон
 * остаётся там, где показывать нечего: первая загрузка и повтор после ошибки. Ответ на запрос,
 * который успели заменить, отбрасывается, а сам запрос получает сигнал отмены.
 */
export function useLoadable<T, E = unknown>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[] = [],
  options: LoadableOptions<E> = {}
): Loadable<T, E> {
  const { refreshMs, projectError, keepOnDepsChange = false, quietDeps = [], enabled = true } = options;
  const [tick, setTick] = useState(0);
  // Какие перезапуски идут тихо — отметка у каждого своя. Общий флаг гасило первое же
  // обновление: когда два срабатывания таймера шли подряд раньше эффекта (занятый поток,
  // проснувшаяся вкладка), второе видело флаг уже снятым и накрывало данные скелетоном.
  const lastTick = useRef(0);
  const quietTicks = useRef(new Set<number>());
  const nextTick = useCallback((quiet: boolean) => {
    const next = ++lastTick.current;
    if (quiet) quietTicks.current.add(next);
    setTick(next);
  }, []);
  const [state, setState] = useState<State<T, E>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const statusRef = useRef(state.status);
  statusRef.current = state.status;
  const retry = useCallback(() => nextTick(statusRef.current === 'ready'), [nextTick]);
  const apply = useCallback((next: T) => setState({ status: 'ready', data: next }), []);
  // Запрос пересобирается на каждой отрисовке вместе с замыканием на клиента и параметры, но
  // перезапускать его из-за этого нельзя: иначе раздел грузился бы бесконечно.
  const loadRef = useRef(load);
  loadRef.current = load;
  const projectRef = useRef(projectError);
  projectRef.current = projectError;

  const lastDeps = useRef(deps);
  usePolling(() => nextTick(true), refreshMs ?? 0, refreshMs !== undefined && enabled);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const sameDeps = lastDeps.current.length === deps.length && deps.every((dep, index) => Object.is(dep, lastDeps.current[index]));
    lastDeps.current = deps;
    const quiet = quietTicks.current.has(tick) || (statusRef.current === 'ready' && (keepOnDepsChange || sameDeps));
    // Отметки до этого перезапуска уже не нужны: React мог свести несколько в одну отрисовку.
    for (const past of quietTicks.current) if (past <= tick) quietTicks.current.delete(past);
    if (quiet) {
      setRefreshing(true);
    } else {
      setState({ status: 'loading' });
    }
    // Запрос, упавший ещё до возврата промиса (клиента нет, нечего вызвать), — такой же отказ.
    let request: Promise<T>;
    try {
      request = loadRef.current(controller.signal);
    } catch (cause) {
      request = Promise.reject(cause);
    }
    request
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ status: 'ready', data });
        setRefreshing(false);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: 'error', error: (projectRef.current ? projectRef.current(cause) : cause) as E });
        setRefreshing(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, enabled, ...deps, ...quietDeps]);

  if (state.status === 'ready') return { status: 'ready', data: state.data, refreshing, apply, retry };
  if (state.status === 'error') return { status: 'error', error: state.error, apply, retry };
  return { status: 'loading', apply, retry };
}
