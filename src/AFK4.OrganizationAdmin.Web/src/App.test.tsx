import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, mock, spyOn, type Mock } from 'bun:test';
import { chooseOption } from '@afk4/ui/react/testing';
import type { HostBridgeMessageEvent } from './hostBridge';
import { playersSnapshotCache } from './players/playersSnapshot';

// Рельс сжат в разделы: часть экранов теперь живёт во вкладках слитых разделов (Касса/Отчёты/
// Управление), а не отдельными кнопками. Этот хелпер открывает нужный экран по его подписи:
// одиночные — клик по кнопке рельса; вкладочные — сперва открыть раздел, затем вкладку (клик
// по вкладке скоупим внутри полоски раздела, чтобы не задеть одноимённые внутренние вкладки экранов).
const TAB_SECTION: Record<string, string> = {
  'Продажи': 'Касса', 'Смена': 'Касса', 'Кассовые операции': 'Касса', 'Чеки': 'Касса', 'Согласования': 'Касса',
  'Сводка': 'Отчёты', 'Смены и касса': 'Отчёты', 'Выручка': 'Отчёты',
  'Настройки': 'Управление', 'Платежи и лояльность': 'Управление', 'Новости': 'Управление', 'Логи': 'Управление'
};

// Касса: три дела наверху и вторая строка внутри. Старое имя вкладки → [дело, подпись второй строки].
const CASH_PATH: Record<string, [string, string]> = {
  'Продажи': ['Продажа', 'Товары'], 'Пополнения': ['Продажа', 'Пополнения'],
  'Смена': ['Смена', 'Итоги смены'], 'Кассовые операции': ['Смена', 'Движение наличных'],
  'Чеки': ['Чеки', 'Все чеки'], 'Согласования': ['Чеки', 'Согласования']
};

function gotoWorkspace(label: string) {
  const rail = within(screen.getByRole('navigation', { name: 'Рабочие места' }));
  const cash = CASH_PATH[label];
  if (cash) {
    fireEvent.click(rail.getByTitle('Касса'));
    const top = screen.queryByRole('tablist', { name: 'Касса' });
    if (top) {
      const groupTab = within(top).queryByRole('tab', { name: cash[0] });
      if (groupTab) fireEvent.click(groupTab);
    }
    const sub = screen.queryByRole('tablist', { name: cash[0] });
    if (sub) fireEvent.click(within(sub).getByRole('tab', { name: cash[1] }));
    return;
  }
  const section = TAB_SECTION[label];
  if (!section) {
    fireEvent.click(rail.getByTitle(label));
    return;
  }
  fireEvent.click(rail.getByTitle(section));
  // Если в разделе доступна лишь одна вкладка, полоски вкладок нет — раздел уже открыт на ней.
  const strip = screen.queryByRole('tablist', { name: section });
  if (strip) {
    fireEvent.click(within(strip).getByRole('tab', { name: label }));
  }
}

const realtimeMock = {
  clients: [] as Array<{
    onConnectionStateChanged?: (state: string) => void;
    onDeviceStatusChanged: (status: unknown) => void;
    onDeviceCommandResult?: (result: unknown) => void;
    onSessionLifecycleChanged?: (change: unknown) => void;
  }>
};

// bun's mock.module is NOT hoisted above static imports the way Vitest hoists its
// mocks, so the mock must be registered before the component under test is imported.
const actualRealtime = await import('./operatorRealtime');
mock.module('./operatorRealtime', () => ({
  ...actualRealtime,
  createOperatorRealtimeClient: mock((options: {
    onConnectionStateChanged?: (state: string) => void;
    onDeviceStatusChanged: (status: unknown) => void;
    onDeviceCommandResult?: (result: unknown) => void;
  }) => ({
    start: mock(async () => {
      realtimeMock.clients.push(options);
      options.onConnectionStateChanged?.('connected');
    }),
    stop: mock(async () => options.onConnectionStateChanged?.('disconnected'))
  }))
}));

const { App } = await import('./App');

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const originalFetch = globalThis.fetch;
let fetchMock: Mock<FetchLike>;

// Аутентификация теперь идёт по HTTP (StaffAuthApi), не через нативный мост — по умолчанию
// mockPlatformFetch отвечает на refresh той же сессией, что лежит в sessionStorage (эхо, как
// будто "ничего не поменялось"). installSessionBridge переключает это на конкретный ответ
// (другой набор прав) или на 401 для тестов, которым нужен другой сценарий silent-refresh.
type AuthRefreshOverride =
  | { kind: 'session'; session: Record<string, unknown> }
  | { kind: 'reject' }
  | { kind: 'reject-server-error' };
let authRefreshOverride: AuthRefreshOverride | null = null;

