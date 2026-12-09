import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
const originalFetch = globalThis.fetch;
import { PlatformApiClient, PlatformApiError } from './platformApi';
import { isOutcomeUnknown } from '@afk4/http';
import { clearSupportSession, writeSupportSession } from './support/supportSession';

describe('PlatformApiClient', () => {
  // Подвисшее соединение — обычное дело в клубе. Без предела экран кассы стоял на «Сохраняю…»
  // вечно; теперь запрос кончается ошибкой, а исход считается неизвестным — повтор уйдёт с тем же
  // ключом, и сервер не проведёт деньги второй раз.
  it('gives up on a silent server and marks the outcome as unknown', async () => {
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      getAccessToken: () => 'token',
      timeoutMs: 20,
      fetchImpl: (_input, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })
    });

    const failure = await api.post('wallet/top-ups', {}).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PlatformApiError);
    expect((failure as PlatformApiError).status).toBe(0);
    expect(isOutcomeUnknown(failure)).toBe(true);
  });

  // Предел — на весь обмен: сервер, начавший отвечать и замолчавший посреди тела, держал бы экран так же.
  it('gives up when the body stops arriving after the headers', async () => {
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      getAccessToken: () => 'token',
      timeoutMs: 20,
      fetchImpl: async (_input, init) => new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    });

    const failure = await api.get('branches/branch-1/settings').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PlatformApiError);
    expect((failure as PlatformApiError).status).toBe(0);
  });

  // Экран закрыли, пока GET ждал повтора после сбоя сети: повтор не уходит. Раньше он улетал по
  // таймеру уже без экрана, а в тестах попадал в чужую подмену fetch и ронял соседний тест.
  it('drops the pending retry once the screen that asked is gone', async () => {
    const screen = new AbortController();
    const fetchImpl = mock(async () => {
      queueMicrotask(() => screen.abort());
      throw new TypeError('network down');
    });
    const api = new PlatformApiClient({ baseUrl: 'https://api.test/', getAccessToken: () => 'token', fetchImpl, signal: screen.signal })
      .forOrganization('org-1');

    await expect(api.get('branches/b-1/sessions')).rejects.toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('builds organization-scoped URLs from domain-relative paths', async () => {
    let requestedUrl = '';
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      getAccessToken: () => 'token',
      fetchImpl: async (input) => {
        requestedUrl = String(input);
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }).forOrganization('0c04d6c0-bfa8-4e26-9263-fc0d307d0f08');

    await api.get('branches/branch-1/settings');

    expect(requestedUrl).toBe(
      'https://api.test/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/branch-1/settings'
    );
  });

  it('attaches the native access token and reads JSON responses', async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([input, init]);
      return jsonResponse({ branchName: 'AFK4 Dushanbe' });
    };
    const api = new PlatformApiClient({
      baseUrl: 'https://afk4.staging.mubi.dev/',
      getAccessToken: () => 'access-token',
      fetchImpl
    });

    await expect(api.get<{ branchName: string }>('/api/branches/branch-1/floor-map')).resolves.toEqual({
      branchName: 'AFK4 Dushanbe'
    });
    expect(calls[0][0]).toBe('https://afk4.staging.mubi.dev/api/branches/branch-1/floor-map');
    expect(calls[0][1]?.method).toBe('GET');
    const headers = calls[0][1]?.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer access-token');
    expect(headers.get('X-AFK4-Product')).toBe('organization-admin');
    expect(headers.get('X-AFK4-Compatibility-Epoch')).toBe('2');
    expect(headers.get('X-AFK4-Client-Version')).toBe('dev');
  });

  it('calls browser fetch through the global receiver when no override is provided', async () => {
    const fetchImpl = mock(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(jsonResponse({ ok: true }));
    });
    globalThis.fetch = fetchImpl as unknown as typeof fetch;

    try {
      const api = new PlatformApiClient({
        baseUrl: 'http://localhost:5074',
        getAccessToken: () => 'access-token'
      });

      await expect(api.get('/api/example')).resolves.toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('serializes JSON POST bodies', async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([input, init]);
      return jsonResponse({ ok: true });
    };
    const api = new PlatformApiClient({
      baseUrl: 'http://localhost:5074',
      getAccessToken: () => 'access-token',
      fetchImpl
    });

    await api.post('/api/example', { idempotencyKey: 'idem-1' });

    const init = calls[0][1];
    expect(init?.method).toBe('POST');
    expect((init?.headers as Headers).get('Content-Type')).toBe('application/json');
    expect(init?.body).toBe('{"idempotencyKey":"idem-1"}');
  });

  it('builds escaped query strings and reads CSV text', async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([input, init]);
      return textResponse('a,b');
    };
    const api = new PlatformApiClient({
      baseUrl: 'https://afk4.staging.mubi.dev/platform/',
      getAccessToken: () => 'access-token',
      fetchImpl
    });

    await expect(api.getText('/api/report.csv', {
      fromUtc: '2026-05-21T10:00:00.000Z',
      query: 'Amir K',
      skip: null
    })).resolves.toBe('a,b');

    expect(calls[0][0]).toBe(
      'https://afk4.staging.mubi.dev/api/report.csv?fromUtc=2026-05-21T10%3A00%3A00.000Z&query=Amir+K'
    );
  });

  it('returns null for optional 404 responses', async () => {
    const fetchImpl = mock(async () => new Response('', { status: 404, statusText: 'Not Found' }));
    const api = new PlatformApiClient({
      baseUrl: 'http://localhost:5074',
      getAccessToken: () => 'access-token',
      fetchImpl
    });

    await expect(api.getOptional('/api/branches/branch-1/shifts/current')).resolves.toBeNull();
  });

  it('projects failed responses into PlatformApiError', async () => {
    const fetchImpl = mock(async () => new Response('denied', { status: 403, statusText: 'Forbidden' }));
    const api = new PlatformApiClient({
      baseUrl: 'http://localhost:5074',
      getAccessToken: () => 'access-token',
      fetchImpl
    });

    await expect(api.get('/api/branches/branch-1/floor-map')).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      body: 'denied'
    } satisfies Partial<PlatformApiError>);
  });

  it('fails before network use when the native token is missing', async () => {
    const fetchImpl = mock();
    const api = new PlatformApiClient({
      baseUrl: 'http://localhost:5074',
      getAccessToken: () => null,
      fetchImpl
    });

    await expect(api.get('/api/branches/branch-1/floor-map')).rejects.toThrow('Operator access token is missing.');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('PlatformApiClient layout save support', () => {
  function clientWith(fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
    return new PlatformApiClient({ baseUrl: 'https://api.test/', getAccessToken: () => 'tok', fetchImpl });
  }

  it('postForm sends FormData without forcing a Content-Type header', async () => {
    let seen: Request | null = null;
    const client = clientWith(async (input, init) => {
      seen = new Request(input, init);
      return new Response(JSON.stringify({ mediaId: 'm1' }), { status: 200 });
    });
    const form = new FormData();
    form.append('file', new File(['x'], 'a.png', { type: 'image/png' }));

    const body = await client.postForm<{ mediaId: string }>('/x', form);

    expect(body.mediaId).toBe('m1');
    expect(seen!.method).toBe('POST');
    // We must not force 'application/json' — the runtime derives the multipart
    // boundary from the FormData body itself once we leave Content-Type unset.
    expect(seen!.headers.get('Content-Type')).toContain('multipart/form-data');
    expect(seen!.headers.get('Authorization')).toBe('Bearer tok');
  });

  it('put sends the JSON body', async () => {
    let seen: Request | null = null;
    const client = clientWith(async (input, init) => {
      seen = new Request(input, init);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const body = await client.put<{ ok: boolean }, { a: number }>('/x', { a: 1 });
    expect(body.ok).toBe(true);
    expect(seen!.method).toBe('PUT');
  });
});

describe('PlatformApiClient under a support session', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  function activateSupportSession() {
    writeSupportSession({
      sessionToken: 'support-token-1',
      organizationId: 'o1',
      organizationName: 'Клуб',
      reason: 'Смена не открывается',
      expiresAtUtc: '2099-01-01T00:00:00Z',
      writableAreas: [],
      branches: []
    });
  }

  it('sends the support grant header instead of Authorization, without a staff token', async () => {
    activateSupportSession();
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([input, init]);
      return jsonResponse({ ok: true });
    };
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      // No staff token available in support mode — must not be treated as an error.
      getAccessToken: () => null,
      fetchImpl
    });

    await expect(api.get('/api/branches/branch-1/floor-map')).resolves.toEqual({ ok: true });

    const headers = calls[0][1]?.headers as Headers;
    expect(headers.get('X-AFK4-Support-Access-Grant')).toBe('support-token-1');
    expect(headers.has('Authorization')).toBe(false);
  });

  it('sends the support grant header on multipart (postForm) requests too', async () => {
    activateSupportSession();
    let seen: Request | null = null;
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      seen = new Request(input, init);
      return new Response(JSON.stringify({ mediaId: 'm1' }), { status: 200 });
    };
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      getAccessToken: () => null,
      fetchImpl
    });
    const form = new FormData();
    form.append('file', new File(['x'], 'a.png', { type: 'image/png' }));

    await expect(api.postForm<{ mediaId: string }>('/x', form)).resolves.toEqual({ mediaId: 'm1' });

    expect(seen!.headers.get('X-AFK4-Support-Access-Grant')).toBe('support-token-1');
    expect(seen!.headers.has('Authorization')).toBe(false);
  });

  it('falls back to Authorization once the support session is cleared', async () => {
    activateSupportSession();
    clearSupportSession();
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([input, init]);
      return jsonResponse({ ok: true });
    };
    const api = new PlatformApiClient({
      baseUrl: 'https://api.test/',
      getAccessToken: () => 'staff-token',
      fetchImpl
    });

    await api.get('/api/branches/branch-1/floor-map');

    const headers = calls[0][1]?.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer staff-token');
    expect(headers.has('X-AFK4-Support-Access-Grant')).toBe(false);
  });
});

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json'
    }
  });
}

function textResponse(body: string) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv'
    }
  });
}
