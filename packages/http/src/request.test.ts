import { describe, expect, it } from 'bun:test';
import { ApiError, TransportErrorCodes } from './apiError';
import { fetchWithTimeout, request } from './request';

type Call = { url: string; init: RequestInit };

function server(...answers: Array<Response | Error | ((init: RequestInit) => Promise<Response>)>) {
  const calls: Call[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = answers.shift() ?? Response.json({});
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(init) : next;
  };
  return { calls, fetchImpl };
}

const hangs = (init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

describe('request', () => {
  it('JSON-тело, заголовок и разбор ответа', async () => {
    const { calls, fetchImpl } = server(Response.json({ ok: 1 }));

    const result = await request({ url: 'https://api.test/x', method: 'POST', body: { a: 1 }, fetchImpl });

    expect(result).toEqual({ ok: 1 });
    expect(calls[0].init.body).toBe('{"a":1}');
    expect(new Headers(calls[0].init.headers).get('Content-Type')).toBe('application/json');
  });

  it('FormData уходит как есть и без JSON-заголовка: границу частей ставит браузер', async () => {
    const { calls, fetchImpl } = server(Response.json({}));
    const form = new FormData();
    form.set('file', 'x');

    await request({ url: 'https://api.test/x', method: 'POST', body: form, headers: { 'Content-Type': 'application/json' }, fetchImpl });

    expect(calls[0].init.body).toBe(form);
    expect(new Headers(calls[0].init.headers).has('Content-Type')).toBe(false);
  });

  it('204 и пустое тело: null', async () => {
    const { fetchImpl } = server(new Response(null, { status: 204 }), new Response('', { status: 200 }));

    expect(await request({ url: 'https://api.test/x', fetchImpl })).toBeNull();
    expect(await request({ url: 'https://api.test/x', fetchImpl })).toBeNull();
  });

  it('nullStatuses: 404 «получить, если есть» не ошибка', async () => {
    const { fetchImpl } = server(new Response('', { status: 404 }));

    expect(await request({ url: 'https://api.test/x', nullStatuses: [404], fetchImpl })).toBeNull();
  });

  it('отказ: ApiError со статусом, кодом и телом', async () => {
    const { fetchImpl } = server(Response.json({ error: 'Seat is booked.', code: 'seat_booked' }, { status: 409 }));

    const error = await request({ url: 'https://api.test/x', fetchImpl }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('seat_booked');
    expect((error as ApiError).body).toContain('seat_booked');
  });

  it('сервер молчит дольше предела: статус 0, transport_timeout', async () => {
    const { fetchImpl } = server(hangs);

    const error = await request({ url: 'https://api.test/x', timeoutMs: 20, retries: 0, fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 0, code: TransportErrorCodes.Timeout });
  });

  it('нет сети: статус 0, transport_network, а не сырой TypeError', async () => {
    const { fetchImpl } = server(new TypeError('Failed to fetch'));

    const error = await request({ url: 'https://api.test/x', retries: 0, fetchImpl }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: TransportErrorCodes.Network });
  });

  it('предел накрывает и чтение тела', async () => {
    const stalled = new Response(new ReadableStream({ start() {} }), { status: 200 });
    const { fetchImpl } = server(stalled);

    const error = await request({ url: 'https://api.test/x', timeoutMs: 20, retries: 0, fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 0, code: TransportErrorCodes.Timeout });
  });

  it('отмена вызывающим пробрасывается как есть: это не сбой', async () => {
    const { fetchImpl } = server(hangs);
    const controller = new AbortController();

    const pending = request({ url: 'https://api.test/x', signal: controller.signal, fetchImpl }).catch((e: unknown) => e);
    controller.abort();

    const error = await pending;
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as Error).name).toBe('AbortError');
  });

  it('401 и обновление токена: повтор один, с новыми заголовками', async () => {
    const { calls, fetchImpl } = server(new Response('', { status: 401 }), Response.json({ ok: true }));
    let token = 'old';

    const result = await request({
      url: 'https://api.test/x',
      headers: () => ({ Authorization: `Bearer ${token}` }),
      renew: async () => {
        token = 'new';
        return { Authorization: 'Bearer new' };
      },
      fetchImpl
    });

    expect(result).toEqual({ ok: true });
    expect(calls.map((call) => new Headers(call.init.headers).get('Authorization'))).toEqual(['Bearer old', 'Bearer new']);
  });

  it('второй 401 после обновления: отказ, а не цикл', async () => {
    const { calls, fetchImpl } = server(new Response('', { status: 401 }), new Response('', { status: 401 }));

    const error = await request({ url: 'https://api.test/x', renew: async () => ({}), fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 401 });
    expect(calls).toHaveLength(2);
  });

  it('обновить нечем (null): 401 уходит наверх без повтора', async () => {
    const { calls, fetchImpl } = server(new Response('', { status: 401 }));

    const error = await request({ url: 'https://api.test/x', renew: async () => null, fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 401 });
    expect(calls).toHaveLength(1);
  });
});