describe('App', () => {
  beforeEach(() => {
    realtimeMock.clients.length = 0;
    authRefreshOverride = null;
    fetchMock = mock(mockPlatformFetch) as unknown as Mock<FetchLike>;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    // Снимок клиентов — module-level кэш (переживает размонтирование раздела внутри сессии
    // приложения), но между тестами branchId один и тот же — без сброса выбор клиента одного
    // теста «протекает» в следующий (isolation-баг, не связан с текущей задачей).
    playersSnapshotCache.clear();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    delete window.chrome;
    delete window.__AFK4_ORGANIZATION_ADMIN_CONFIG__;
    localStorage.clear();
    sessionStorage.clear();
    mock.restore();
  });

  it('opens on the floor map operator workspace after native session restore', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    expect(await screen.findByTitle(/Смена открыта/)).toBeInTheDocument();
    expect(await screen.findByText('Cashier One')).toBeInTheDocument();
    expect(screen.queryByText(/Касса:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Смена #24/)).not.toBeInTheDocument();
    expect(screen.queryByText(/неоплаченных чека/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lease fresh|No route|Device unassigned|Postpaid|режим разработки/)).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Рабочие места' })).toBeInTheDocument();
    expect(screen.getByLabelText('ПК зала')).toBeInTheDocument();
    expect(screen.getAllByText('Сессии').length).toBeGreaterThan(0);
    // Панель выбранного места — одна главная кнопка по его положению, команды ПК — в «Ещё»,
    // статус ПК — строкой внизу (дизайн-проход 29.09).
    expect(screen.getByRole('button', { name: 'Ещё действия' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Завершить (и|сессию)/ })).toBeInTheDocument();
    expect(screen.getByText(/^(за|раз)блокирован$/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /15 мин/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Свернуть' })).toBeInTheDocument();
    // Имя оператора из восстановленной сессии живёт в меню аккаунта (рейл показывает ярлык «Аккаунт»).
    fireEvent.click(screen.getByRole('button', { name: 'Мой аккаунт' }));
    expect(screen.getByText(/Администратор смены/)).toBeInTheDocument();
  });

  it('renders the authoritative system status footer', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'webview2',
      shellMode: 'vite-dist',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS',
      appVersion: '2.45.1',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2'
    };
    installSessionBridge(createSession({
      displayName: 'Иванов И.И.',
      roleNames: ['operator']
    }));

    const { container } = render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });
    const footer = container.querySelector('.signals-strip');
    expect(footer).not.toBeNull();

    // Зал доезжает вторым ответом, а не вместе с заголовком: синхронная проверка сразу после
    // заголовка выигрывала гонку только на незагруженной машине, а под нагрузкой краснела —
    // и краснела в чужом PR.
    expect(await within(footer as HTMLElement).findByText('AFK4 Dushanbe · зал A')).toBeInTheDocument();
    expect(within(footer as HTMLElement).getByText('Иванов И.И.')).toBeInTheDocument();
    expect(within(footer as HTMLElement).getByText('Администратор')).toBeInTheDocument();
    expect(within(footer as HTMLElement).getByText('2.45.1')).toBeInTheDocument();
    expect(within(footer as HTMLElement).queryByText(/Касса:/)).toBeNull();
  });

  // Отказ в праве на карту (бухгалтер) это не обрыв связи: в строке состояния «Офлайн» тут было бы неправдой.
  it('отказ в карте зала не выдаёт себя за потерю связи, а молчащий сервер выдаёт', async () => {
    installSessionBridge();
    let answer = 403;
    fetchMock.mockImplementation((input, init) => new URL(String(input)).pathname.endsWith('/floor-map')
      ? Promise.resolve(new Response('{}', { status: answer }))
      : mockPlatformFetch(input, init));

    for (const [status, offline] of [[403, false], [503, true]] as const) {
      answer = status;
      const { container, unmount } = render(<App />);
      await screen.findByRole('alert');
      const footer = container.querySelector('.signals-strip') as HTMLElement;
      expect(within(footer).queryByText('Офлайн') !== null).toBe(offline);
      unmount();
    }
  });

  it('exposes native window drag, maximize, and resize commands', async () => {
    const bridge = installSessionBridge();
    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();

    const topCommand = container.querySelector('.top-command');
    expect(topCommand).not.toBeNull();
    fireEvent.doubleClick(topCommand!);
    expect(bridge.requests).toContain('window:maximize');

    const resizeHandle = container.querySelector('.window-resize-handle.bottom-right');
    expect(resizeHandle).not.toBeNull();
    fireEvent.mouseDown(resizeHandle!, { button: 0 });
    expect(bridge.requests).toContain('window:resize');
  });

  it('shows the unified PC status block and runs lock from the side-panel controls', async () => {
    installSessionBridge();
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/devices/11111111-1111-1111-1111-111111111111')) {
        return Promise.resolve(jsonResponse(createDeviceDetail({
          deviceId: '11111111-1111-1111-1111-111111111111',
          machineName: 'PC-01',
          agentVersion: '0.4',
          shellVersion: '0.4'
        })));
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();

    // Команды ПК — в «Ещё» панели выбранного места; статус ПК — строкой внизу, не кнопкой.
    expect(screen.queryByRole('button', { name: /^Статус$/ })).not.toBeInTheDocument();
    expect(await screen.findByText(/^(за|раз)блокирован$/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ещё действия' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Блокировать' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/devices/11111111-1111-1111-1111-111111111111/commands') &&
      init?.method === 'POST' &&
      String(init.body).includes('"type":"lock"') &&
      // Ключ нажатия: повтор после обрыва связи сервер узнает и не запрёт ПК второй раз.
      String(init.body).includes('"idempotencyKey":"device-lock-'))).toBe(true));
  });

  it('filters the floor map across status filters', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Свободно/ }));

    expect(await screen.findByRole('heading', { name: 'PC-02' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /PC-01/ })).not.toBeInTheDocument();
    // The «План» view is parked for now — neither it nor «Таблица» is offered on the map workspace.
    expect(screen.queryByRole('button', { name: 'План' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Таблица' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Сессии/ }));
    expect(await screen.findByRole('button', { name: /PC-01/ })).toBeInTheDocument();
  });

  it('uses the host currency in money surfaces', async () => {
    installSessionBridge();
    const sessionId = '22222222-2222-2222-2222-222222222222';
    fetchMock.mockImplementation((input, init) => {
      if (String(input).includes(`/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/${sessionId}/checkout/quote`)) {
        return Promise.resolve(jsonResponse({
          sessionId,
          timeCharge: { currencyCode: 'USD', minorUnits: 1500 },
          posTotal: { currencyCode: 'USD', minorUnits: 0 },
          grandTotal: { currencyCode: 'USD', minorUnits: 1500 },
          billableSeconds: 900,
          playerAccountId: null,
          walletBalance: null
        }));
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    // Money surfaces (the checkout breakdown) render amounts in the configured host currency.
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Завершить (и|сессию)/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Завершить и принять оплату' });
    await within(dialog).findByText('К оплате');
    expect(within(dialog).getAllByText(/\$/).length).toBeGreaterThan(0);
  });

  it('signs in over HTTP before showing operator workspaces', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'browser-dev',
      shellMode: 'vite-dev',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2'
    };
    installSessionBridge(null);

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    expect(screen.getByText('Войдите, чтобы открыть смену и управлять залом.')).toBeInTheDocument();
    // Сначала номер (местная часть после +992), потом шесть клеток ПИН-кода — шестая цифра входит сама.
    fireEvent.change(screen.getByLabelText(/номер телефона/i), { target: { value: '937380070' } });
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
    fireEvent.change(await screen.findByLabelText('Введите ПИН-код'), { target: { value: '246813' } });

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    // Вход живёт в sessionStorage (staffSessionStore). В приложении Панели на ПК стойки его копия
    // с ограниченным сроком лежит ещё и в localStorage: перезапуск без интернета не должен останавливать
    // стойку (решение владельца 10.12.2026). Других следов входа в localStorage нет.
    const sessionishKeys = Object.keys(localStorage).filter((key) =>
      /token|session|auth|connection|credential|remembered/i.test(key)
    );
    expect(sessionishKeys).toEqual(['afk4.staff.remembered']);
    expect(sessionStorage.getItem('afk4.staff.session')).toContain('"organizationId"');
  });

  it('requires an open shift after native session restore before loading operator workspaces', async () => {
    installSessionBridge();
    let shiftOpened = false;
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/shifts/current')) {
        return shiftOpened
          ? Promise.resolve(jsonResponse(createCurrentShift()))
          : Promise.resolve(new Response(null, { status: 404 }));
      }
      if (pathname.endsWith('/shifts/open') && init?.method === 'POST') {
        shiftOpened = true;
        return Promise.resolve(jsonResponse(createCurrentShift()));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Откройте смену' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Рабочие места' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('ПК зала')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/floor-map'))).toBe(false);

    fireEvent.change(await screen.findByLabelText('Старт наличных'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть смену' }));

    expect(await screen.findByRole('navigation', { name: 'Рабочие места' })).toBeInTheDocument();
    expect(await screen.findByLabelText('ПК зала')).toBeInTheDocument();
    expect(shiftOpened).toBe(true);
  });

  it('requires an open shift after interactive sign-in', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'browser-dev',
      shellMode: 'vite-dev',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2'
    };
    installSessionBridge(null);
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/shifts/current')) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);
    fireEvent.change(await screen.findByLabelText(/номер телефона/i), { target: { value: '937380070' } });
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
    fireEvent.change(await screen.findByLabelText('Введите ПИН-код'), { target: { value: '246813' } });

    expect(await screen.findByRole('heading', { name: 'Откройте смену' })).toBeInTheDocument();
    expect(screen.queryByLabelText('ПК зала')).not.toBeInTheDocument();
  });

  it('skips the shift gate for staff without shifts.open', async () => {
    installSessionBridge(
      createSession({ permissions: ['organization.floor_map.view'] }),
      createSession({ permissions: ['organization.floor_map.view'] })
    );

    render(<App />);

    expect(await screen.findByLabelText('ПК зала')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Откройте смену' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/shifts/current'))).toBe(false);
    expect(screen.queryByTitle('Касса')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Управление')).not.toBeInTheDocument();
  });

  it('signs in by login or email after switching off the phone-first mode', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'browser-dev',
      shellMode: 'vite-dev',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2'
    };
    installSessionBridge(null);

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    // The fallback path (login/email) lives behind a quiet switch, not on the default screen.
    expect(screen.queryByLabelText(/логин или email/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вход по логину или почте' }));
    fireEvent.change(screen.getByLabelText(/логин или email/i), { target: { value: 'cashier' } });
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
    fireEvent.change(await screen.findByLabelText('Введите ПИН-код'), { target: { value: '246813' } });

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
  });

  it('opens the forgot-password screen from the sign-in link', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'browser-dev',
      shellMode: 'vite-dev',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2'
    };
    installSessionBridge(null);

    render(<App />);

    // «Забыли ПИН-код?» живёт на шаге ПИН-кода и открывает восстановление сразу по набранному номеру.
    fireEvent.change(await screen.findByLabelText(/номер телефона/i), { target: { value: '937380070' } });
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Забыли ПИН-код?' }));
    expect(await screen.findByDisplayValue('93 738 00 70')).toBeInTheDocument();
  });

  it('clears the restored session when the silent refresh is rejected', async () => {
    installSessionBridge(createSession(EXPIRED_ACCESS_TOKEN), createSession(), {
      failedRequests: {
        'auth:refresh': 'Platform API returned 401 Unauthorized:'
      },
      loadConnection: buildStoredConnection()
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    await waitFor(() => expect(sessionStorage.getItem('afk4.staff.session')).toBeNull());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/floor-map'))).toBe(false);
  });

  // Транзиентный сбой (сеть/5xx) — не честный 401: вход не отозван, а только не продлён. Раньше Панель
  // уходила на экран входа, и стойка без интернета вставала (приёмка 10.12.2026). Теперь остаёмся внутри.
  it('stays signed in when the silent refresh fails transiently (non-401)', async () => {
    installSessionBridge(createSession(EXPIRED_ACCESS_TOKEN), createSession(), {
      authRefreshServerError: true,
      loadConnection: buildStoredConnection()
    });

    render(<App />);

    // Снимка зала в тесте нет, поэтому дальше гейта смены не пустят (путь со снимком: usePostAuthShiftGate.test),
    // но сотрудник остаётся внутри и может повторить, а не вводит пароль заново.
    expect(await screen.findByRole('button', { name: 'Проверить снова' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Вход администратора' })).toBeNull();
    expect(sessionStorage.getItem('afk4.staff.session')).not.toBeNull();
  });

  // IMP-3: до этого фикстура createSession() всегда хардкодила прошлый accessTokenExpiresAtUtc,
  // так что silent-refresh срабатывал на восстановлении в КАЖДОМ тесте — ветка "токен ещё не
  // истёк, refresh не нужен" не имела ни одного покрывающего теста.
  it('does not call silent refresh when the restored access token has not expired', async () => {
    installSessionBridge(createSession({ accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z' }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/refresh'))).toBe(false);
  });

  it('shows the sign-in screen without error when no session is stored (no native-bridge auth dependency)', async () => {
    seedStoredOperatorConnection();
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'webview2',
      shellMode: 'vite-dist',
      platformBaseUrl: 'https://afk4.staging.mubi.dev/',
      currencyCode: 'TJS'
    };

    render(<App />);

    // No window.chrome bridge installed at all — auth restore reads sessionStorage directly and
    // finds nothing, so the sign-in screen renders cleanly with no "bridge unavailable" alert.
    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the connection resolution screen when operator config has no organisation and no stored connection', async () => {
    installSessionBridge(null);

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    expect(screen.getByLabelText('Ключ клуба')).toBeInTheDocument();
    expect(screen.getByLabelText('Ключ филиала')).toBeInTheDocument();
    expect(screen.queryByText(/Connect to your club|Club key|Branch key|Setup code|Continue/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Вход администратора' })).not.toBeInTheDocument();
  });

  // CRIT-1: an owner opening the production browser build (no WebView2 host, nothing injected,
  // empty localStorage) must land on the sign-in form, not a kiosk-pairing screen — the browser
  // runtime never carries org/branch in config by design (server resolves the club by login), so
  // the connection-resolution gate must not apply to it at all.
  it('goes straight to sign-in in the browser runtime, skipping connection resolution entirely', async () => {
    window.__AFK4_ORGANIZATION_ADMIN_CONFIG__ = {
      runtime: 'browser',
      shellMode: 'web',
      platformBaseUrl: 'http://localhost:5074/',
      currencyCode: 'TJS'
    };

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Подключение клуба' })).not.toBeInTheDocument();
  });

  it('skips the connection resolution screen when the native bridge returns a stored connection', async () => {
    installSessionBridge(null, null, { loadConnection: buildStoredConnection() });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Подключение клуба' })).not.toBeInTheDocument();
  });

  it('persists the resolved active connection via the native bridge and proceeds to the sign-in screen', async () => {
    const bridge = installSessionBridge(null);
    fetchMock.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/operator-connections/resolve') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({
          organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
          organizationSlug: 'afk4-dushanbe',
          organizationName: 'AFK4 Dushanbe',
          organizationStatus: 'active',
          organizationStatusReason: null,
          branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
          branchSlug: 'central',
          branchName: 'Central',
          branchCity: 'Dushanbe',
          source: 'slug'
        }));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ключ клуба'), { target: { value: 'afk4-dushanbe' } });
    fireEvent.change(screen.getByLabelText('Ключ филиала'), { target: { value: 'central' } });
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

    expect(await screen.findByRole('heading', { name: 'Вход администратора' })).toBeInTheDocument();
    expect(localStorage.getItem('afk4.organization-admin.connection')).toBeNull();
    expect(bridge.connectionSaves.length).toBe(1);
    expect(bridge.connectionSaves[0].organizationId).toBe('0c04d6c0-bfa8-4e26-9263-fc0d307d0f08');
    expect(bridge.connectionSaves[0].branchId).toBe('acfc0212-967f-4d84-94be-9003387b09c2');
    expect(bridge.connectionSaves[0].branchSlug).toBe('central');
  });

  it('shows operator-facing connection errors without backend copy', async () => {
    installSessionBridge(null);
    fetchMock.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/operator-connections/resolve') && init?.method === 'POST') {
        return Promise.resolve(new Response(
          JSON.stringify({ error: 'Setup code is no longer usable.', code: 'setup_code_not_usable' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        ));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Код подключения' }));
    fireEvent.change(screen.getByLabelText('Код подключения'), { target: { value: 'expired-code' } });
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Код подключения больше не действует.');
    expect(alert).not.toHaveTextContent(/Setup code|Failed to resolve|operator connection|HTTP/);
  });

  // Даже когда сервер причину не назвал, английская фраза из ответа на экран не попадает: это
  // первое, что видит человек, и «OrganizationSlug must contain only lowercase letters…»
  // читается как поломка программы.
  it('не показывает английский текст сервера, если отказ остался без имени', async () => {
    installSessionBridge(null);
    fetchMock.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/operator-connections/resolve') && init?.method === 'POST') {
        return Promise.resolve(new Response(
          JSON.stringify({ error: 'OrganizationSlug must contain only lowercase letters, digits, and single hyphens.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        ));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ключ клуба'), { target: { value: 'Клуб' } });
    fireEvent.change(screen.getByLabelText('Ключ филиала'), { target: { value: 'Главный' } });
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось подключить Панель AFK4.NET к клубу.');
    expect(alert).not.toHaveTextContent(/OrganizationSlug|lowercase/);
  });

  it('shows blocked-state copy and does not persist the connection when the resolved organization is suspended', async () => {
    const bridge = installSessionBridge(null);
    fetchMock.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/operator-connections/resolve') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({
          organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
          organizationSlug: 'afk4-dushanbe',
          organizationName: 'AFK4 Dushanbe',
          organizationStatus: 'suspended',
          organizationStatusReason: 'Не оплачена подписка за май.',
          branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
          branchSlug: 'central',
          branchName: 'Central',
          branchCity: 'Dushanbe',
          source: 'slug'
        }));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ключ клуба'), { target: { value: 'afk4-dushanbe' } });
    fireEvent.change(screen.getByLabelText('Ключ филиала'), { target: { value: 'central' } });
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

    expect(await screen.findByRole('heading', { name: 'Подписка приостановлена' })).toBeInTheDocument();
    expect(screen.getByText('Не оплачена подписка за май.')).toBeInTheDocument();
    expect(localStorage.getItem('afk4.organization-admin.connection')).toBeNull();
    expect(bridge.connectionSaves.length).toBe(0);
    expect(bridge.requests).toContain('connection:clearConnection');

    fireEvent.click(screen.getByRole('button', { name: 'Сменить подключение' }));
    expect(await screen.findByRole('heading', { name: 'Подключение клуба' })).toBeInTheDocument();
    expect(bridge.requests.filter((type) => type === 'connection:clearConnection').length).toBeGreaterThanOrEqual(2);
  });

  it('ends the selected active session through the backend before confirming the UI action', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Завершить (и|сессию)/ }));

    // Finish opens the checkout modal; with nothing owed (zero-bill quote) the primary action
    // just ends the session through /end without recording a payment.
    const finishDialog = await screen.findByRole('dialog', { name: 'Завершить и принять оплату' });
    expect(finishDialog).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/22222222-2222-2222-2222-222222222222/end') &&
      init?.method === 'POST')).toBe(false);
    fireEvent.click(await within(finishDialog).findByRole('button', { name: 'Завершить' }));

    expect((await screen.findAllByText('Готово')).length).toBeGreaterThan(0);
    const postCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/22222222-2222-2222-2222-222222222222/end') &&
      init?.method === 'POST');
    expect(postCall).toBeDefined();
    const body = JSON.parse(String(postCall?.[1]?.body));
    expect(body.reason).toBe('operator');
    expect(body.idempotencyKey).toMatch(/^session-end-/);
    // Версия, которую оператор видел, едет с действием: без неё сервер не отличит «завершаю то,
    // что вижу» от «завершаю по устаревшему виду», и продление соседа затрётся молча.
    expect(body.expectedVersion).toBe(7);
  });

  it('checks out an active session with a cash payment through the backend', async () => {
    installSessionBridge();
    const sessionId = '22222222-2222-2222-2222-222222222222';
    fetchMock.mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes(`/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/${sessionId}/checkout/quote`)) {
        return Promise.resolve(jsonResponse({
          sessionId,
          timeCharge: { currencyCode: 'TJS', minorUnits: 2250 },
          posTotal: { currencyCode: 'TJS', minorUnits: 0 },
          grandTotal: { currencyCode: 'TJS', minorUnits: 2250 },
          billableSeconds: 2700,
          playerAccountId: null,
          walletBalance: null
        }));
      }

      if (url.includes(`/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/${sessionId}/checkout`) && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({
          idempotencyKey: 'session-checkout-001',
          sessionId,
          timeCharge: { currencyCode: 'TJS', minorUnits: 2250 },
          posTotal: { currencyCode: 'TJS', minorUnits: 0 },
          grandTotal: { currencyCode: 'TJS', minorUnits: 2250 },
          payments: [{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 2250 } }],
          receipt: {},
          session: { sessionId, state: 'Ending' },
          deviceCommands: []
        }));
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Завершить (и|сессию)/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Завершить и принять оплату' });
    await within(dialog).findByText('К оплате');
    expect(dialog).toHaveTextContent('45 мин');
    // Cash tab pre-fills "получено" with the whole grand total → exact, change zero.
    await waitFor(() => expect(within(dialog).getByText('Сумма совпадает')).toBeInTheDocument());

    // Confirm carries the amount: «Принять 22,50 …».
    const confirm = within(dialog).getByRole('button', { name: /Принять/ });
    expect(confirm).toBeEnabled();
    await act(async () => {
      fireEvent.click(confirm);
    });

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(([input, init]) =>
        String(input).includes(`/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/sessions/${sessionId}/checkout`) &&
        !String(input).includes('/quote') &&
        init?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.payments).toEqual([{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 2250 } }]);
      expect(body.idempotencyKey).toMatch(/^session-checkout-/);
    });
  });

  it('refreshes the selected seat when a session command result arrives over realtime', async () => {
    installSessionBridge();
    let commandResultReported = false;
    let floorMapRequestCount = 0;
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/floor-map')) {
        floorMapRequestCount += 1;
        if (commandResultReported) {
          return Promise.resolve(jsonResponse(createFloorMapWithPc01({
            state: 'Locked',
            isDeviceLocked: true,
            activeSessionId: null,
            remainingSeconds: null
          })));
        }

        if (floorMapRequestCount > 1) {
          return Promise.resolve(jsonResponse(createFloorMapWithPc01({
            state: 'Ending',
            isDeviceLocked: false,
            activeSessionId: '22222222-2222-2222-2222-222222222222',
            remainingSeconds: 3600
          })));
        }
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    await waitFor(() => expect(realtimeMock.clients).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: /^Завершить (и|сессию)/ }));
    const realtimeFinishDialog = await screen.findByRole('dialog', { name: 'Завершить и принять оплату' });
    fireEvent.click(await within(realtimeFinishDialog).findByRole('button', { name: 'Завершить' }));
    await waitFor(() => expect(floorMapRequestCount).toBeGreaterThanOrEqual(2));

    commandResultReported = true;
    realtimeMock.clients.at(-1)?.onDeviceCommandResult?.({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      deviceId: '11111111-1111-1111-1111-111111111111',
      commandId: '44444444-4444-4444-4444-444444444444',
      status: 'accepted',
      message: 'Agent accepted lock',
      observedAtUtc: '2026-05-21T10:00:01Z'
    });

    await waitFor(() => expect(floorMapRequestCount).toBeGreaterThanOrEqual(3));
    expect(await screen.findByRole('button', { name: /Посадить гостя/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Завершить (и|сессию)/ })).not.toBeInTheDocument();
  });

  it('reconciles the floor map and dashboard when a session-lifecycle event arrives over realtime', async () => {
    installSessionBridge();
    let floorMapRequestCount = 0;
    let summaryRequestCount = 0;
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/floor-map')) {
        floorMapRequestCount += 1;
      }
      if (pathname.endsWith('/dashboard/summary')) {
        summaryRequestCount += 1;
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    await waitFor(() => expect(realtimeMock.clients).toHaveLength(1));
    // Wait for the initial KPI load to settle so the assertions below prove an event-driven
    // reconcile, not the first mount.
    await waitFor(() => expect(summaryRequestCount).toBeGreaterThan(0));
    const floorMapBefore = floorMapRequestCount;
    const summaryBefore = summaryRequestCount;

    realtimeMock.clients.at(-1)?.onSessionLifecycleChanged?.({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      seatId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      sessionId: '22222222-2222-2222-2222-222222222222',
      kind: 'ended',
      state: 'ending',
      version: 4,
      startedAtUtc: '2026-05-21T09:00:00Z',
      endsAtUtc: null,
      observedAtUtc: '2026-05-21T10:00:02Z'
    });

    await waitFor(() => expect(floorMapRequestCount).toBeGreaterThan(floorMapBefore));
    await waitFor(() => expect(summaryRequestCount).toBeGreaterThan(summaryBefore));
  });

  // IMP-2: a transient refresh failure (network/5xx) triggered by a 401 on the floor-map load must
  // not force-logout the operator — the same class of bug IMP-1 already fixed for the initial
  // silent-refresh on session restore. Only a real 401 on the refresh call means the session is
  // actually dead; anything else should leave the operator signed-in and just surface an error.
  it('keeps the session signed-in and surfaces a floor-map error when the post-401 refresh fails transiently (non-401)', async () => {
    installSessionBridge(
      createSession({ accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z' }),
      createSession({ accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z' })
    );
    let floorMapRequestCount = 0;
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/floor-map')) {
        floorMapRequestCount += 1;
        if (floorMapRequestCount === 1) {
          return Promise.resolve(new Response('Platform API returned 401 Unauthorized:', { status: 401 }));
        }
      }
      if (pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/refresh') && init?.method === 'POST') {
        // Транзиентный сбой бэка (не auth-специфичный) на refresh, вызванном 401-ом карты —
        // сохранённая сессия ещё может быть годной, стирать её нельзя (см. IMP-1 выше).
        return Promise.resolve(new Response(JSON.stringify({ error: 'internal_error' }), { status: 500 }));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Вход администратора' })).not.toBeInTheDocument();
    expect(sessionStorage.getItem('afk4.staff.session')).not.toBeNull();
  });

  // Приёмка на ВМ: интернет пропал при открытой Панели. Канал ушёл в «переподключение», карту
  // никто не перечитал, и Панель минутами показывала «онлайн» с кнопками, падающими в сетевую
  // ошибку, вместо офлайн-режима стойки из снимка.
  it('switches to the cached offline floor map when the connection drops while the Panel is open', async () => {
    installSessionBridge();
    let networkDown = false;
    fetchMock.mockImplementation((input, init) => {
      if (networkDown && new URL(String(input)).pathname.endsWith('/floor-map')) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    await waitFor(() => expect(realtimeMock.clients).toHaveLength(1));
    expect(screen.queryByText(/Нет связи с сервером\. /)).toBeNull();

    networkDown = true;
    await act(async () => {
      realtimeMock.clients.at(-1)?.onConnectionStateChanged?.('reconnecting');
    });

    await waitFor(() => expect(screen.getByText(/Нет связи с сервером\. .*/)).toBeInTheDocument(), { timeout: 4000 });

    // Приёмка 10.12.2026: касса без связи оставалась онлайн-экраном («Каталог пуст», «Откройте смену»),
    // потому что режим стойки доходил только до боковой панели карты.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Рабочие места' })).getByTitle('Касса'));
    expect(await screen.findByRole('main', { name: 'Касса без связи' }, { timeout: 4000 })).toBeInTheDocument();
  });

  // Карта перечитывается при возврате на неё. На плохом интернете этот ответ приходит позже более
  // нового (после посадки или события канала) и не должен затирать его.
  it('does not let a late floor-map reload overwrite a newer snapshot', async () => {
    installSessionBridge();
    let renamed = '';
    let hold = false;
    let release: (() => void) | null = null;
    fetchMock.mockImplementation(async (input, init) => {
      const response = await mockPlatformFetch(input, init);
      if (!new URL(String(input)).pathname.endsWith('/floor-map')) return response;
      const body = await response.json();
      if (renamed) body.seats[0].seatName = renamed;
      const answer = () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (!hold) return answer();
      hold = false;
      return new Promise<Response>((resolve) => { release = () => resolve(answer()); });
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    await waitFor(() => expect(realtimeMock.clients).toHaveLength(1));
    const rail = () => within(screen.getByRole('navigation', { name: 'Рабочие места' }));

    renamed = 'OLD-SNAPSHOT';
    hold = true;
    fireEvent.click(rail().getByTitle('Касса'));
    fireEvent.click(rail().getByTitle('Карта'));
    await waitFor(() => expect(release).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 5));

    renamed = 'NEW-SNAPSHOT';
    // Отключённые подписки событие пропускают; живая перечитывает карту.
    await act(async () => { for (const client of realtimeMock.clients) client.onConnectionStateChanged?.('reconnecting'); });
    expect((await screen.findAllByText('NEW-SNAPSHOT', {}, { timeout: 4000 })).length).toBeGreaterThan(0);

    await act(async () => {
      release!();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText('OLD-SNAPSHOT')).toBeNull();
    expect(screen.getAllByText('NEW-SNAPSHOT').length).toBeGreaterThan(0);
  });

  it('ignores a session-lifecycle event from another branch', async () => {
    installSessionBridge();
    let floorMapRequestCount = 0;
    fetchMock.mockImplementation((input, init) => {
      if (new URL(String(input)).pathname.endsWith('/floor-map')) {
        floorMapRequestCount += 1;
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    await waitFor(() => expect(realtimeMock.clients).toHaveLength(1));
    const floorMapBefore = floorMapRequestCount;

    realtimeMock.clients.at(-1)?.onSessionLifecycleChanged?.({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
      seatId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      sessionId: '22222222-2222-2222-2222-222222222222',
      kind: 'started',
      state: 'active',
      version: 1,
      startedAtUtc: '2026-05-21T10:00:00Z',
      endsAtUtc: null,
      observedAtUtc: '2026-05-21T10:00:02Z'
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(floorMapRequestCount).toBe(floorMapBefore);
  });

  it('starts a ready seat as a fast guest session through the backend', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    // «+» свободной плитки открывает запуск; гость платит наличными вперёд: час по тарифу, и кнопка
    // называет сумму (решение владельца 30.09.2026 — раньше гость садился бесплатно, без тарифа).
    fireEvent.click(await screen.findByRole('button', { name: /PC-02/ }));
    const startDialog = await screen.findByRole('dialog', { name: 'Новая сессия' });
    const startButton = await within(startDialog).findByRole('button', { name: /Принять 30 с\. и начать/ });
    expect(startButton).toBeEnabled();
    fireEvent.click(startButton);

    expect((await screen.findAllByText('Готово')).length).toBeGreaterThan(0);
    const postCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/sessions/start') &&
      init?.method === 'POST');
    expect(postCall).toBeDefined();
    const body = JSON.parse(String(postCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      durationMode: 'fixed',
      durationMinutes: 60,
      tariffRuleVersionId: 'standard-v1',
      tariffVersionId: '17171717-1717-1717-1717-171717171717',
      billingMode: 'prepaid_cash',
      expectedChargeMinorUnits: 3000
    });
    expect(body.idempotencyKey).toMatch(/^session-start-/);
  });

  it('starts a ready seat as an open tab when the duration toggle is set', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /PC-02/ }));
    const startDialog = await screen.findByRole('dialog', { name: 'Новая сессия' });
    // Открытый счёт — отдельный чип длительности (для гостя доступен).
    fireEvent.click(within(startDialog).getByRole('button', { name: 'Открытый счёт' }));
    const startButton = await within(startDialog).findByRole('button', { name: /Старт · открытый счёт/ });
    expect(startButton).toBeEnabled();
    fireEvent.click(startButton);

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(([input, init]) =>
        String(input).includes('/sessions/start') && init?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.durationMode).toBe('open');
      expect(body.durationMinutes).toBeNull();
      expect(body.billingMode).toBe('');
    });
  });

  it('starts a ready seat with player billing metadata and command status', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    // «+» свободной плитки открывает запуск сессии сразу (выбрав место).
    fireEvent.click(await screen.findByRole('button', { name: /PC-02/ }));
    const startDialog = await screen.findByRole('dialog', { name: 'Новая сессия' });
    // Клиент клуба → списание по умолчанию «Баланс» (prepaid_wallet).
    fireEvent.click(within(startDialog).getByRole('tab', { name: 'Клиент клуба' }));
    fireEvent.change(screen.getByLabelText('Кто платит'), { target: { value: 'Madina' } });
    fireEvent.click(await within(startDialog).findByRole('option', { name: /Madina S\./ }));
    // Биллинг готов → окно показывает превью «Запустим …».
    expect(await screen.findByText('Запустим')).toBeInTheDocument();

    // Длительность по умолчанию — 1 час; кнопка несёт её: «Старт · 1 ч».
    const startButton = await screen.findByRole('button', { name: /Старт · 1 ч/ });
    expect(startButton).toBeEnabled();
    fireEvent.click(startButton);

    expect((await screen.findAllByText('Готово')).length).toBeGreaterThan(0);
    const postCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/sessions/start') &&
      init?.method === 'POST');
    expect(postCall).toBeDefined();
    const body = JSON.parse(String(postCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      durationMinutes: 60,
      tariffRuleVersionId: 'standard-v1',
      billingMode: 'prepaid_wallet',
      playerAccountId: '12121212-1212-1212-1212-121212121212',
      tariffVersionId: '17171717-1717-1717-1717-171717171717'
    });
    expect(fetchMock.mock.calls.some(([input]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/devices/33333333-3333-3333-3333-333333333333/commands/44444444-4444-4444-4444-444444444444/status'))).toBe(true);
  });

  // Нет права — действия не рисуются вовсе (решение владельца для инспекторов, 29.09): раньше
  // были серые «15 мин» и «Завершить» с подписью «Нет прав на действия с сессией».
  it('hides unauthorized workspaces and selected-seat actions', async () => {
    installSessionBridge(createSession({ permissions: ['organization.floor_map.view'] }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    expect(screen.queryByTitle('Касса')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Брони')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /15 мин/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Завершить (и|сессию)/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ещё действия' })).not.toBeInTheDocument();
  });

  it('opens workspace rail entries with partial role permissions', async () => {
    installSessionBridge(createSession({
      permissions: [
        'organization.floor_map.view',
        'organization.pos.sales.create',
        'organization.pos.sales.pay',
        'organization.shifts.view',
        'organization.shifts.open',
        'organization.receipts.view',
        'organization.identity.branch_staff.manage'
      ]
    }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    const rail = within(screen.getByRole('navigation', { name: 'Рабочие места' }));
    expect(rail.getByTitle('Касса')).toBeEnabled();

    gotoWorkspace('Продажи');
    // POS встроен в сегмент «Касса» — собственного heading нет; убеждаемся, что POS отрисован.
    expect(await screen.findByText('Каталог')).toBeInTheDocument();

    expect(rail.getByTitle('Управление')).toBeEnabled();
    gotoWorkspace('Настройки');
    expect(rail.getByTitle('Управление')).toHaveClass('active');
  });

  it('refreshes restored native permissions before gating workspace rail entries', async () => {
    installSessionBridge(
      createSession({ ...EXPIRED_ACCESS_TOKEN, permissions: ['organization.floor_map.view'] }),
      createSession({ permissions: ['organization.floor_map.view', 'organization.reservations.view'] }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    const bookingButton = within(screen.getByRole('navigation')).getByTitle('Брони');
    expect(bookingButton).toBeEnabled();

    fireEvent.click(bookingButton);
    expect(bookingButton).toHaveClass('active');
  });

  it('switches to SmartShell-like booking, POS, clients and cash-shift workspaces', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Сводка');
    // Раздел подгружается отдельным чанком: первый кадр — заглушка, поэтому ждём.
    // Отчёты открываются на «Сегодня»; сводка за период — следующая вкладка.
    expect(await screen.findByRole('tab', { name: 'Сегодня' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Сводка' }));
    expect(screen.getByRole('tab', { name: 'Сводка' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Смены и касса' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Выручка' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Применить' })).toBeInTheDocument();
    expect(screen.getAllByLabelText('С').length).toBeGreaterThan(0);
    expect(screen.queryByText('Журнал филиала')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Брони'));
    const bookingHead = (await screen.findByRole('heading', { name: 'Брони' })).closest('.ui-section-header');
    expect(bookingHead).toBeInTheDocument();
    // Дата-нав нового дизайна: кнопки «‹»/«›» + метка текущей даты (не вкладки «Завтра»/«Неделя»).
    expect(bookingHead).not.toHaveTextContent('Завтра');
    expect(bookingHead).not.toHaveTextContent('Неделя');
    expect(screen.getByRole('button', { name: 'Предыдущий день' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Следующий день' })).toBeInTheDocument();
    // Таймлайн-гант загружен с данными сервера: блок брони из мока отрисован.
    expect(await screen.findByText('Aziz P.')).toBeInTheDocument();
    expect(screen.getByLabelText('Таймлайн броней по местам')).toBeInTheDocument();
    // Бронь из мока (Aziz P.) отрисована блоком на строке места в гриде.
    expect(screen.getByText('Aziz P.')).toBeInTheDocument();
    // Кнопка создания брони в тулбаре над таймлайном.
    expect(screen.getByRole('button', { name: 'Добавить бронь' })).toBeInTheDocument();

    gotoWorkspace('Продажи');
    // Вкладка «Продажи»: POS встроен (section.pos-embed, без собственной screen-head) + лента
    // входящих заказов (section.pos-orders-ticker), скрытая, пока заказов нет. Сегментов-переключателей больше нет.
    expect(await screen.findByText('Каталог')).toBeInTheDocument();
    expect(document.querySelector('section.pos-orders-ticker')).not.toBeNull();
    expect(screen.queryByRole('tab', { name: 'Заказы' })).toBeNull();
    expect(document.querySelector('section.pos-embed')).not.toBeNull();
    expect(screen.getByText('Каталог')).toBeInTheDocument();
    expect(screen.getByText('Корзина')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Клиенты'));
    const clientsHead = (await screen.findByRole('heading', { name: 'Клиенты' })).closest('.ui-section-header');
    expect(clientsHead).toBeInTheDocument();
    // Денежная картина базы в шапке: На балансах / Долги. Число клиентов не повторяем — его
    // показывает фильтр «Все» под шапкой.
    expect(clientsHead).toHaveTextContent('На балансах');
    expect(clientsHead).toHaveTextContent('Долги');
    expect(clientsHead).not.toHaveTextContent('Клиентов');
    // Таблица + drawer выбранного клиента видны одновременно: тулбар таблицы, зона денег и мини-история.
    expect(screen.getByRole('button', { name: /Новый клиент/ })).toBeInTheDocument();
    expect(await screen.findByLabelText('Сумма пополнения')).toBeInTheDocument();
    expect(screen.getByText('Последние операции')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Пополнить баланс' })).toBeInTheDocument();

    gotoWorkspace('Смена');
    expect(await screen.findByText('Выручка смены')).toBeInTheDocument();
    // «Ожидается в кассе» — счётчик «В кассе» шапки раздела: вкладка его не повторяет.
    expect(screen.getByText('В кассе')).toBeInTheDocument();
    expect(screen.getByText('Прошлые смены')).toBeInTheDocument();
    // дренаж: CashShiftHeader делает отдельный фетч /shifts/revenue/current независимо от Workspace;
    // ждём завершения обоих (>= 2 вызовов сделано И ответы обработаны) перед уходом со вкладки
    await waitFor(() => {
      const revenueCalls = fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/shifts/revenue/current')).length;
      expect(revenueCalls).toBeGreaterThanOrEqual(2);
    });
    // flush pending microtasks чтобы .then() callbacks от fetch-промисов успели выполниться
    await act(async () => { await Promise.resolve(); });

    // Здесь проверяется только сам рейл. Содержимое «Управления» и «Сети» покрыто тестами
    // своих экранов (management/destinations/*, network/*) — они рендерят destination напрямую
    // и не зависят от порядка кликов по рейлу.
  });

  it('opens the loyalty settings workspace from the rail', async () => {
    installSessionBridge(createSession({ permissions: ['organization.loyalty.settings.manage'] }));

    render(<App />);

    await screen.findByRole('heading', { name: 'Карта зала' });
    // Task 1.6: Настройки/Приём платежей/Лояльность/Новости/Логи collapsed into one
    // 'Управление' rail entry with a left destination nav (no tab strip) — open the section,
    // then pick the destination inside .management-nav.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Рабочие места' })).getByTitle('Управление'));
    fireEvent.click(screen.getByRole('button', { name: 'Платежи и лояльность' }));
    // «Платежи и лояльность» owns the page heading; with only loyalty permission there's no tab
    // strip — the cashback form mounts directly once loyalty-settings load, so wait for a toggle.
    expect(await screen.findByRole('heading', { name: 'Платежи и лояльность' })).toBeInTheDocument();
    expect(await screen.findByLabelText(/кэшбек с пополнений/i)).toBeInTheDocument();
  });

  it('downloads the Revenue source export without dashboard copy', async () => {
    installSessionBridge();
    const createObjectUrl = mock(() => 'blob:dashboard');
    const revokeObjectUrl = mock();
    Object.defineProperty(window.URL, 'createObjectURL', { value: createObjectUrl, configurable: true });
    Object.defineProperty(window.URL, 'revokeObjectURL', { value: revokeObjectUrl, configurable: true });
    const downloads: string[] = [];
    const createElement = document.createElement.bind(document);
    const createElementSpy = spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = createElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        Object.defineProperty(element, 'click', {
          value: () => downloads.push((element as HTMLAnchorElement).download),
          configurable: true
        });
      }

      return element;
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Выручка');
    expect(screen.getAllByText('Выручка').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Экспорт CSV' }));

    await waitFor(() => expect(downloads.length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/reports/workspace/revenue/export.csv'))).toBe(true);
    expect(downloads.some((download) => download.startsWith('revenue-') && download.endsWith('.csv'))).toBe(true);
    expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:dashboard');
    createElementSpy.mockRestore();
  });

    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
  it('confirms POS payment only after backend sale and settlement calls resolve', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Продажи');
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    // Чек стартует пустым — кладём товар кликом по карточке каталога, как это делает кассир.
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));

    // «Принять оплату» открывает окно оплаты; подтверждаем (наличные — метод по умолчанию).
    const payDialog = await screen.findByRole('dialog', { name: 'Оплата' });
    await act(async () => {
      fireEvent.click(within(payDialog).getByRole('button', { name: /Принять/ }));
    });

    expect(await screen.findByText('Оплата принята')).toBeInTheDocument();
    const saleCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/pos/sales') &&
      init?.method === 'POST');
    expect(saleCall).toBeDefined();
    const saleBody = JSON.parse(String(saleCall?.[1]?.body));
    expect(saleBody).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      shiftId: '66666666-6666-6666-6666-666666666666',
      playerAccountId: null
    });
    const paymentCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/pos/sales/99999999-9999-9999-9999-999999999999/settlements') &&
      init?.method === 'POST');
    expect(paymentCall).toBeDefined();
    const paymentBody = JSON.parse(String(paymentCall?.[1]?.body));
    expect(paymentBody).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      payments: [{ paymentMethod: 'cash', amount: { currencyCode: 'TJS', minorUnits: 1200 } }]
    });
  });

  it('attaches the selected backend client to POS sale checkout', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Продажи');
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    // Выбор клиента свёрнут в строку «Гость» — разворачиваем поиск по «Выбрать».
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    fireEvent.change(screen.getByLabelText('Клиент'), { target: { value: 'Madina' } });
    fireEvent.click(await screen.findByRole('button', { name: /Madina S\./ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cola 0\.5/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Принять оплату/ }));

    // В окне оплаты выбираем способ «Карта» и подтверждаем.
    const payDialog = await screen.findByRole('dialog', { name: 'Оплата' });
    fireEvent.click(within(payDialog).getByRole('tab', { name: 'Карта' }));
    await act(async () => {
      fireEvent.click(within(payDialog).getByRole('button', { name: /Принять/ }));
    });

    expect(await screen.findByText('Оплата принята')).toBeInTheDocument();
    const saleCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/pos/sales') &&
      init?.method === 'POST');
    expect(saleCall).toBeDefined();
    const saleBody = JSON.parse(String(saleCall?.[1]?.body));
    expect(saleBody).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      shiftId: '66666666-6666-6666-6666-666666666666',
      playerAccountId: '12121212-1212-1212-1212-121212121212'
    });

    const paymentCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/pos/sales/99999999-9999-9999-9999-999999999999/settlements') &&
      init?.method === 'POST');
    expect(paymentCall).toBeDefined();
    const paymentBody = JSON.parse(String(paymentCall?.[1]?.body));
    expect(paymentBody).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      payments: [{ paymentMethod: 'card_manual', amount: { currencyCode: 'TJS', minorUnits: 1200 } }]
    });
  });

  it('opens a shift from the post-auth gate when no current shift exists', async () => {
    installSessionBridge();
    let shiftOpened = false;
    fetchMock.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/shifts/current') && !shiftOpened) {
        return Promise.resolve(new Response('', { status: 404, statusText: 'Not Found' }));
      }
      if (url.pathname.endsWith('/shifts/revenue/current') && !shiftOpened) {
        return Promise.resolve(new Response('', { status: 404, statusText: 'Not Found' }));
      }
      if (url.pathname.endsWith('/shifts/open') && init?.method === 'POST') {
        shiftOpened = true;
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Откройте смену' })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Старт наличных'), { target: { value: '150.00' } });
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'Утренняя смена' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть смену' }));

    const openCall = await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input, init]) =>
        String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/shifts/open') && init?.method === 'POST');
      expect(call).toBeDefined();
      return call!;
    });
    const body = JSON.parse(String(openCall[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      startingCash: { currencyCode: 'TJS', minorUnits: 15000 },
      openingNote: 'Утренняя смена'
    });
    expect(body.idempotencyKey).toMatch(/^shift-open-/);
    expect(await screen.findByLabelText('ПК зала')).toBeInTheDocument();
  });

  // Движение наличных живёт во вкладке «Кассовые операции»: пустой отчёт — её спокойное «операций нет».
  it('renders the cash operations tab without errors on empty reports', async () => {
    installSessionBridge();
    const zero = { currencyCode: 'TJS', minorUnits: 0 };
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/reports/cash-operations')) {
        return Promise.resolve(jsonResponse({ ...createCashReport(), rows: [], cashInTotal: zero, cashOutTotal: zero, netCashTotal: zero }));
      }
      return mockPlatformFetch(input, init);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Кассовые операции');
    expect(await screen.findByText('Кассовых операций нет')).toBeInTheDocument();
  });

  it('does not replace an empty backend POS catalog with demo products', async () => {
    installSessionBridge();
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/pos/catalog')) {
        return Promise.resolve(jsonResponse([]));
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Продажи');

    expect(await screen.findByText('Каталог пуст')).toBeInTheDocument();
    expect(screen.getByText('Корзина пуста')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Кола 0\.5/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Принять оплату/ })).toBeDisabled();
  });

  it('does not select a demo client when backend player search is empty', async () => {
    installSessionBridge();
    fetchMock.mockImplementation((input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/players') && init?.method !== 'POST') {
        return Promise.resolve(jsonResponse([]));
      }

      return mockPlatformFetch(input, init);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));

    // Поиска нет, база пуста — это «клиентов пока нет», а не «никто не подошёл под поиск».
    expect(await screen.findByText('Клиентов пока нет')).toBeInTheDocument();
    // Клиент не выбран → drawer не рендерится, таблица занимает всю ширину. Демо-клиент не подставляется.
    expect(screen.queryByText('Madina S.')).not.toBeInTheDocument();
  });

  it('shows shift cockpit data from the backend in the shift tab', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Смена');

    // Кокпит вкладки «Смена» загружает данные из мока и показывает выручку; ожидаемое в ящике —
    // счётчиком «В кассе» в шапке раздела.
    expect(await screen.findByText('Выручка смены')).toBeInTheDocument();
    expect(screen.getByText('В кассе')).toBeInTheDocument();
    // Проверяем, что реальные данные смены из мока доехали до кокпита (нет generic заглушек).
    expect(screen.queryByText('Нет открытой смены')).not.toBeInTheDocument();
  });

  it('downloads shift tab CSV exports from the backend', async () => {
    installSessionBridge();
    Object.defineProperty(window.URL, 'createObjectURL', { value: mock(() => 'blob:shift-export'), configurable: true });
    Object.defineProperty(window.URL, 'revokeObjectURL', { value: mock(), configurable: true });
    const downloads: string[] = [];
    const createElement = document.createElement.bind(document);
    const createElementSpy = spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = createElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        Object.defineProperty(element, 'click', {
          value: () => downloads.push((element as HTMLAnchorElement).download),
          configurable: true
        });
      }
      return element;
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Смена');

    // Ждём загрузки кокпита и раскрываем компактное меню экспорта.
    const exportTrigger = await screen.findByText('Экспорт за 30 дней');
    fireEvent.click(exportTrigger.closest('summary')!);
    const exportSection = document.querySelector('.cash-shift-export-popover') as HTMLElement;
    expect(exportSection).toBeInTheDocument();

    // «Список чеков» → /reports/sales/export.csv → afk4-check-list-*.csv
    fireEvent.click(within(exportSection).getByRole('button', { name: /Список чеков/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/reports/sales/export.csv'))).toBe(true));
    expect(downloads.some((d) => d.startsWith('afk4-check-list-') && d.endsWith('.csv'))).toBe(true);

    // «Движение наличных» → /reports/cash-operations/export.csv → afk4-cash-movements-*.csv
    fireEvent.click(within(exportSection).getByRole('button', { name: /Движение наличных/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/reports/cash-operations/export.csv'))).toBe(true));
    expect(downloads.some((d) => d.startsWith('afk4-cash-movements-') && d.endsWith('.csv'))).toBe(true);

    // «Сводка смены» → /reports/shifts/export.csv → afk4-shift-summary-*.csv
    fireEvent.click(within(exportSection).getByRole('button', { name: /Сводка смены/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/reports/shifts/export.csv'))).toBe(true));
    expect(downloads.some((d) => d.startsWith('afk4-shift-summary-') && d.endsWith('.csv'))).toBe(true);

    createElementSpy.mockRestore();
  });

  it('closes the current shift from the cash header modal through the backend', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Смена');

    // Шапка-якорь: смена открыта → кнопка «Закрыть смену» открывает модалку.
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть смену' }));
    const closeDialog = screen.getByRole('dialog');
    fireEvent.change(within(closeDialog).getByLabelText('Факт в кассе'), { target: { value: '1120.00' } });
    fireEvent.change(within(closeDialog).getByLabelText('Комментарий'), { target: { value: 'Смена закрыта оператором' } });

    // Закрытие ещё не произошло — кнопка submit внутри модалки.
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/shifts/66666666-6666-6666-6666-666666666666/close') &&
      init?.method === 'POST')).toBe(false);
    const revenueCallsBeforeClose = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/shifts/revenue/current')).length;
    fireEvent.click(within(closeDialog).getByRole('button', { name: 'Закрыть смену' }));

    expect(await screen.findByText('Смена закрыта')).toBeInTheDocument();
    const closeCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/shifts/66666666-6666-6666-6666-666666666666/close') &&
      init?.method === 'POST');
    expect(closeCall).toBeDefined();
    const body = JSON.parse(String(closeCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      countedCash: { currencyCode: 'TJS', minorUnits: 112000 },
      closingNote: 'Смена закрыта оператором'
    });
    expect(body.idempotencyKey).toMatch(/^shift-close-/);
    // Z-сводка показана по результату закрытия.
    expect(await screen.findByText('Z-отчёт')).toBeInTheDocument();
    // Дренаж рефетча рабочего экрана (onShiftChanged → shiftNonce++), чтобы async не утёк в соседние тесты.
    await waitFor(() => {
      const after = fetchMock.mock.calls.filter(([input]) => String(input).includes('/shifts/revenue/current')).length;
      expect(after).toBeGreaterThanOrEqual(revenueCallsBeforeClose + 1);
    });
    await act(async () => { await Promise.resolve(); });
  });

  it('records a cash movement from the cash header modal through the backend', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    gotoWorkspace('Смена');

    // Шапка-якорь: смена открыта → кнопка «Внести» открывает модалку внесения.
    fireEvent.click(await screen.findByRole('button', { name: 'Внести' }));
    const movementDialog = screen.getByRole('dialog');
    fireEvent.change(within(movementDialog).getByLabelText('Сумма'), { target: { value: '25.50' } });
    fireEvent.change(within(movementDialog).getByLabelText('Причина'), { target: { value: 'Размен перед турниром' } });
    const revenueCallsBeforeMovement = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/shifts/revenue/current')).length;
    fireEvent.click(within(movementDialog).getByRole('button', { name: 'Внести' }));

    expect(await screen.findByText('Деньги внесены в кассу')).toBeInTheDocument();
    const movementCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/shifts/66666666-6666-6666-6666-666666666666/cash-movements') &&
      init?.method === 'POST');
    expect(movementCall).toBeDefined();
    const body = JSON.parse(String(movementCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      movementType: 'cash_in',
      amount: { currencyCode: 'TJS', minorUnits: 2550 },
      reason: 'Размен перед турниром'
    });
    expect(body.idempotencyKey).toMatch(/^shift-cash-movement-/);
    // Дренаж рефетча рабочего экрана: onShiftChanged → shiftNonce++ → Workspace перечитывает смену.
    await waitFor(() => {
      const revenueCallsAfter = fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/shifts/revenue/current')).length;
      expect(revenueCallsAfter).toBeGreaterThanOrEqual(revenueCallsBeforeMovement + 1);
    });
  });

  it('confirms booking create and cancel only after reservation backend calls resolve', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Брони'));
    // Бронь из мока отрисована в гриде таймлайна — значит данные сервера получены.
    expect((await screen.findAllByText('Aziz P.')).length).toBeGreaterThan(0);

    // Создание: главная кнопка шапки «Добавить бронь» открывает карточку → «Создать бронь» → бэкенд-вызов.
    fireEvent.click(screen.getByRole('button', { name: 'Добавить бронь' }));
    const createDrawer = await screen.findByRole('complementary', { name: 'Новая бронь' });
    expect(createDrawer).toBeInTheDocument();
    fireEvent.click(within(createDrawer).getByRole('button', { name: 'Создать бронь' }));
    expect(await screen.findByText('Бронь создана')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/reservations') &&
      init?.method === 'POST')).toBe(true);

    // Отмена: клик по блоку брони открывает drawer детали → кнопка «Отменить» → бэкенд-вызов.
    // После создания drawer закрывается (afterSuccess: setDrawerMode(null)), и бронь обновляется.
    // Ждём появления блока (данные могут перезагружаться после создания).
    // Блок брони называет себя читалке целиком: «имя, состояние, время» — раньше состояние
    // несло только цвет. Поэтому ищем по вхождению имени, а не по точной подписи.
    await screen.findByRole('button', { name: /Aziz P\./ });
    // act() гарантирует, что клик + все React-обновления (setSelectedReservationId, setDrawerMode)
    // зафиксированы до того, как мы ищем кнопки внутри drawer.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Aziz P\./ }));
    });
    // Карточка брони подписана именем клиента.
    const detailDrawer = await screen.findByRole('complementary', { name: 'Aziz P.' });
    // «Отменить бронь» — опасное действие, живёт в «⋯» карточки, а не рядом с «Отказать».
    fireEvent.click(within(detailDrawer).getByRole('button', { name: 'Действия с бронью' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Отменить бронь' }));
    });
    // Сначала убедиться, что бэкенд-вызов отмены реально произошёл, потом проверять текст.
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input, init]) =>
        String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/reservations/99999999-9999-9999-9999-999999999999/cancel') &&
        init?.method === 'POST')).toBe(true);
    });
    expect(await screen.findByText('Бронь отменена')).toBeInTheDocument();
  });

  // Без права вести брони кнопок изменения нет вовсе — не серые, а не нарисованные: строка
  // «только просмотр» над лентой говорит почему, а на карточке остаётся лишь «Открыть карту».
  it('draws no booking mutation controls without reservation manage permission', async () => {
    installSessionBridge(createSession({ permissions: ['organization.floor_map.view', 'organization.reservations.view'] }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Брони'));
    expect(await screen.findByText('Aziz P.')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: 'Добавить бронь' })).toBeNull();

    // Клик по треку дорожки (не по блоку) открывает карточку создания вне зависимости от прав,
    // поэтому проверяем, что создать из неё тоже нельзя.
    const track = document.querySelector<HTMLElement>('.booking-row-track');
    expect(track).not.toBeNull();
    fireEvent.click(track!);
    const createDrawer = await screen.findByRole('complementary', { name: 'Новая бронь' });
    expect(within(createDrawer).getByRole('button', { name: 'Создать бронь' })).toBeDisabled();
    fireEvent.click(within(createDrawer).getByRole('button', { name: 'Закрыть' }));

    fireEvent.click(screen.getByText('Aziz P.'));
    const detailDrawer = await screen.findByRole('complementary', { name: 'Aziz P.' });
    expect(within(detailDrawer).queryByRole('button', { name: 'Принять' })).toBeNull();
    expect(within(detailDrawer).queryByRole('button', { name: 'Посадить за ПК' })).toBeNull();
    expect(within(detailDrawer).queryByRole('button', { name: 'Действия с бронью' })).toBeNull();
    expect(within(detailDrawer).queryByRole('combobox', { name: 'Перенести на место' })).toBeNull();
    expect(within(detailDrawer).getByRole('button', { name: 'Открыть карту' })).toBeInTheDocument();
  });

  it('creates a reservation from the selected backend player card', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    expect((await screen.findAllByText('Madina S.')).length).toBeGreaterThan(0);
    // Бронь живёт в меню «…» drawer'а выбранного клиента (по умолчанию — первый, Madina S.).
    fireEvent.click(await screen.findByRole('button', { name: 'Действия с клиентом' }));
    const bookingItem = await screen.findByRole('menuitem', { name: /Создать бронь/ });
    fireEvent.click(bookingItem);

    // Пункт меню открывает диалог: время, длительность и место выбирает человек, а не код.
    await screen.findByText('Бронь для клиента');
    fireEvent.click(screen.getByRole('button', { name: 'Создать бронь' }));

    expect(await screen.findByText('Бронь создана')).toBeInTheDocument();
    const reservationCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/reservations') &&
      init?.method === 'POST');
    expect(reservationCall).toBeDefined();
    const body = JSON.parse(String(reservationCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      playerAccountId: '12121212-1212-1212-1212-121212121212',
      customerName: 'Madina S.',
      source: 'operator'
    });
  });

  it('keeps client reservation creation disabled without reservation manage permission', async () => {
    installSessionBridge(createSession({
      permissions: allOperatorPermissions.filter((permission) => permission !== 'organization.reservations.manage')
    }));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();

    // Без права reservations.manage пункт «Создать бронь» не появляется в меню drawer'а.
    fireEvent.click(await screen.findByRole('button', { name: 'Действия с клиентом' }));
    expect(screen.queryByRole('menuitem', { name: /Создать бронь/ })).toBeNull();
  });

  it('tops up the selected client wallet from the Clients money form', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Сумма пополнения'), { target: { value: '123.45' } });
    const topUpWalletButton = screen.getByRole('button', { name: 'Пополнить баланс' });
    await waitFor(() => expect(topUpWalletButton).toBeEnabled());
    fireEvent.click(topUpWalletButton);

    expect(await screen.findByText('Баланс пополнен')).toBeInTheDocument();
    const topUpCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/12121212-1212-1212-1212-121212121212/wallet/top-ups') &&
      init?.method === 'POST');
    expect(topUpCall).toBeDefined();
    const body = JSON.parse(String(topUpCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      amount: { currencyCode: 'TJS', minorUnits: 12345 }
    });
    expect(body.idempotencyKey).toMatch(/^wallet-top-up-/);
  });

  // Подставленная «корректировка по сверке» уходила в журнал за каждую ошибку кассира.
  it('причина поправки вручную не подставлена заранее', async () => {
    installSessionBridge({ ...createSession(), permissions: [...allOperatorPermissions, 'organization.billing.manual_correction'] });

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Olim K\./ }));
    const openCorrection = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Действия с клиентом' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: /Поправка вручную/ }));
    };
    await openCorrection();
    const reason = () => within(screen.getByRole('dialog')).getByLabelText('Причина') as HTMLInputElement;
    expect(reason().value).toBe('');
    fireEvent.change(reason(), { target: { value: 'сверка за вчера' } });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openCorrection();
    expect(reason().value).toBe('');
  });

  it('pays debt for a selected client from the Clients money form', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Пополнить баланс' })).toBeEnabled());
    fireEvent.click(await screen.findByRole('button', { name: /Olim K\./ }));
    const openPayDebtButton = await screen.findByRole('button', { name: 'Оплатить долг' });
    await waitFor(() => expect(openPayDebtButton).toBeEnabled());
    fireEvent.click(openPayDebtButton);

    const payDebtDialog = await screen.findByRole('dialog', { name: 'Оплатить долг' });
    fireEvent.change(within(payDebtDialog).getByLabelText('Сумма долга'), { target: { value: '20.00' } });
    fireEvent.change(within(payDebtDialog).getByLabelText('Причина долга'), { target: { value: 'cash debt payment' } });
    fireEvent.click(within(payDebtDialog).getByRole('button', { name: 'Оплатить долг' }));

    expect(await screen.findByText('Долг оплачен')).toBeInTheDocument();
    // модалка закрывается сама на успехе
    expect(screen.queryByRole('dialog', { name: 'Оплатить долг' })).toBeNull();
    const debtCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/34343434-3434-3434-3434-343434343434/debts/payments') &&
      init?.method === 'POST');
    expect(debtCall).toBeDefined();
    const body = JSON.parse(String(debtCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      amount: { currencyCode: 'TJS', minorUnits: 2000 },
      reason: 'cash debt payment'
    });
    expect(body.idempotencyKey).toMatch(/^debt-payment-/);
  });

  it('tops up the wallet with the localized default reason when the reason field is left blank (§7.5 regression)', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Сумма пополнения'), { target: { value: '50.00' } });
    // Причина остаётся пустой — только плейсхолдер (§7.5). Один клик не должен блокироваться.
    const topUpWalletButton = screen.getByRole('button', { name: 'Пополнить баланс' });
    await waitFor(() => expect(topUpWalletButton).toBeEnabled());
    fireEvent.click(topUpWalletButton);

    expect(await screen.findByText('Баланс пополнен')).toBeInTheDocument();
    const topUpCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/12121212-1212-1212-1212-121212121212/wallet/top-ups') &&
      init?.method === 'POST');
    expect(topUpCall).toBeDefined();
    const body = JSON.parse(String(topUpCall?.[1]?.body));
    expect(body.reason).toBe('пополнение через кассу');
  });

  it('pays debt with the localized default reason when the reason field is left blank (§7.5 regression)', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Пополнить баланс' })).toBeEnabled());
    fireEvent.click(await screen.findByRole('button', { name: /Olim K\./ }));
    const openPayDebtButton = await screen.findByRole('button', { name: 'Оплатить долг' });
    await waitFor(() => expect(openPayDebtButton).toBeEnabled());
    fireEvent.click(openPayDebtButton);

    const payDebtDialog = await screen.findByRole('dialog', { name: 'Оплатить долг' });
    fireEvent.change(within(payDebtDialog).getByLabelText('Сумма долга'), { target: { value: '20.00' } });
    // Причина остаётся пустой — только плейсхолдер (§7.5). Один клик не должен блокироваться.
    const payDebtButton = within(payDebtDialog).getByRole('button', { name: 'Оплатить долг' });
    await waitFor(() => expect(payDebtButton).toBeEnabled());
    fireEvent.click(payDebtButton);

    expect(await screen.findByText('Долг оплачен')).toBeInTheDocument();
    const debtCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/34343434-3434-3434-3434-343434343434/debts/payments') &&
      init?.method === 'POST');
    expect(debtCall).toBeDefined();
    const body = JSON.parse(String(debtCall?.[1]?.body));
    expect(body.reason).toBe('оплата долга через кассу');
  });

  it('creates a backend player from the Clients new card form', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Новый клиент/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Новый клиент' });
    fireEvent.change(within(dialog).getByLabelText('Имя нового клиента'), { target: { value: 'Zarina N.' } });
    fireEvent.change(within(dialog).getByLabelText('Телефон нового клиента'), { target: { value: '+992 90 777 88 99' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Создать/ }));

    expect(await screen.findByText('Клиент добавлен')).toBeInTheDocument();
    const createPlayerCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/players') &&
      init?.method === 'POST');
    expect(createPlayerCall).toBeDefined();
    const body = JSON.parse(String(createPlayerCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      displayName: 'Zarina N.',
      phoneNumber: '+992 90 777 88 99'
    });
    expect(body.idempotencyKey).toMatch(/^player-create-/);
  });

  it('История клиента читает серверный журнал /ledger и фильтрует по типу', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Клиенты'));
    expect(await screen.findByTitle(/Сервер на связи/)).toBeInTheDocument();

    // Журнал грузится сразу для выбранного клиента (drawer показывает мини-историю); источник — /ledger,
    // не recentEntries из wallet-summary.
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/players/12121212-1212-1212-1212-121212121212/ledger'))).toBe(true));

    // «Вся история →» открывает модалку с полным фильтруемым журналом (описание видно, non-compact).
    fireEvent.click(await screen.findByRole('button', { name: /Вся история/ }));
    const historyDialog = await screen.findByRole('dialog', { name: 'Вся история' });
    expect(await within(historyDialog).findByText(/Пополнение кошелька/)).toBeInTheDocument();

    // фильтр по типу top_up → перезапрос /ledger?entryType=top_up
    fireEvent.click(within(historyDialog).getByRole('button', { name: 'Пополнение' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) =>
      String(input).includes('/ledger') && String(input).includes('entryType=top_up'))).toBe(true));
  });

    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
  // Переход по боковому меню и из палитры выбрасывал несохранённую форму молча.
  it('не выбрасывает несохранённую форму Управления при переходе по боковому меню', async () => {
    installSessionBridge();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    const rail = () => within(screen.getByRole('navigation', { name: 'Рабочие места' }));
    fireEvent.click(rail().getByTitle('Управление'));
    fireEvent.click(await screen.findByRole('button', { name: 'Филиал' }));
    await waitFor(() => expect(screen.getByLabelText('Название клуба')).toHaveValue('AFK4 Dushanbe'));
    fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'AFK4 Pilot' } });

    fireEvent.click(rail().getByTitle('Карта'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Несохранённые изменения' })).getByRole('button', { name: 'Остаться' }));
    expect(screen.getByLabelText('Название клуба')).toHaveValue('AFK4 Pilot');

    fireEvent.click(rail().getByTitle('Карта'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Несохранённые изменения' })).getByRole('button', { name: 'Уйти без сохранения' }));
    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
  });

  it('saves the Club branch profile through the backend', async () => {
    installSessionBridge();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Карта зала' })).toBeInTheDocument();
    // Task 1.6: the old 'Настройки' rail button is now the 'Клуб' destination inside the
    // consolidated 'Управление' section's left nav (no tab strip).
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Рабочие места' })).getByTitle('Управление'));
    fireEvent.click(screen.getByRole('button', { name: 'Филиал' }));
    // Пилюля «Настройки загружены» убрана — ждём догрузку профиля по значению инпута
    // (мок GET /profile отдаёт name «AFK4 Dushanbe», ≠ дефолт), иначе поздний .then перезатрёт ввод.
    await waitFor(() => expect(screen.getByLabelText('Название клуба')).toHaveValue('AFK4 Dushanbe'));
    fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'AFK4 Pilot' } });
    fireEvent.change(screen.getByLabelText('Город'), { target: { value: 'Khujand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(await screen.findByText('Сохранено')).toBeInTheDocument();
    const profileCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/acfc0212-967f-4d84-94be-9003387b09c2/profile') &&
      init?.method === 'PATCH');
    expect(profileCall).toBeDefined();
    const body = JSON.parse(String(profileCall?.[1]?.body));
    expect(body).toMatchObject({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      name: 'AFK4 Pilot',
      city: 'Khujand'
    });
  });

    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
    // TODO(task 1.6, Управление redesign): WorkspaceRouter has no 'management' case yet — this
  // exercised the old settings/logs/loyalty rail buttons, which collapsed into a single
  // 'Управление' entry in Task 1.5 (see docs/superpowers/specs/2026-07-16-operator-management-
  // redesign-design.md). Un-skip once the Управление scaffold routes to real content.
  it('hides the cash ledger tabs without cash/review permissions', async () => {
    installSessionBridge(createSession({ permissions: ['organization.pos.sales.create', 'organization.pos.sales.pay', 'organization.shifts.view'] }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });

    // Без прав на чеки и согласования раздел «Касса» открывается, но этих вкладок в нём нет.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Рабочие места' })).getByTitle('Касса'));
    const strip = screen.getByRole('tablist', { name: 'Касса' });
    expect(within(strip).getByRole('tab', { name: 'Продажа' })).toBeInTheDocument();
    expect(within(strip).queryByRole('tab', { name: 'Чеки' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Согласования' })).toBeNull();
  });

  // Одна доступная вкладка — полоски вкладок нет, касса сразу открыта на чеках.
  it('opens receipts for receipt-only staff', async () => {
    installSessionBridge(createSession({ permissions: ['organization.receipts.view'] }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Рабочие места' })).getByTitle('Касса'));
    expect(screen.queryByRole('tablist', { name: 'Касса' })).toBeNull();
    expect(await screen.findByText('Продажи на сумму')).toBeInTheDocument();
  });

  it('opens cash operations and approvals for a manager', async () => {
    installSessionBridge(createSession({ displayName: 'Manager One' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });

    gotoWorkspace('Кассовые операции');
    expect(await screen.findByRole('tab', { name: 'Движение наличных' })).toHaveAttribute('aria-selected', 'true');
    gotoWorkspace('Согласования');
    expect(await screen.findByText('Клиент отменил заказ')).toBeInTheDocument();
  });

  it('renders the pending money-action queue and approves a request', async () => {
    installSessionBridge(createSession({ displayName: 'Manager One' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });
    gotoWorkspace('Согласования');

    expect(await screen.findByText('Клиент отменил заказ')).toBeInTheDocument();
    expect(screen.getByText(/Возврат/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('row', { name: /Возврат.*120/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Одобрить' }));

    await waitFor(() => {
      const approved = fetchMock.mock.calls.some(([input, init]) =>
        String(input).endsWith('/money-actions/77777777-7777-7777-7777-777777777777/approve')
        && (init as RequestInit | undefined)?.method === 'POST');
      expect(approved).toBe(true);
    });
  });

  it('requires a reason before rejecting a money action', async () => {
    installSessionBridge(createSession({ displayName: 'Manager One' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });
    gotoWorkspace('Согласования');
    await screen.findByText('Клиент отменил заказ');

    fireEvent.click(screen.getByRole('row', { name: /Возврат.*120/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Отклонить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отклонение' }));
    expect(await screen.findByText('Укажите причину отклонения.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Причина отклонения'), { target: { value: 'Нет чека' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отклонение' }));

    await waitFor(() => {
      const rejected = fetchMock.mock.calls.find(([input, init]) =>
        String(input).endsWith('/money-actions/77777777-7777-7777-7777-777777777777/reject')
        && (init as RequestInit | undefined)?.method === 'POST');
      expect(rejected).toBeDefined();
      expect(JSON.parse(String((rejected![1] as RequestInit).body))).toEqual({ decisionReason: 'Нет чека' });
    });
  });

  it('builds an audit query from staff and amount filters', async () => {
    installSessionBridge(createSession({ displayName: 'Manager One' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });
    gotoWorkspace('Согласования');
    await screen.findByText('Клиент отменил заказ');

    fireEvent.click(screen.getByRole('tab', { name: 'Журнал операций' }));
    chooseOption(screen.getByRole('combobox', { name: 'Сотрудник' }), 'Администратор смены');
    fireEvent.change(screen.getByLabelText('Сумма от'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Сумма до'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить фильтр' }));

    await waitFor(() => {
      const auditCall = fetchMock.mock.calls.find(([input]) =>
        String(input).includes('/audit?') && String(input).includes('actorStaffUserId=3db1367b'));
      expect(auditCall).toBeDefined();
      const url = String(auditCall![0]);
      expect(url).toContain('minAmount=1000');
      expect(url).toContain('maxAmount=5000');
    });
  });

  it('shows the cash operations ledger as a cash tab', async () => {
    installSessionBridge(createSession({ displayName: 'Manager One' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });

    gotoWorkspace('Кассовые операции');
    expect(await screen.findByText('Итого по кассе')).toBeInTheDocument();
  });

  it('opens the X report from the cash header', async () => {
    installSessionBridge();
    render(<App />);
    await screen.findByRole('heading', { name: 'Карта зала' });
    gotoWorkspace('Смена');

    fireEvent.click(await screen.findByRole('button', { name: /X-отчёт/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('X-отчёт')).toBeInTheDocument();
    expect(within(dialog).getByText('Выручка смены')).toBeInTheDocument();
  });

  it('opens the Склад rail section and shows the Остатки screen', async () => {
    installSessionBridge();
    render(<App />);

    await screen.findByRole('heading', { name: 'Карта зала' });
    // Раздел «Склад» — одиночный элемент рейла, открывается прямым кликом (нет таб-секции).
    gotoWorkspace('Склад');
    // Шапка раздела «Склад» и выбранная вкладка «Остатки» с фильтром «Все»: имя вкладки внутри
    // больше не повторяется заголовком «Остатки на складе».
    expect(await screen.findByRole('heading', { level: 1, name: 'Склад' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Остатки' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: /^Все/ })).toBeInTheDocument();
  });
});

async function mockPlatformFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const pathname = url.pathname;

  if (pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/refresh') && init?.method === 'POST') {
    if (authRefreshOverride?.kind === 'reject') {
      return new Response('Platform API returned 401 Unauthorized:', { status: 401 });
    }
    if (authRefreshOverride?.kind === 'reject-server-error') {
      // Транзиентный сбой бэка (не auth-специфичный) — в отличие от 401 это НЕ "сессия
      // недействительна", сохранённую сессию стирать нельзя (см. IMP-1).
      return new Response(JSON.stringify({ error: 'internal_error' }), { status: 500 });
    }
    if (authRefreshOverride?.kind === 'session') {
      return jsonResponse(authRefreshOverride.session);
    }
    // Без явного override — эхо: "как будто ничего не изменилось" (сессия, что уже в сторе).
    const stored = sessionStorage.getItem('afk4.staff.session');
    return jsonResponse(stored ? JSON.parse(stored) : createSession());
  }

  if (pathname.endsWith('/api/auth/staff/next-step') && init?.method === 'POST') {
    return jsonResponse({ step: 'pin' });
  }

  if ((pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in-by-login')
    || pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in-by-phone')
    || pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/auth/staff/sign-in'))
    && init?.method === 'POST') {
    return jsonResponse(createSession());
  }

  if (pathname.endsWith('/floor-map')) {
    return jsonResponse(createFloorMap());
  }

  // Лента заказов POS (PosOrdersTicker) монтируется на вкладке «Продажи» и сразу тянет очередь.
  if (pathname.endsWith('/shop/orders') && init?.method !== 'POST') {
    return jsonResponse([]);
  }

  if (pathname.endsWith('/sessions/start') && init?.method === 'POST') {
    return jsonResponse(createSessionCommandResponse('unlock', '33333333-3333-3333-3333-333333333333'));
  }

  if (pathname.includes('/sessions/') && pathname.endsWith('/extend')) {
    return jsonResponse(createSessionCommandResponse('unlock', '11111111-1111-1111-1111-111111111111'));
  }

  if (pathname.includes('/sessions/') && pathname.endsWith('/transfer')) {
    return jsonResponse(createSessionCommandResponse('transfer', '11111111-1111-1111-1111-111111111111'));
  }

  if (pathname.includes('/sessions/') && pathname.endsWith('/end')) {
    return jsonResponse(createSessionCommandResponse('lock', '11111111-1111-1111-1111-111111111111'));
  }

  if (pathname.includes('/commands/') && pathname.endsWith('/status')) {
    const isLock = pathname.includes('11111111-1111-1111-1111-111111111111');
    return jsonResponse(createDeviceCommandStatus(isLock ? 'lock' : 'unlock', isLock
      ? 'Agent accepted lock'
      : 'Agent accepted unlock'));
  }

  if (pathname.endsWith('/commands') && init?.method !== 'POST') {
    return jsonResponse(createDeviceCommandHistory());
  }

  if (pathname.endsWith('/device-commands') && pathname.includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/') && init?.method !== 'POST') {
    return jsonResponse(createBranchDeviceCommandHistory());
  }

  if (pathname.endsWith('/commands') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createDeviceCommand(body.type, body.payload));
  }

  if (pathname.endsWith('/credentials/rotate') && init?.method === 'POST') {
    const parts = pathname.split('/');
    return jsonResponse(createRotatedDeviceCredential({ deviceId: parts[parts.length - 3] }));
  }

  if (pathname.includes('/credentials/') && pathname.endsWith('/revoke') && init?.method === 'POST') {
    const parts = pathname.split('/');
    return jsonResponse(createRevokedDeviceCredential({
      deviceId: parts[parts.length - 4],
      credentialId: parts[parts.length - 2]
    }));
  }

  if (pathname.endsWith('/dashboard/summary')) {
    return jsonResponse(createDashboardSummary());
  }

  if (pathname.endsWith('/reports/workspace/summary')) {
    const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
    return jsonResponse({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe', fromUtc: '2026-07-28T19:00:00Z', toUtc: '2026-07-29T19:00:00Z' },
      attentionTotalCount: 0, attentionItems: [],
      figures: { netRevenue: money(7000), gameplayRevenue: money(3000), posNetSales: money(4000), gameplaySeconds: 7200, tournamentRevenue: money(0) },
      trend: [], activeShift: null
    });
  }

  if (pathname.endsWith('/reports/workspace/shifts-cash')) {
    const cash = createCashReport();
    return jsonResponse({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe', fromUtc: '2026-07-28T19:00:00Z', toUtc: '2026-07-29T19:00:00Z' },
      shifts: createShiftReport().rows, cashOperations: cash.rows,
      cashInTotal: cash.cashInTotal, cashOutTotal: cash.cashOutTotal, netCashTotal: cash.netCashTotal
    });
  }

  if (pathname.endsWith('/reports/workspace/revenue')) {
    const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
    return jsonResponse({
      period: { fromDate: '2026-07-29', toDate: '2026-07-29', timeZone: 'Asia/Dushanbe', fromUtc: '2026-07-28T19:00:00Z', toUtc: '2026-07-29T19:00:00Z' },
      grossRevenue: money(7500), refunds: money(-500), netRevenue: money(7000),
      gameplayRevenue: money(3000), gameplaySeconds: 7200, posNetSales: money(4000),
      comparison: { previousNetRevenue: money(6000), differenceMinorUnits: 1000, changePercent: 16.67 },
      sources: [{ source: 'gameplay', revenue: money(3000) }, { source: 'pos', revenue: money(4000) }],
      paymentMethods: [], operators: []
    });
  }

  if (pathname.endsWith('/reservations') && init?.method === 'POST') {
    return jsonResponse(createReservation({ state: 'confirmed', source: 'operator' }));
  }

  if (pathname.includes('/reservations/') && pathname.endsWith('/cancel')) {
    return jsonResponse(createReservation({ state: 'cancelled', source: 'online', cancelReason: 'Отменено администратором' }));
  }

  if (pathname.includes('/reservations/') && pathname.endsWith('/seat')) {
    return jsonResponse(createReservation({ state: 'seated', source: 'online' }));
  }

  if (pathname.includes('/reservations/') && pathname.endsWith('/confirm')) {
    return jsonResponse(createReservation({ state: 'confirmed', source: 'online' }));
  }

  if (pathname.includes('/reservations/') && init?.method === 'PATCH') {
    return jsonResponse(createReservation({ state: 'confirmed', source: 'operator', seatName: 'PC-02' }));
  }

  if (pathname.endsWith('/reservations')) {
    return jsonResponse(createReservationSearch());
  }

  // Таймлайн сессий: экран «Клиенты» тянет его для полосы «играет сейчас» (best-effort).
  if (pathname.endsWith('/sessions')) {
    return jsonResponse({ sessions: [] });
  }

  if (pathname.endsWith('/pos/categories') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createPosCategory(body));
  }

  // Справочник категорий филиала: имя категории живёт только здесь, у товара есть `categoryId`.
  if (pathname.endsWith('/pos/categories')) {
    return jsonResponse([createPosCategory()]);
  }

  if (pathname.includes('/pos/products/') && pathname.endsWith('/barcodes') && (!init?.method || init.method === 'GET')) {
    return jsonResponse([]);
  }

  if (pathname.includes('/pos/products/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    const productId = pathname.split('/').at(-1);
    return jsonResponse(createPosProduct({ ...body, productId }));
  }

  if (pathname.endsWith('/pos/products') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createPosProduct(body));
  }

  if (pathname.endsWith('/pos/catalog')) {
    return jsonResponse(createPosCatalog());
  }

  if (pathname.endsWith('/inventory/stock-movements') && init?.method !== 'POST') {
    return jsonResponse(createStockMovements());
  }

  if (pathname.endsWith('/inventory/stock-movements') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createStockMovement(body));
  }

  if (pathname.endsWith('/shifts/revenue/current')) {
    return jsonResponse(createCurrentShiftRevenue());
  }

  if (/\/shifts\/[^/]+\/revenue$/.test(pathname)) {
    return jsonResponse(createCurrentShiftRevenue());
  }

  if (pathname.endsWith('/close-context')) {
    return jsonResponse({ toleranceMinorUnits: 1000, signers: [] });
  }

  if (pathname.endsWith('/shifts/current/sales')) {
    return jsonResponse(createSalesReport());
  }

  if (pathname.endsWith('/shifts/revenue')) {
    return jsonResponse({ shifts: [], limit: 20 });
  }

  if (pathname.endsWith('/shifts/current')) {
    return jsonResponse(createCurrentShift());
  }

  if (pathname.endsWith('/shifts/open') && init?.method === 'POST') {
    return jsonResponse(createCurrentShift());
  }

  if (pathname.includes('/shifts/') && pathname.endsWith('/cash-movements') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createCashMovement(body));
  }

  if (pathname.includes('/shifts/') && pathname.endsWith('/close') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createClosedShift(body));
  }

  if (pathname.endsWith('/reports/sales')) {
    return jsonResponse(createSalesReport());
  }

  if (pathname.endsWith('/reports/gameplay-time')) {
    return jsonResponse({
      rows: [], limit: 200, totalDurationSeconds: 7200,
      totalPackageSeconds: 0, totalBonusSeconds: 0,
      gameplayRevenueTotal: { currencyCode: 'TJS', minorUnits: 3000 }
    });
  }

  if (pathname.endsWith('/reports/cash-operations')) {
    return jsonResponse(createCashReport());
  }

  if (pathname.endsWith('/reports/shifts')) {
    return jsonResponse(createShiftReport());
  }

  if (pathname.endsWith('/reports/operator-actions')) {
    return jsonResponse({ rows: [], limit: 50 });
  }

  if (pathname.endsWith('.csv')) {
    return new Response('csv', { status: 200 });
  }

  if (pathname.includes('/receipts/')) {
    return jsonResponse(createReceipt());
  }

  if (pathname.endsWith('/pos/sales') && init?.method === 'POST') {
    return jsonResponse(createPosSale('draft'));
  }

  if (pathname.endsWith('/settlements')) {
    return jsonResponse(createPosSale('paid'));
  }

  if (pathname.includes('/pos/sales/') && pathname.endsWith('/refunds')) {
    return jsonResponse(createPosSale('refunded'));
  }

  if (pathname.includes('/pos/sales/') && pathname.endsWith('/void')) {
    return jsonResponse(createPosSale('voided'));
  }

  if (pathname.includes('/pos/sales/') && init?.method !== 'POST') {
    return jsonResponse(createPosSale('paid'));
  }

  if (pathname.endsWith('/players') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createPlayerAccount(body));
  }

  if (pathname.endsWith('/players')) {
    return jsonResponse(createPlayers());
  }

  if (pathname.endsWith('/ledger')) {
    const url = new URL(String(input));
    const entryType = url.searchParams.get('entryType');
    const all = [
      { ledgerEntryId: '13131313-1313-1313-1313-131313131313', organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08', branchId: 'acfc0212-967f-4d84-94be-9003387b09c2', playerAccountId: '12121212-1212-1212-1212-121212121212', sessionId: null, playerPackageId: null, entryType: 'top_up', accountType: 'wallet', amount: { currencyCode: 'TJS', minorUnits: 20000 }, quantitySeconds: 0, description: 'Пополнение кошелька', reason: 'Касса', reversesLedgerEntryId: null, createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', createdAtUtc: '2026-05-21T09:00:00Z' },
      { ledgerEntryId: '14141414-1414-1414-1414-141414141414', organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08', branchId: 'acfc0212-967f-4d84-94be-9003387b09c2', playerAccountId: '12121212-1212-1212-1212-121212121212', sessionId: null, playerPackageId: null, entryType: 'gameplay_charge', accountType: 'wallet', amount: { currencyCode: 'TJS', minorUnits: -1200 }, quantitySeconds: 0, description: 'Списание за игру', reason: 'Сессия', reversesLedgerEntryId: null, createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134', createdAtUtc: '2026-05-21T08:00:00Z' }
    ];
    const items = entryType ? all.filter((e) => e.entryType === entryType) : all;
    return jsonResponse({ items, nextCursor: null });
  }

  if (pathname.endsWith('/wallet-summary')) {
    if (pathname.includes('/players/34343434-3434-3434-3434-343434343434/')) {
      return jsonResponse(createWalletSummary({
        playerAccountId: '34343434-3434-3434-3434-343434343434',
        walletBalance: { currencyCode: 'TJS', minorUnits: 0 },
        debtBalance: { currencyCode: 'TJS', minorUnits: 3500 },
        recentEntries: []
      }));
    }

    return jsonResponse(createWalletSummary());
  }

  if (pathname.includes('/players/') && pathname.endsWith('/wallet/top-ups') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createWalletSummary({
      walletBalance: body.amount
    }));
  }

  if (pathname.includes('/players/') && pathname.endsWith('/debts/payments') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createWalletSummary({
      debtBalance: { currencyCode: body.amount.currencyCode, minorUnits: 0 }
    }));
  }

  if (pathname.endsWith('/profile') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createBranchProfile(body));
  }

  if (pathname.endsWith('/profile')) {
    return jsonResponse(createBranchProfile());
  }

  if (pathname.includes('/branches/') && !pathname.includes('/updates/') && pathname.includes('/packages/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    const packageDefinitionId = pathname.split('/').at(-1);
    return jsonResponse(createPackageDefinition({ ...body, packageDefinitionId }));
  }

  if (pathname.includes('/branches/') && !pathname.includes('/updates/') && pathname.endsWith('/packages') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createPackageDefinition(body));
  }

  if (!pathname.includes('/updates/') && pathname.endsWith('/packages')) {
    return jsonResponse(createPlayerPackages());
  }

  if (pathname.endsWith('/staff/invites') && init?.method === 'POST') {
    return jsonResponse(createStaffInvite());
  }

  if (pathname.includes('/staff/') && pathname.endsWith('/profile') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createStaffUser({
      staffUserId: pathname.split('/').at(-2),
      userName: body.userName,
      displayName: body.displayName
    }));
  }

  if (pathname.includes('/staff/') && pathname.endsWith('/state') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createStaffUser({
      staffUserId: pathname.split('/').at(-2),
      isActive: body.isActive
    }));
  }

  if (pathname.includes('/staff/') && pathname.endsWith('/password-reset') && init?.method === 'POST') {
    return jsonResponse(createStaffUser({
      staffUserId: pathname.split('/').at(-2)
    }));
  }

  if (pathname.includes('/staff/') && pathname.endsWith('/roles') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createStaffUser({
      staffUserId: pathname.split('/').at(-2),
      roleNames: body.roleNames
    }));
  }

  if (pathname.includes('/money-actions/') && pathname.endsWith('/approve') && init?.method === 'POST') {
    return jsonResponse({ outcome: 'approved' });
  }

  if (pathname.includes('/money-actions/') && pathname.endsWith('/reject') && init?.method === 'POST') {
    return jsonResponse({ outcome: 'rejected' });
  }

  if (pathname.endsWith('/money-actions') && init?.method !== 'POST') {
    return jsonResponse(createMoneyActionRequests());
  }

  if (pathname.endsWith('/staff')) {
    return jsonResponse(createStaffUsers());
  }

  if (pathname.endsWith('/layout/zones') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createZone(body));
  }

  if (pathname.includes('/layout/zones/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createZone({
      zoneId: pathname.split('/').at(-1),
      ...body
    }));
  }

  if (pathname.includes('/layout/zones/') && init?.method === 'DELETE') {
    return new Response(null, { status: 204 });
  }

  if (pathname.endsWith('/layout/seats') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createSeat(body));
  }

  if (pathname.includes('/layout/seats/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createSeat({
      seatId: pathname.split('/').at(-1),
      ...body
    }));
  }

  if (pathname.includes('/layout/seats/') && init?.method === 'DELETE') {
    return new Response(null, { status: 204 });
  }

  if (pathname.endsWith('/layout/zones')) {
    return jsonResponse(createZones());
  }

  if (pathname.endsWith('/seat-assignment') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    const parts = pathname.split('/');
    return jsonResponse(createDeviceSeatAssignment({
      deviceId: parts[parts.length - 2],
      seatId: body.seatId
    }));
  }

  if (pathname.endsWith('/devices') && pathname.includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/branches/') && init?.method !== 'POST') {
    return jsonResponse(createDeviceInventory());
  }

  if (pathname.includes('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/devices/') && !pathname.includes('/commands') && init?.method !== 'POST') {
    const parts = pathname.split('/');
    const deviceId = parts[parts.length - 1];
    return jsonResponse(createDeviceDetail({
      deviceId,
      machineName: deviceId === '44444444-4444-4444-8444-444444444444' ? 'PC-03' : 'PC-02'
    }));
  }

  if (pathname.endsWith('/diagnostics')) {
    return jsonResponse(createDiagnostics());
  }

  if (pathname.endsWith('/updates/packages') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createUpdatePackage(body));
  }

  if (pathname.includes('/updates/packages/') && pathname.endsWith('/state') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    const parts = pathname.split('/');
    return jsonResponse(createUpdatePackage({
      updatePackageId: parts[parts.length - 2],
      state: body.state
    }));
  }

  if (pathname.endsWith('/updates/rollouts') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createUpdateRollout(body));
  }

  if (pathname.includes('/updates/rollouts/') && pathname.endsWith('/state') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    const parts = pathname.split('/');
    return jsonResponse(createUpdateRollout({
      updateRolloutId: parts[parts.length - 2],
      state: body.state
    }));
  }

  if (pathname.endsWith('/updates/rollouts')) {
    return jsonResponse(createRollouts());
  }

  if (pathname.endsWith('/tariffs/options')) {
    return jsonResponse(createTariffs());
  }

  if (pathname.endsWith('/tariffs') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createTariff(body));
  }

  if (pathname.includes('/tariffs/') && pathname.endsWith('/versions') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    const parts = pathname.split('/');
    return jsonResponse(createTariffVersion({
      ...body,
      tariffId: parts[parts.length - 2]
    }));
  }

  if (pathname.includes('/tariffs/') && pathname.includes('/versions/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    const parts = pathname.split('/');
    return jsonResponse(createTariffVersion({
      ...body,
      tariffId: parts[parts.length - 3],
      tariffVersionId: parts.at(-1),
      retiredAtUtc: body.isActive === false ? '2026-05-22T10:00:00Z' : null
    }));
  }

  if (pathname.includes('/tariffs/') && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body));
    return jsonResponse(createTariff({
      ...body,
      tariffId: pathname.split('/').at(-1)
    }));
  }

  if (pathname.endsWith('/packages/options')) {
    return jsonResponse(createPackageOptions());
  }

  if (pathname.endsWith('/audit')) {
    return jsonResponse(createAudit());
  }

  if (pathname.endsWith('/api/organizations/0c04d6c0-bfa8-4e26-9263-fc0d307d0f08/loyalty-settings')) {
    if (init?.method === 'POST') {
      return jsonResponse(JSON.parse(String(init.body)));
    }
    return jsonResponse({
      topUpEnabled: false,
      topUpPercentBasisPoints: 0,
      shopEnabled: false,
      shopPercentBasisPoints: 0,
      sessionEnabled: false,
      sessionPercentBasisPoints: 0,
      cashbackCapMinorUnits: 0,
      minimumSourceMinorUnits: 0
    });
  }

  return jsonResponse({ ok: true });
}

function seedStoredOperatorConnection(overrides: Record<string, unknown> = {}) {
  localStorage.setItem(
    'afk4.organization-admin.connection',
    JSON.stringify({
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      organizationSlug: 'afk4-dushanbe',
      organizationName: 'AFK4 Dushanbe',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      branchSlug: 'central',
      branchName: 'Central',
      branchCity: 'Dushanbe',
      storedAtUtc: '2026-05-23T10:00:00Z',
      ...overrides
    })
  );
}

// Аутентификация (загрузка/refresh/sign-in/sign-out) больше не идёт через нативный мост — она
// теперь HTTP (см. mockPlatformFetch выше) и sessionStorage (staffSessionStore). Эта функция:
// 1) сеет sessionStorage напрямую (как это делает writeStoredSession при реальном входе), чтобы
//    восстановление сессии при монтировании App нашло её без обращения к window.chrome;
// 2) настраивает authRefreshOverride — что должен ответить silent-refresh при восстановлении
//    (та же сессия по умолчанию, другая — если передан отдельный refreshSession, отказ — если
//    в failedRequests явно указан 'auth:refresh', как в старом bridge-контракте).
// Мост (window.chrome.webview) остаётся только для оконных команд и подключения клуба/филиала —
// то, что реально всё ещё нативное.
function installSessionBridge(
  loadSession: ReturnType<typeof createSession> | null = createSession(),
  refreshSession: ReturnType<typeof createSession> | null = loadSession,
  options: {
    failedRequests?: Record<string, string>;
    loadConnection?: Record<string, unknown> | null;
    // 5xx/network-стиль сбой silent-refresh — отличается от `failedRequests['auth:refresh']`
    // (честный 401): проверяет ветку IMP-1, где транзиентный сбой НЕ должен стирать сессию.
    authRefreshServerError?: boolean;
  } = {}
) {
  if (loadSession !== null) {
    sessionStorage.setItem('afk4.staff.session', JSON.stringify(loadSession));
  } else {
    sessionStorage.removeItem('afk4.staff.session');
  }

  authRefreshOverride = options.authRefreshServerError
    ? { kind: 'reject-server-error' }
    : options.failedRequests?.['auth:refresh'] !== undefined
      ? { kind: 'reject' }
      : refreshSession !== null
        ? { kind: 'session', session: refreshSession }
        : null;

  const listeners = new Set<(event: HostBridgeMessageEvent) => void>();
  const requests: string[] = [];
  const connectionSaves: Array<Record<string, unknown>> = [];
  let connectionState: Record<string, unknown> | null = options.loadConnection ?? null;
  window.chrome = {
    webview: {
      postMessage: (message: unknown) => {
        const request = message as { type: string; requestId: string; payload?: unknown };
        requests.push(request.type);
        let payload: unknown = null;

        if (request.type === 'connection:loadConnection') {
          payload = connectionState;
        }

        if (request.type === 'connection:saveConnection') {
          const incoming = (request.payload ?? {}) as Record<string, unknown>;
          connectionSaves.push(incoming);
          connectionState = incoming;
          payload = incoming;
        }

        if (request.type === 'connection:clearConnection') {
          connectionState = null;
          payload = { cleared: true };
        }

        queueMicrotask(() => {
          const failedMessage = options.failedRequests?.[request.type];
          for (const listener of listeners) {
            listener({
              data: {
                type: 'host:response',
                requestId: request.requestId,
                ok: failedMessage === undefined,
                payload: failedMessage === undefined ? payload : null,
                error: failedMessage === undefined
                  ? undefined
                  : { code: 'auth_failed', message: failedMessage }
              }
            });
          }
        });
      },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener)
    }
  };

  return { requests, connectionSaves };
}

