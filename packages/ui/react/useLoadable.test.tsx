import { describe, expect, it, mock } from 'bun:test';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLoadable } from './useLoadable';

describe('useLoadable', () => {
  it('отдаёт данные, когда запрос прошёл', async () => {
    const { result } = renderHook(() => useLoadable(() => Promise.resolve([1, 2])));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.status === 'ready' && result.current.data).toEqual([1, 2]);
  });

  it('кладёт отказ как есть или через проекцию приложения', async () => {
    const boom = new Error('boom');
    const raw = renderHook(() => useLoadable(() => Promise.reject(boom)));
    const projected = renderHook(() => useLoadable(() => Promise.reject(boom), [], { projectError: cause => `причина: ${(cause as Error).message}` }));

    await waitFor(() => expect(raw.result.current.status).toBe('error'));
    await waitFor(() => expect(projected.result.current.status).toBe('error'));
    expect(raw.result.current.status === 'error' && raw.result.current.error).toBe(boom);
    expect(projected.result.current.status === 'error' && projected.result.current.error).toBe('причина: boom');
  });

  it('запрос, упавший синхронно, становится отказом, а не обрушивает экран', async () => {
    const boom = new Error('нет клиента');
    const { result } = renderHook(() => useLoadable<number>(() => { throw boom; }));

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.status === 'error' && result.current.error).toBe(boom);
  });

  it('смена того, о чём спрашивали, загружает заново', async () => {
    const load = mock().mockResolvedValue(['ок']);
    const { rerender, result } = renderHook(({ id }: { id: string }) => useLoadable(() => load(id), [id]), { initialProps: { id: 'org-1' } });

    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ id: 'org-2' });

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load.mock.calls.map(call => call[0])).toEqual(['org-1', 'org-2']);
  });

  it('не спрашивает, пока спрашивать не о чем', async () => {
    const load = mock().mockResolvedValue(['ок']);
    const { rerender, result } = renderHook(({ enabled }: { enabled: boolean }) => useLoadable(load, [], { enabled }), { initialProps: { enabled: false } });

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(load).not.toHaveBeenCalled();
    expect(result.current.status).toBe('loading');

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  // Ответ на устаревший запрос не должен перебить свежий: медленный первый ответ, пришедший после
  // быстрого второго, оставил бы на экране данные не за то, о чём спросили последним.
  it('отбрасывает ответ на запрос, который успели заменить', async () => {
    const slow = Promise.withResolvers<string>();
    const load = mock((id: string) => (id === 'a' ? slow.promise : Promise.resolve('b-данные')));
    const { rerender, result } = renderHook(({ id }: { id: string }) => useLoadable(() => load(id), [id]), { initialProps: { id: 'a' } });

    rerender({ id: 'b' });
    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toBe('b-данные'));
    slow.resolve('a-данные');
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(result.current.status === 'ready' && result.current.data).toBe('b-данные');
  });

  it('передаёт запросу сигнал отмены и снимает его при уходе', async () => {
    let seen: AbortSignal | undefined;
    const { unmount } = renderHook(() => useLoadable((signal) => { seen = signal; return new Promise<string>(() => {}); }));

    await waitFor(() => expect(seen).toBeDefined());
    expect(seen?.aborted).toBe(false);
    unmount();
    expect(seen?.aborted).toBe(true);
  });

  // Дежурный экран держат открытым весь день. Фоновое обновление не должно подменять содержимое
  // ожиданием: мигающий раз в минуту скелетон сделал бы такой экран нечитаемым.
  it('фоновое обновление не стирает то, что уже на экране', async () => {
    const load = mock().mockResolvedValueOnce(['было']).mockResolvedValue(['стало']);
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const state = useLoadable(load, [], { refreshMs: 50 });
      seen.push(state.status);
      return state;
    });

    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toEqual(['стало']));

    expect(seen.slice(seen.indexOf('ready'))).not.toContain('loading');
  });

  // Под нагрузкой таймер копит срабатывания, и два обновления идут подряд раньше, чем React
  // выполнит эффект первого. Общий флаг «тихо» гасило первое — второе накрывало данные
  // скелетоном. Занятый поток воспроизводит это и на свободной машине.
  it('не мигает скелетоном, когда фоновые обновления идут подряд', async () => {
    const load = mock().mockResolvedValue(['данные']);
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const state = useLoadable(load, [], { refreshMs: 1 });
      seen.push(state.status);
      return state;
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    for (let round = 0; round < 150; round++) {
      const busyUntil = Date.now() + 2;
      while (Date.now() < busyUntil) { /* поток занят, срабатывания копятся */ }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(load.mock.calls.length).toBeGreaterThan(5);
    expect(seen.slice(seen.indexOf('ready'))).not.toContain('loading');
  });

  // Раздел зовёт retry() не только после ошибки, но и после собственного успешного действия
  // («Отметить оплаченным»). Подмена содержимого скелетоном на полсекунды читается как сбой.
  it('не стирает экран, когда повтор идёт поверх показанных данных', async () => {
    const load = mock().mockResolvedValueOnce(['было']).mockResolvedValue(['стало']);
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const state = useLoadable(load);
      seen.push(state.status);
      return state;
    });

    await waitFor(() => expect(result.current.status).toBe('ready'));
    const fromFirstAnswer = seen.length;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toEqual(['стало']));

    expect(seen.slice(fromFirstAnswer)).not.toContain('loading');
  });

  // Повтор после ошибки показывать нечем: там скелетон — единственный признак, что нажатие сработало.
  it('показывает ожидание, когда повторяют после отказа', async () => {
    const load = mock().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(['данные']);
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const state = useLoadable(load);
      seen.push(state.status);
      return state;
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    const fromError = seen.length;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(seen.slice(fromError)).toContain('loading');
  });

  // Отчёт за другой период: цифры стоят до прихода новых, а не заменяются заглушкой, но `refreshing`
  // говорит, что они уже не за выбранные даты.
  it('keepOnDepsChange: смена параметров не стирает показанное и отмечает обновление', async () => {
    const second = Promise.withResolvers<string>();
    const load = mock((id: string) => (id === 'a' ? Promise.resolve('за a') : second.promise));
    const seen: string[] = [];
    const { rerender, result } = renderHook(({ id }: { id: string }) => {
      const state = useLoadable(() => load(id), [id], { keepOnDepsChange: true });
      seen.push(state.status);
      return state;
    }, { initialProps: { id: 'a' } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const fromFirstAnswer = seen.length;

    rerender({ id: 'b' });
    await waitFor(() => expect(result.current.status === 'ready' && result.current.refreshing).toBe(true));
    expect(result.current.status === 'ready' && result.current.data).toBe('за a');
    second.resolve('за b');
    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toBe('за b'));

    expect(seen.slice(fromFirstAnswer)).not.toContain('loading');
    expect(result.current.status === 'ready' && result.current.refreshing).toBe(false);
  });

  it('keepOnDepsChange: отказ убирает цифры за прошлые параметры', async () => {
    const load = mock((id: string) => (id === 'a' ? Promise.resolve('за a') : Promise.reject(new Error('boom'))));
    const { rerender, result } = renderHook(({ id }: { id: string }) => useLoadable(() => load(id), [id], { keepOnDepsChange: true }), { initialProps: { id: 'a' } });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    rerender({ id: 'b' });

    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  // Счётчик «смена перечитана» тихо обновляет экран, а смена филиала ставит заглушку: данные
  // чужого филиала под новым адресом хуже пустого места.
  it('quietDeps: тихо при смене счётчика, с ожиданием при смене deps', async () => {
    const load = mock((branch: string, nonce: number) => Promise.resolve(`${branch}:${nonce}`));
    const seen: string[] = [];
    const { rerender, result } = renderHook(({ branch, nonce }: { branch: string; nonce: number }) => {
      const state = useLoadable(() => load(branch, nonce), [branch], { quietDeps: [nonce] });
      seen.push(state.status);
      return state;
    }, { initialProps: { branch: 'a', nonce: 0 } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const afterFirst = seen.length;

    rerender({ branch: 'a', nonce: 1 });
    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toBe('a:1'));
    expect(seen.slice(afterFirst)).not.toContain('loading');

    rerender({ branch: 'b', nonce: 1 });
    await waitFor(() => expect(result.current.status === 'ready' && result.current.data).toBe('b:1'));
    expect(seen.slice(afterFirst)).toContain('loading');
  });
});