describe('request: повторы GET', () => {
  const retry = { retryDelayMs: 1 };

  it('нет сети, потом ответ: GET повторяется и отдаёт результат', async () => {
    const { calls, fetchImpl } = server(new TypeError('Failed to fetch'), Response.json({ ok: 1 }));

    expect(await request<unknown>({ url: 'https://api.test/x', fetchImpl, ...retry })).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
  });

  it('502, 503, 504 и молчание сервера лечатся повтором', async () => {
    const { calls, fetchImpl } = server(
      new Response('', { status: 502 }),
      new Response('', { status: 503 }),
      hangs,
      Response.json({ ok: 1 })
    );

    expect(await request<unknown>({ url: 'https://api.test/x', retries: 3, timeoutMs: 20, fetchImpl, ...retry })).toEqual({ ok: 1 });
    expect(calls).toHaveLength(4);
  });

  it('попытки кончаются: наверх уходит последний сбой', async () => {
    const { calls, fetchImpl } = server(
      new Response('', { status: 503 }),
      new Response('', { status: 503 }),
      new Response('', { status: 504 }),
      Response.json({ ok: 1 })
    );

    const error = await request({ url: 'https://api.test/x', fetchImpl, ...retry }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 504 });
    expect(calls).toHaveLength(3);
  });

  it('400, 404, 409 и 500 не повторяются: повтор их не исправит', async () => {
    for (const status of [400, 404, 409, 500]) {
      const { calls, fetchImpl } = server(new Response('', { status }), Response.json({}));

      const error = await request({ url: 'https://api.test/x', fetchImpl, ...retry }).catch((e: unknown) => e);

      expect(error).toMatchObject({ status });
      expect(calls).toHaveLength(1);
    }
  });

  it('POST, PUT, PATCH и DELETE не повторяются никогда: запись могла дойти', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { calls, fetchImpl } = server(new Response('', { status: 503 }), new TypeError('x'), Response.json({}));

      const error = await request({ url: 'https://api.test/x', method, retries: 5, fetchImpl, ...retry }).catch((e: unknown) => e);

      expect(error).toMatchObject({ status: 503 });
      expect(calls).toHaveLength(1);
    }
  });

  it('отмена до сбоя: повторов нет, отмена пробрасывается как есть', async () => {
    const { calls, fetchImpl } = server(hangs, Response.json({}));
    const controller = new AbortController();

    const pending = request({ url: 'https://api.test/x', signal: controller.signal, fetchImpl, ...retry }).catch((e: unknown) => e);
    controller.abort();

    expect(((await pending) as Error).name).toBe('AbortError');
    expect(calls).toHaveLength(1);
  });

  it('отмена во время паузы между попытками обрывает ожидание', async () => {
    const { calls, fetchImpl } = server(new Response('', { status: 503 }), Response.json({}));
    const controller = new AbortController();

    const pending = request({ url: 'https://api.test/x', signal: controller.signal, fetchImpl, retryDelayMs: 60_000 }).catch((e: unknown) => e);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    const startedAt = Date.now();
    expect(((await pending) as Error).name).toBe('AbortError');
    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(calls).toHaveLength(1);
  });

  it('retries: 0 отключает повторы', async () => {
    const { calls, fetchImpl } = server(new Response('', { status: 503 }), Response.json({}));

    const error = await request({ url: 'https://api.test/x', retries: 0, fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 503 });
    expect(calls).toHaveLength(1);
  });
});

describe('fetchWithTimeout', () => {
  it('отдаёт ответ с любым статусом: статус нужен вызывающему', async () => {
    const { fetchImpl } = server(new Response('', { status: 500 }));

    expect((await fetchWithTimeout('https://api.test/x', {}, { fetchImpl })).status).toBe(500);
  });

  it('предел ожидания тот же', async () => {
    const { fetchImpl } = server(hangs);

    const error = await fetchWithTimeout('https://api.test/x', {}, { timeoutMs: 20, fetchImpl }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 0, code: TransportErrorCodes.Timeout });
  });
});