function buildStoredConnection(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    organizationSlug: 'afk4-dushanbe',
    organizationName: 'AFK4 Dushanbe',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    branchSlug: 'central',
    branchName: 'Central',
    branchCity: 'Dushanbe',
    storedAtUtc: '2026-05-23T10:00:00Z',
    ...overrides
  };
}

const allOperatorPermissions = [
  'organization.floor_map.view',
  'organization.sessions.start',
  'organization.sessions.extend',
  'organization.sessions.transfer',
  'organization.sessions.end',
  'organization.players.view',
  'organization.players.create',
  'organization.billing.view',
  'organization.billing.wallet.top_up',
  'organization.billing.debt.pay',
  'organization.packages.view',
  'organization.packages.manage',
  'organization.packages.purchase',
  'organization.shifts.view',
  'organization.shifts.open',
  'organization.shifts.close',
  'organization.shifts.cash.manage',
  'organization.reports.view',
  'organization.reservations.view',
  'organization.reservations.manage',
  'organization.pos.sales.create',
  'organization.pos.sales.pay',
  'organization.pos.sales.refund',
  'organization.pos.sales.void',
  'organization.inventory.view',
  'organization.inventory.stock.manage',
  'organization.pos.catalog.manage',
  'organization.shop.orders.serve',
  'organization.shop.orders.manage',
  'organization.receipts.view',
  'organization.diagnostics.view',
  'organization.identity.branch_staff.manage',
  'organization.identity.roles.manage',
  'organization.layout.manage',
  'organization.devices.seat_assignment.assign',
  'organization.devices.detail.view',
  'organization.devices.commands.dispatch',
  'organization.devices.credentials.rotate',
  'organization.devices.credentials.revoke',
  'organization.tariffs.manage',
  'organization.tariffs.view',
  'organization.updates.status.view',
  'organization.updates.packages.manage',
  'organization.updates.rollouts.manage',
  'organization.devices.commands.status.view',
  'organization.audit.view',
  'organization.billing.money_action.approve',
  'organization.branches.settings.manage',
  'organization.payments.gateways.manage',
  'organization.loyalty.settings.manage',
  'organization.news.manage'
];

// Сессия по умолчанию живая. Раньше срок токена в фикстуре стоял в прошлом, и каждый запрос
// Панели продлевал его (мок отвечал той же просроченной сессией — продления шли без конца).
// Продление — одно на модуль и переживает тест: оставшееся в пути к концу теста дочитывалось
// уже настоящим fetch (ECONNREFUSED), а следующий тест подхватывал его отказ и так и не
// загружался. Просроченный токен — только там, где проверяют само продление.
const EXPIRED_ACCESS_TOKEN = { accessTokenExpiresAtUtc: '2026-05-14T10:00:00Z' };

function createSession(overrides: Record<string, unknown> = {}) {
  return {
    staffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    displayName: 'Cashier One',
    accessToken: 'access-token',
    accessTokenExpiresAtUtc: '2999-01-01T00:00:00Z',
    refreshToken: 'refresh-token',
    refreshTokenExpiresAtUtc: '2999-01-02T00:00:00Z',
    branchIds: ['acfc0212-967f-4d84-94be-9003387b09c2'],
    activeBranchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    permissions: allOperatorPermissions,
    ...overrides
  };
}

function createFloorMap() {
  return {
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    branchName: 'AFK4 Dushanbe · зал A',
    seats: [
      {
        seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        seatName: 'PC-01',
        zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        zoneName: 'Зал A',
        sortOrder: 10,
        state: 'Active',
        deviceId: '11111111-1111-1111-1111-111111111111',
        deviceName: 'PC-01',
        isDeviceOnline: true,
        isDeviceLocked: false,
        lastHeartbeatAtUtc: '2026-05-21T10:00:00Z',
        agentVersion: '0.4',
        shellVersion: '0.4',
        activeSessionId: '22222222-2222-2222-2222-222222222222',
        sessionVersion: 7,
        remainingSeconds: 2580
      },
      {
        seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        seatName: 'PC-02',
        zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        zoneName: 'Зал A',
        sortOrder: 20,
        state: 'Locked',
        deviceId: '33333333-3333-3333-3333-333333333333',
        deviceName: 'PC-02',
        isDeviceOnline: true,
        isDeviceLocked: true,
        lastHeartbeatAtUtc: '2026-05-21T10:00:00Z',
        agentVersion: '0.4',
        shellVersion: '0.4',
        activeSessionId: null,
        remainingSeconds: null
      }
    ]
  };
}

function createFloorMapWithPc01(overrides: Partial<ReturnType<typeof createFloorMap>['seats'][number]>) {
  const floorMap = createFloorMap();
  return {
    ...floorMap,
    seats: [
      {
        ...floorMap.seats[0],
        ...overrides
      },
      ...floorMap.seats.slice(1)
    ]
  };
}

function createSessionCommandResponse(type: string, deviceId: string) {
  return {
    idempotencyKey: 'test-idempotency-key',
    session: {
      sessionId: '22222222-2222-2222-2222-222222222222',
      deviceId
    },
    deviceCommands: [
      {
        commandId: '44444444-4444-4444-4444-444444444444',
        deviceId,
        type,
        status: 'pending',
        message: 'Queued for Agent',
        createdAtUtc: '2026-05-21T10:00:00Z',
        updatedAtUtc: '2026-05-21T10:00:00Z'
      }
    ]
  };
}

function createDeviceCommandStatus(type: string, message: string) {
  return {
    deviceId: type === 'lock'
      ? '11111111-1111-1111-1111-111111111111'
      : '33333333-3333-3333-3333-333333333333',
    commandId: '44444444-4444-4444-4444-444444444444',
    type,
    status: 'pending',
    message,
    createdAtUtc: '2026-05-21T10:00:00Z',
    updatedAtUtc: '2026-05-21T10:00:01Z'
  };
}

function createDeviceCommand(type: string, payload: Record<string, string>) {
  return {
    commandId: '56565656-5656-5656-5656-565656565656',
    type,
    payload,
    createdAtUtc: '2026-05-21T10:00:00Z'
  };
}

function createDeviceCommandHistory() {
  return [
    {
      deviceId: '33333333-3333-3333-3333-333333333333',
      commandId: '78787878-7878-7878-8787-787878787878',
      type: 'lock',
      status: 'Failed',
      message: 'Agent timeout',
      createdAtUtc: '2026-05-21T09:50:00Z',
      updatedAtUtc: '2026-05-21T09:51:00Z'
    },
    {
      deviceId: '33333333-3333-3333-3333-333333333333',
      commandId: '79797979-7979-7979-8797-797979797979',
      type: 'unlock',
      status: 'Completed',
      message: 'Unlocked by operator',
      createdAtUtc: '2026-05-21T09:40:00Z',
      updatedAtUtc: '2026-05-21T09:41:00Z'
    }
  ];
}

function createBranchDeviceCommandHistory() {
  return [
    {
      deviceId: '44444444-4444-4444-8444-444444444444',
      commandId: '90909090-9090-9090-9090-909090909090',
      type: 'refresh-session-lease',
      status: 'Completed',
      message: 'Branch lease refreshed',
      createdAtUtc: '2026-05-21T09:55:00Z',
      updatedAtUtc: '2026-05-21T09:56:00Z'
    },
    ...createDeviceCommandHistory()
  ];
}

function createDashboardSummary() {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    fromUtc: '2026-05-21T00:00:00Z',
    toUtc: '2026-05-21T23:59:59Z',
    generatedAtUtc: '2026-05-21T12:00:00Z',
    shift: {
      shiftId: '66666666-6666-6666-6666-666666666666',
      state: 'open',
      openedAtUtc: '2026-05-21T08:00:00Z',
      openedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
      expectedCash: { currencyCode: 'TJS', minorUnits: 112000 }
    },
    revenue: {
      posNetSales: { currencyCode: 'TJS', minorUnits: 1200 },
      gameplayRevenue: { currencyCode: 'TJS', minorUnits: 4800 },
      totalRevenue: { currencyCode: 'TJS', minorUnits: 6000 },
      posCheckCount: 1,
      newPlayerCount: 1
    },
    utilization: {
      totalSeats: 2,
      activeSessions: 1,
      endingSessions: 0,
      onlineDevices: 2,
      offlineDevices: 0,
      sessionStarts: 2,
      utilizationPercent: 50
    },
    alertPressure: {
      pendingCommands: 0,
      failedCommands: 1,
      offlineDevices: 0,
      endingSessions: 0,
      totalAlerts: 1
    },
    reservations: {
      activeReservations: 0,
      availableSlots: 1,
      source: 'floor-map-availability'
    },
    focusQueue: [
      {
        tone: 'blocking',
        target: 'PC-02',
        title: 'lock Failed',
        detail: 'Agent did not confirm lock.',
        seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        deviceId: '33333333-3333-3333-3333-333333333333',
        createdAtUtc: '2026-05-21T10:00:00Z',
        sourceType: 'device-command'
      }
    ],
    recentPayments: [
      {
        paymentId: '19191919-1919-1919-1919-191919191919',
        posSaleId: '99999999-9999-9999-9999-999999999999',
        shiftId: '66666666-6666-6666-6666-666666666666',
        createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        paymentKind: 'payment',
        paymentMethod: 'cash',
        amount: { currencyCode: 'TJS', minorUnits: 1200 },
        createdAtUtc: '2026-05-21T09:01:00Z'
      }
    ]
  };
}

function createReservationSearch() {
  return {
    reservations: [
      createReservation({ state: 'pending', source: 'online' })
    ],
    limit: 40
  };
}

function createReservation(overrides: Record<string, unknown> = {}) {
  return {
    reservationId: '99999999-9999-9999-9999-999999999999',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    playerAccountId: null,
    seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    seatName: 'PC-01',
    zoneName: 'Main',
    customerName: 'Aziz P.',
    phoneNumber: '+992900000001',
    // Бронь на сегодня: лента показывает только то, что пересекает выбранные сутки.
    startsAtUtc: new Date(new Date().setHours(16, 0, 0, 0)).toISOString(),
    endsAtUtc: new Date(new Date().setHours(17, 0, 0, 0)).toISOString(),
    durationMinutes: 60,
    state: 'pending',
    source: 'online',
    note: 'online request',
    createdAtUtc: '2026-05-21T10:00:00Z',
    updatedAtUtc: '2026-05-21T10:00:00Z',
    cancelledAtUtc: null,
    cancelReason: '',
    ...overrides
  };
}

function createPosCatalog() {
  return [
    createPosProduct()
  ];
}

function createPosCategory(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: '88888888-8888-8888-8888-888888888888',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    name: 'Drinks',
    isActive: true,
    sortOrder: 0,
    createdAtUtc: '2026-05-21T08:00:00Z',
    ...overrides
  };
}

function createPosProduct(overrides: Record<string, unknown> = {}) {
  return {
    productId: '77777777-7777-7777-7777-777777777777',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    categoryId: '88888888-8888-8888-8888-888888888888',
    name: 'Cola 0.5',
    sku: 'COLA-05',
    price: { currencyCode: 'TJS', minorUnits: 1200 },
    trackStock: true,
    allowNegativeStock: false,
    isActive: true,
    stockOnHand: 12,
    createdAtUtc: '2026-05-21T08:00:00Z',
    ...overrides
  };
}

function createCurrentShift() {
  return {
    shiftId: '66666666-6666-6666-6666-666666666666',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    openedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    closedByStaffUserId: null,
    state: 'open',
    startingCash: { currencyCode: 'TJS', minorUnits: 100000 },
    countedCash: null,
    expectedCash: { currencyCode: 'TJS', minorUnits: 112000 },
    difference: { currencyCode: 'TJS', minorUnits: 0 },
    openingNote: 'test',
    closingNote: '',
    openedAtUtc: '2026-05-21T08:00:00Z',
    closedAtUtc: null
  };
}

function createCurrentShiftRevenue() {
  return {
    shiftId: '66666666-6666-6666-6666-666666666666',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    openedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    closedByStaffUserId: null,
    state: 'open',
    earned: {
      time: { currencyCode: 'TJS', minorUnits: 82000 },
      goods: { currencyCode: 'TJS', minorUnits: 41000 },
      noShow: { currencyCode: 'TJS', minorUnits: 0 },
      tournaments: { currencyCode: 'TJS', minorUnits: 0 },
      total: { currencyCode: 'TJS', minorUnits: 123000 }
    },
    inflow: {
      cash: { currencyCode: 'TJS', minorUnits: 90000 },
      nonCash: { currencyCode: 'TJS', minorUnits: 33000 },
      walletTopUps: { currencyCode: 'TJS', minorUnits: 15000 },
      directTotal: { currencyCode: 'TJS', minorUnits: 123000 }
    },
    cash: {
      starting: { currencyCode: 'TJS', minorUnits: 100000 },
      expected: { currencyCode: 'TJS', minorUnits: 190000 },
      counted: null,
      difference: null, cashSales: { currencyCode: 'TJS', minorUnits: 0 }, topUps: { currencyCode: 'TJS', minorUnits: 0 }, debtPayments: { currencyCode: 'TJS', minorUnits: 0 }, cashIn: { currencyCode: 'TJS', minorUnits: 0 }, cashOut: { currencyCode: 'TJS', minorUnits: 0 }
    },
    openedAtUtc: '2026-05-21T08:00:00Z',
    closedAtUtc: null
  };
}

function createClosedShift(overrides: Record<string, unknown> = {}) {
  return {
    ...createCurrentShift(),
    state: 'closed',
    countedCash: { currencyCode: 'TJS', minorUnits: 112000 },
    difference: { currencyCode: 'TJS', minorUnits: 0 },
    closingNote: 'Смена закрыта оператором',
    closedAtUtc: '2026-05-21T18:00:00Z',
    ...overrides
  };
}

function createCashMovement(overrides: Record<string, unknown> = {}) {
  return {
    cashMovementId: 'bbbbbbbb-0000-0000-0000-000000000001',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    shiftId: '66666666-6666-6666-6666-666666666666',
    createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    movementType: 'cash_in',
    amount: { currencyCode: 'TJS', minorUnits: 1000 },
    reason: 'Размен кассы',
    createdAtUtc: '2026-05-21T11:00:00Z',
    ...overrides
  };
}

function createStockMovement(overrides: Record<string, unknown> = {}) {
  return {
    stockMovementId: 'cccccccc-0000-0000-0000-000000000001',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    productId: '77777777-7777-7777-7777-777777777777',
    movementType: 'adjustment',
    quantityDelta: -3,
    unitCost: { currencyCode: 'TJS', minorUnits: 0 },
    reason: 'Коррекция остатков после пересчёта',
    createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    createdAtUtc: '2026-05-21T11:05:00Z',
    ...overrides
  };
}

function createStockMovements() {
  return [
    createStockMovement()
  ];
}

function createPosSale(state: string) {
  return {
    posSaleId: '99999999-9999-9999-9999-999999999999',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    shiftId: '66666666-6666-6666-6666-666666666666',
    state,
    lines: [
      {
        productId: '77777777-7777-7777-7777-777777777777',
        productName: 'Cola 0.5',
        quantity: 1,
        unitPrice: { currencyCode: 'TJS', minorUnits: 1200 },
        lineTotal: { currencyCode: 'TJS', minorUnits: 1200 }
      }
    ],
    total: { currencyCode: 'TJS', minorUnits: 1200 },
    createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    createdAtUtc: '2026-05-21T09:00:00Z',
    paidAtUtc: state === 'paid' ? '2026-05-21T09:01:00Z' : null,
    refundedAtUtc: state === 'refunded' ? '2026-05-21T09:05:00Z' : null,
    voidedAtUtc: state === 'voided' ? '2026-05-21T09:03:00Z' : null,
    latestReceipt: state === 'paid'
      ? createReceipt()
      : state === 'refunded'
        ? createReceipt({
          receiptId: '22222222-2222-2222-2222-222222222222',
          receiptNumber: 'REF-20260521-0001',
          receiptType: 'refund'
        })
        : null
  };
}

function createReceipt(overrides: Record<string, unknown> = {}) {
  return {
    receiptId: '11111111-1111-1111-1111-111111111111',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    posSaleId: '99999999-9999-9999-9999-999999999999',
    receiptNumber: 'POS-20260521-0001',
    receiptType: 'sale',
    total: { currencyCode: 'TJS', minorUnits: 1200 },
    createdAtUtc: '2026-05-21T09:01:00Z',
    ...overrides
  };
}

function createSalesReport() {
  return {
    rows: [
      {
        posSaleId: '99999999-9999-9999-9999-999999999999',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        shiftId: '66666666-6666-6666-6666-666666666666',
        createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        state: 'paid',
        total: { currencyCode: 'TJS', minorUnits: 1200 },
        paidAmount: { currencyCode: 'TJS', minorUnits: 1200 },
        refundAmount: { currencyCode: 'TJS', minorUnits: 0 },
        lineCount: 1,
        itemQuantity: 1,
        createdAtUtc: '2026-05-21T09:00:00Z',
        paidAtUtc: '2026-05-21T09:01:00Z',
        refundedAtUtc: null,
        voidedAtUtc: null
      },
      {
        posSaleId: '88888888-8888-8888-8888-888888888888',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        shiftId: '66666666-6666-6666-6666-666666666666',
        createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        state: 'paid',
        total: { currencyCode: 'TJS', minorUnits: 2500 },
        paidAmount: { currencyCode: 'TJS', minorUnits: 2500 },
        refundAmount: { currencyCode: 'TJS', minorUnits: 0 },
        lineCount: 2,
        itemQuantity: 2,
        createdAtUtc: '2026-05-21T09:10:00Z',
        paidAtUtc: '2026-05-21T09:11:00Z',
        refundedAtUtc: null,
        voidedAtUtc: null
      }
    ],
    limit: 8,
    grossSalesTotal: { currencyCode: 'TJS', minorUnits: 1200 },
    refundsTotal: { currencyCode: 'TJS', minorUnits: 0 },
    netSalesTotal: { currencyCode: 'TJS', minorUnits: 1200 }
  };
}

function createCashReport() {
  return {
    rows: [
      {
        operationId: 'aaaaaaaa-0000-0000-0000-000000000001',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        shiftId: '66666666-6666-6666-6666-666666666666',
        createdByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        sourceType: 'shift',
        operationType: 'opening',
        cashImpact: { currencyCode: 'TJS', minorUnits: 100000 },
        reason: 'test',
        createdAtUtc: '2026-05-21T08:00:00Z'
      }
    ],
    limit: 8,
    cashInTotal: { currencyCode: 'TJS', minorUnits: 100000 },
    cashOutTotal: { currencyCode: 'TJS', minorUnits: 0 },
    netCashTotal: { currencyCode: 'TJS', minorUnits: 100000 }
  };
}

function createShiftReport() {
  return {
    rows: [
      {
        shiftId: '66666666-6666-6666-6666-666666666666',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        openedByStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        closedByStaffUserId: null,
        state: 'open',
        startingCash: { currencyCode: 'TJS', minorUnits: 100000 },
        cashMovementsTotal: { currencyCode: 'TJS', minorUnits: 0 },
        posCashPaymentsTotal: { currencyCode: 'TJS', minorUnits: 1200 },
        posRefundsTotal: { currencyCode: 'TJS', minorUnits: 0 },
        billingCashImpactTotal: { currencyCode: 'TJS', minorUnits: 0 },
        expectedCash: { currencyCode: 'TJS', minorUnits: 112000 },
        countedCash: null,
        difference: { currencyCode: 'TJS', minorUnits: 0 },
        openedAtUtc: '2026-05-21T08:00:00Z',
        closedAtUtc: null
      }
    ],
    limit: 6
  };
}

function createPlayers() {
  return [
    {
      playerAccountId: '12121212-1212-1212-1212-121212121212',
      displayName: 'Madina S.',
      phoneNumber: '+992 90 555 22 11',
      walletBalanceMinorUnits: 46000,
      debtBalanceMinorUnits: 0,
      activePackageCount: 1,
      isActive: true
    },
    {
      playerAccountId: '34343434-3434-3434-3434-343434343434',
      displayName: 'Olim K.',
      phoneNumber: '+992 90 111 22 33',
      walletBalanceMinorUnits: 0,
      debtBalanceMinorUnits: 3500,
      activePackageCount: 0,
      isActive: true
    }
  ];
}

function createWalletSummary(overrides: Record<string, unknown> = {}) {
  return {
    playerAccountId: '12121212-1212-1212-1212-121212121212',
    walletBalance: { currencyCode: 'TJS', minorUnits: 46000 },
    heldBalance: { currencyCode: 'TJS', minorUnits: 0 },
    debtBalance: { currencyCode: 'TJS', minorUnits: 0 },
    recentEntries: [
      {
        ledgerEntryId: '13131313-1313-1313-1313-131313131313',
        entryType: 'top_up',
        amount: { currencyCode: 'TJS', minorUnits: 20000 },
        createdAtUtc: '2026-05-21T09:00:00Z'
      }
    ],
    ...overrides
  };
}

function createPlayerPackages() {
  return [
    createPlayerPackage()
  ];
}

function createPlayerPackage(overrides: Record<string, unknown> = {}) {
  return {
    playerPackageId: '19191919-1919-1919-1919-191919191919',
    playerAccountId: '12121212-1212-1212-1212-121212121212',
    packageDefinitionId: 'abababab-abab-abab-abab-abababababab',
    name: 'Night 5h',
    remainingIncludedSeconds: 10800,
    remainingBonusSeconds: 0,
    state: 'active',
    expiresAtUtc: '2026-05-22T10:00:00Z',
    ...overrides
  };
}

function createPlayerAccount(overrides: Record<string, unknown> = {}) {
  return {
    playerAccountId: '45454545-4545-4545-4545-454545454545',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    displayName: 'New Client',
    phoneNumber: '+992 90 777 88 99',
    walletBalanceMinorUnits: 0,
    debtBalanceMinorUnits: 0,
    activePackageCount: 0,
    isActive: true,
    createdAtUtc: '2026-05-21T12:40:00Z',
    ...overrides
  };
}

function createPackageOptions() {
  return [
    {
      packageDefinitionId: 'abababab-abab-abab-abab-abababababab',
      name: 'Night 5h',
      currencyCode: 'TJS',
      priceMinorUnits: 25000,
      includedSeconds: 18000,
      bonusSeconds: 0,
      expiresAfterDays: 30
    },
    {
      packageDefinitionId: 'cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd',
      name: 'Morning 2h',
      currencyCode: 'TJS',
      priceMinorUnits: 12000,
      includedSeconds: 7200,
      bonusSeconds: 1800,
      expiresAfterDays: 14
    }
  ];
}

function createPackageDefinition(overrides: Record<string, unknown> = {}) {
  return {
    packageDefinitionId: 'abababab-abab-abab-abab-abababababab',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    name: 'Night 5h',
    price: { currencyCode: 'TJS', minorUnits: 25000 },
    includedSeconds: 18000,
    bonusSeconds: 1800,
    expiresAfterDays: 30,
    isActive: true,
    createdAtUtc: '2026-05-21T12:00:00Z',
    ...overrides
  };
}

function createStaffUsers() {
  return [
    createStaffUser({
      staffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
      userName: 'cashier',
      displayName: 'Cashier One',
      roleNames: ['operator']
    })
  ];
}

function createMoneyActionRequests() {
  return {
    requests: [
      {
        moneyActionRequestId: '77777777-7777-7777-7777-777777777777',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        shiftId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        actionType: 'refund',
        requestedByStaffUserId: '9a1b2c3d-0000-4000-8000-000000000001',
        amountMinorUnits: 12000,
        currencyCode: 'TJS',
        reason: 'Клиент отменил заказ',
        state: 'pending',
        createdAtUtc: '2026-06-03T08:00:00Z',
        expiresAtUtc: '2026-06-04T08:00:00Z'
      }
    ]
  };
}

function createBranchProfile(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    name: 'AFK4 Dushanbe',
    city: 'Dushanbe',
    createdAtUtc: '2026-05-21T08:00:00Z',
    ...overrides
  };
}

function createStaffInvite(overrides: Record<string, unknown> = {}) {
  return {
    staffInviteId: 'b6f1f2a0-1111-2222-3333-444455556666',
    code: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4.deadbeef',
    expiresAtUtc: '2026-06-08T08:00:00Z',
    ...overrides
  };
}

function createStaffUser(overrides: Record<string, unknown> = {}) {
  return {
    staffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    userName: 'cashier',
    displayName: 'Cashier One',
    isActive: true,
    roleNames: ['operator'],
    createdAtUtc: '2026-05-21T08:00:00Z',
    ...overrides
  };
}

function createZone(overrides: Record<string, unknown> = {}) {
  return {
    zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    name: 'Зал A',
    sortOrder: 10,
    createdAtUtc: '2026-05-21T08:00:00Z',
    seats: [],
    ...overrides
  };
}

function createSeat(overrides: Record<string, unknown> = {}) {
  return {
    seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    name: 'PC-01',
    sortOrder: 10,
    createdAtUtc: '2026-05-21T08:00:00Z',
    ...overrides
  };
}

function createZones() {
  return [
    {
      zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      name: 'Зал A',
      sortOrder: 10,
      createdAtUtc: '2026-05-21T08:00:00Z',
      seats: [
        {
          seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
          branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
          zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
          name: 'PC-01',
          sortOrder: 10,
          createdAtUtc: '2026-05-21T08:00:00Z'
        }
      ]
    }
  ];
}

function createDeviceSeatAssignment(overrides: Record<string, unknown> = {}) {
  return {
    deviceSeatAssignmentId: '21212121-2121-2121-2121-212121212121',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    deviceId: '33333333-3333-3333-3333-333333333333',
    attachedAtUtc: '2026-05-21T09:30:00Z',
    detachedAtUtc: null,
    ...overrides
  };
}

function createDeviceInventory() {
  return [
    {
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      deviceId: '33333333-3333-3333-3333-333333333333',
      machineName: 'PC-02',
      agentVersion: '0.1.14',
      shellVersion: '0.1.14',
      enrolledAtUtc: '2026-05-21T08:30:00Z',
      lastHeartbeatAtUtc: '2026-05-21T09:30:00Z',
      isOnline: true,
      isLocked: true,
      seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      seatName: 'PC-01',
      zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      zoneName: 'Зал A',
      activeCredentialCount: 1,
      installedAppCount: 2,
      pendingCommandCount: 0,
      failedCommandCount: 0
    },
    {
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      deviceId: '44444444-4444-4444-8444-444444444444',
      machineName: 'PC-03',
      agentVersion: '0.1.14',
      shellVersion: '0.1.13',
      enrolledAtUtc: '2026-05-21T08:40:00Z',
      lastHeartbeatAtUtc: '2026-05-21T09:20:00Z',
      isOnline: false,
      isLocked: true,
      seatId: null,
      seatName: null,
      zoneId: null,
      zoneName: null,
      activeCredentialCount: 1,
      installedAppCount: 1,
      pendingCommandCount: 1,
      failedCommandCount: 1
    }
  ];
}

function createDeviceDetail(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    deviceId: '33333333-3333-3333-3333-333333333333',
    machineName: 'PC-02',
    agentVersion: '0.1.14',
    shellVersion: '0.1.14',
    enrolledAtUtc: '2026-05-21T08:30:00Z',
    lastHeartbeatAtUtc: '2026-05-21T09:30:00Z',
    isOnline: true,
    isLocked: true,
    seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    seatName: 'PC-01',
    zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    zoneName: 'Зал A',
    activeCredentialCount: 1,
    installedAppCount: 2,
    recentCommands: [
      {
        deviceId: '33333333-3333-3333-3333-333333333333',
        commandId: '56565656-5656-5656-5656-565656565656',
        type: 'refresh-session-lease',
        status: 'acked',
        message: 'lease refreshed',
        createdAtUtc: '2026-05-21T09:20:00Z',
        updatedAtUtc: '2026-05-21T09:21:00Z'
      }
    ],
    ...overrides
  };
}

function createRotatedDeviceCredential(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    deviceId: '33333333-3333-3333-3333-333333333333',
    credentialId: '23232323-2323-2323-2323-232323232323',
    credentialSecret: 'device-secret-after-rotation',
    rotatedAtUtc: '2026-05-21T09:45:00Z',
    ...overrides
  };
}

function createRevokedDeviceCredential(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    deviceId: '33333333-3333-3333-3333-333333333333',
    credentialId: '23232323-2323-2323-2323-232323232323',
    revokedAtUtc: '2026-05-21T09:50:00Z',
    ...overrides
  };
}

function createDiagnostics(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    generatedAtUtc: '2026-05-21T09:00:00Z',
    deviceSummary: {
      totalDevices: 2,
      onlineDevices: 2,
      lockedDevices: 1,
      staleDevices: 0,
      staleThresholdSeconds: 120,
      newestHeartbeatAtUtc: '2026-05-21T09:00:00Z'
    },
    commandSummary: {
      pendingCommands: 0,
      failedCommands: 0,
      recentFailures: []
    },
    updateSummary: {
      activeRollouts: 1,
      installingDevices: 0,
      failedDevices: 0,
      rollbackDevices: 0,
      recentFailures: []
    },
    staleDevices: [],
    ...overrides
  };
}

function createRollouts() {
  return [
    {
      updateRolloutId: '14141414-1414-1414-1414-141414141414',
      organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
      branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
      updatePackageId: '15151515-1515-1515-1515-151515151515',
      component: 'agent-service',
      version: '0.1.14',
      channel: 'internal',
      state: 'active',
      targetKind: 'branch',
      targetDeviceIds: [],
      batchPercent: 100,
      createdAtUtc: '2026-05-21T08:00:00Z',
      startsAtUtc: '2026-05-21T08:00:00Z',
      completedAtUtc: null,
      deviceStatuses: [
        {
          deviceId: '33333333-3333-3333-3333-333333333333',
          updateRolloutId: '14141414-1414-1414-1414-141414141414',
          updatePackageId: '15151515-1515-1515-1515-151515151515',
          component: 'agent-service',
          installedVersion: '0.1.13',
          targetVersion: '0.1.14',
          status: 'installed',
          message: 'target reached',
          updatedAtUtc: '2026-05-21T08:30:00Z'
        }
      ]
    }
  ];
}

function createUpdatePackage(overrides: Record<string, unknown> = {}) {
  const updatePackageId = typeof overrides.updatePackageId === 'string' && overrides.updatePackageId.length > 0
    ? overrides.updatePackageId
    : '19191919-1919-1919-1919-191919191919';
  const { updatePackageId: _ignoredUpdatePackageId, ...remainingOverrides } = overrides;

  return {
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    component: 'organization-admin',
    version: '0.1.0',
    channel: 'internal',
    artifactUri: 'https://updates.afk4.staging.mubi.dev/organization-admin/0.1.0/organization-admin.msi',
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    signature: 'signed-update-package',
    signatureAlgorithm: 'ECDSA-P256-SHA256-IEEE-P1363',
    sizeBytes: 1048576,
    state: 'registered',
    releaseNotes: 'Organization Admin update package.',
    createdAtUtc: '2026-05-21T09:10:00Z',
    ...remainingOverrides,
    updatePackageId
  };
}

function createUpdateRollout(overrides: Record<string, unknown> = {}) {
  return {
    updateRolloutId: '20202020-2020-2020-2020-202020202020',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    updatePackageId: '19191919-1919-1919-1919-191919191919',
    component: 'organization-admin',
    version: '0.1.0',
    channel: 'internal',
    state: 'active',
    targetKind: 'branch',
    targetDeviceIds: [],
    batchPercent: 100,
    createdAtUtc: '2026-05-21T09:15:00Z',
    startsAtUtc: '2026-05-21T10:00:00Z',
    completedAtUtc: null,
    deviceStatuses: [],
    ...overrides
  };
}

function createTariffs() {
  return [
    {
      tariffId: '16161616-1616-1616-1616-161616161616',
      tariffVersionId: '17171717-1717-1717-1717-171717171717',
      name: 'Standard',
      tariffRuleVersionId: 'standard-v1',
      versionNumber: 1,
      currencyCode: 'TJS',
      pricePerHourMinorUnits: 3000,
      minimumBillableMinutes: 15,
      roundingIncrementMinutes: 5,
      effectiveFromUtc: '2026-05-21T12:20:00Z'
    }
  ];
}

function createTariff(overrides: Record<string, unknown> = {}) {
  return {
    tariffId: '25252525-2525-2525-2525-252525252525',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    name: 'Morning Hour',
    isActive: true,
    createdAtUtc: '2026-05-21T12:20:00Z',
    ...overrides
  };
}

function createTariffVersion(overrides: Record<string, unknown> = {}) {
  return {
    tariffVersionId: '26262626-2626-2626-2626-262626262626',
    tariffId: '25252525-2525-2525-2525-252525252525',
    organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
    branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
    versionNumber: 2,
    currencyCode: 'TJS',
    pricePerHourMinorUnits: 9600,
    minimumBillableMinutes: 20,
    roundingIncrementMinutes: 10,
    effectiveFromUtc: '2026-05-21T12:20:00Z',
    createdAtUtc: '2026-05-21T12:20:00Z',
    ...overrides
  };
}

function createAudit() {
  return {
    records: [
      {
        auditRecordId: '18181818-1818-1818-1818-181818181818',
        organizationId: '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08',
        branchId: 'acfc0212-967f-4d84-94be-9003387b09c2',
        actorStaffUserId: '3db1367b-88c6-4b1c-99c3-bcbb5f4d5134',
        action: 'pos.sale.create',
        targetType: 'PosSale',
        targetId: '99999999-9999-9999-9999-999999999999',
        outcome: 'succeeded',
        sourceApp: 'PlatformApi',
        detailsJson: '{}',
        createdAtUtc: '2026-05-21T09:00:00Z'
      }
    ],
    limit: 30
  };
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json'
    }
  });
}
