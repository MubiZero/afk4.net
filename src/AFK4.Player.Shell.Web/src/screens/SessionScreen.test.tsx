import { afterEach, beforeEach, describe, expect, it, jest, mock } from 'bun:test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ShellI18nProvider } from '../i18n/ShellI18nProvider';
import type { PlayerSelfEndSessionResponse, ShellAuthStateDto } from '@afk4/contracts';
import { devExtendOffers, devScenarioState } from '../host/devHost';
import { installFakeHost } from '../test/fakeHost';
import { SessionScreen } from './SessionScreen';

const owner: ShellAuthStateDto = { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' };
const realFetch = globalThis.fetch;
let calls: { url: string; method: string; body: unknown }[] = [];

function serve(handler: (path: string, method: string) => { status: number; body: unknown }) {
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof URL ? input.href : String(input));
    const method = init?.method ?? 'GET';
    calls.push({ url: url.pathname, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    const { status, body } = handler(url.pathname, method);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
}

const endResult: PlayerSelfEndSessionResponse = {
  billedMinutes: 35,
  refunded: { currencyCode: 'TJS', minorUnits: 1_000 },
  packageMinutesReturned: 0
};

function api(path: string, method: string) {
  if (path.endsWith('/extend-offers')) return { status: 200, body: devExtendOffers(Date.now()) };
  if (path.endsWith('/end-quote')) return { status: 200, body: { billedMinutes: 35, refund: { currencyCode: 'TJS', minorUnits: 1_000 }, packageMinutesReturned: 0 } };
  if (path.endsWith('/end') && method === 'POST') return { status: 200, body: endResult };
  if (path === '/api/me/dashboard') {
    return { status: 200, body: { walletBalance: { currencyCode: 'TJS', minorUnits: 4_500 }, heldBalance: { currencyCode: 'TJS', minorUnits: 0 }, debtBalance: { currencyCode: 'TJS', minorUnits: 0 }, activeSession: null } };
  }
  return { status: 200, body: {} };
}

function renderSession(options: {
  auth?: ShellAuthStateDto;
  variant?: 'session' | 'ending' | 'grace';
  kind?: string;
  onEnded?: (result: PlayerSelfEndSessionResponse) => void;
  onSignIn?: () => void;
} = {}) {
  installFakeHost({ state: null });
  const state = { ...devScenarioState(options.variant ?? 'session')!, ...(options.kind ? { sessionOwnerKind: options.kind, sessionOwnerPlayerAccountId: null } : {}) };
  return render(
    <ShellI18nProvider initialLocale="ru">
      <SessionScreen
        state={state}
        receivedAtMs={Date.now()}
        variant={options.variant ?? 'session'}
        auth={options.auth}
        onEnded={options.onEnded}
        onSignIn={options.onSignIn}
      />
    </ShellI18nProvider>
  );
}

beforeEach(() => {
  calls = [];
  serve(api);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('экран сессии', () => {
  it('владелец видит «Продлить» и «Встать раньше» рядом с остатком', () => {
    renderSession({ auth: owner });

    expect(screen.getByRole('button', { name: 'Продлить' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Встать раньше' })).toBeEnabled();
    expect(screen.getByTestId('countdown')).toBeInTheDocument();
  });

  // Колонка — одним столбцом одинаковых кнопок: главная «Продлить», остальные обводкой, «Выйти»
  // последним пунктом, а не подчёркнутой ссылкой под «Позвать администратора».
  it('все действия колонки — одной ширины, главная одна', () => {
    renderSession({ auth: owner });

    const names = ['Продлить', 'Встать раньше', 'Позвать администратора', 'Выйти'];
    const buttons = names.map((name) => screen.getByRole('button', { name }));
    expect(buttons.every((button) => button.className.includes('ui-btn--block'))).toBe(true);
    expect(buttons.filter((button) => button.className.includes('btn--primary')).map((button) => button.textContent)).toEqual(['Продлить']);
  });

  // Сколько денег осталось — рядом со временем: раньше баланс был виден только в листе продления.
  it('владелец видит свой баланс в колонке, гость стойки — нет', async () => {
    const { unmount } = renderSession({ auth: owner });
    expect(await screen.findByText('Баланс')).toBeInTheDocument();
    expect(screen.getByText(/^45/)).toBeInTheDocument();
    unmount();

    renderSession({ kind: 'guest' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Баланс')).toBeNull();
  });

  it('гостю стойки денежных кнопок нет — продлевает администратор', () => {
    renderSession({ kind: 'guest' });

    expect(screen.queryByRole('button', { name: 'Продлить' })).toBeNull();
    expect(screen.getByText('Продлить эту сессию можно у администратора.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Позвать администратора' })).toBeInTheDocument();
  });

  it('стойка посадила сюда чужую сессию, пока другой был вошедшим, — ему «Выйти», а не мёртвое «Войти»', () => {
    renderSession({ auth: { signedIn: true, displayName: 'Другой', playerAccountId: '00000000-0000-4000-8000-000000000099' } });

    expect(screen.getByText('Эта сессия принадлежит другому игроку. Выйдите, чтобы он вошёл сам.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Войти' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Продлить' })).toBeNull();
  });

  it('владелец, севший с телефона, может войти, чтобы продлить', () => {
    const onSignIn = mock(() => {});
    renderSession({ onSignIn });

    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));

    expect(onSignIn).toHaveBeenCalled();
  });

  it('без связи с клубом продлить и встать раньше нельзя — и сказано почему', () => {
    renderSession({ auth: owner, variant: 'grace' });

    expect(screen.getByRole('button', { name: 'Продлить' })).toBeDisabled();
    expect(screen.getByText('Без связи с клубом продлить нельзя.')).toBeInTheDocument();
  });

  it('продление: варианты с сервера, уходит число минут и ключ, экран говорит «продлено до»', async () => {
    renderSession({ auth: owner });

    fireEvent.click(screen.getByRole('button', { name: 'Продлить' }));
    const hour = await screen.findByRole('button', { name: /^\+1 ч,/ });
    await act(async () => fireEvent.click(hour));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Продлить · 10/ })));

    const posted = calls.find((call) => call.method === 'POST')!;
    expect(posted.url).toBe('/api/me/sessions/00000000-0000-4000-8000-000000000010/extend');
    expect(posted.body).toMatchObject({ additionalMinutes: 60 });
    expect(typeof (posted.body as { idempotencyKey: unknown }).idempotencyKey).toBe('string');
    expect(await screen.findByText(/Продлено до/)).toBeInTheDocument();
  });

  it('ранний выход сначала говорит, сколько вернётся, и только потом заканчивает', async () => {
    const onEnded = mock((_result: PlayerSelfEndSessionResponse) => {});
    renderSession({ auth: owner, onEnded });

    fireEvent.click(screen.getByRole('button', { name: 'Встать раньше' }));
    expect(await screen.findByText(/Вернём на баланс 10/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Встать и освободить ПК' })));

    await waitFor(() => expect(onEnded).toHaveBeenCalledWith(endResult));
  });

  it('«Играть дальше» закрывает лист и ничего не заканчивает', async () => {
    renderSession({ auth: owner });

    fireEvent.click(screen.getByRole('button', { name: 'Встать раньше' }));
    await screen.findByText(/Вернём на баланс/);
    fireEvent.click(screen.getByRole('button', { name: 'Играть дальше' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  // Постоплата: вперёд ничего не списано, и «Оплачено за 0 мин» было бы неправдой.
  it('«Встать раньше» без списания вперёд говорит, что расчёт у администратора', async () => {
    serve((path, method) => path.endsWith('/end-quote')
      ? { status: 200, body: { billedMinutes: 0, refund: { currencyCode: 'TJS', minorUnits: 0 }, packageMinutesReturned: 0 } }
      : api(path, method));
    renderSession({ auth: owner });

    fireEvent.click(screen.getByRole('button', { name: 'Встать раньше' }));

    expect(await screen.findByText('Расчёт за эту сессию у администратора.')).toBeInTheDocument();
    expect(screen.queryByText(/Оплачено за/)).toBeNull();
    expect(screen.queryByText(/возвращать нечего/)).toBeNull();
  });

  it('у владельца есть вкладка бара, если у клуба он включён', async () => {
    serve((path, method) => path.includes('/api/me/shop/') ? { status: 200, body: [] } : api(path, method));
    renderSession({ auth: owner });

    fireEvent.click(screen.getByRole('tab', { name: 'Бар' }));

    expect(screen.getByRole('tab', { name: 'Бар' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(/Клуб не выложил меню/)).toBeInTheDocument();
  });

  it('заказ из бара виден и на вкладке игр, и ведёт обратно в бар', async () => {
    const order = {
      id: 'o-1', branchId: 'b', seatId: 's', playerAccountId: owner.playerAccountId, playerDisplayName: 'Алишер',
      status: 'accepted', total: { currencyCode: 'TJS', minorUnits: 1_500 }, lines: [{ name: 'Кола', quantity: 1 }],
      createdAtUtc: '2026-09-28T10:00:00Z'
    };
    serve((path, method) => path.endsWith('/api/me/shop/orders') ? { status: 200, body: [order] } : api(path, method));
    renderSession({ auth: owner });

    const status = await screen.findByText('Стойка приняла заказ, скоро принесут');
    expect(screen.getByRole('tab', { name: 'Игры' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(status);

    expect(screen.getByRole('tab', { name: 'Бар' })).toHaveAttribute('aria-selected', 'true');
  });

  it('без входа и без бара у клуба вкладок нет — заказывать не с чего', () => {
    renderSession({});
    expect(screen.queryByRole('tab', { name: 'Бар' })).toBeNull();
  });

  it('сессию по пакету продлевают иначе — лист так и говорит', async () => {
    serve((path, method) => path.endsWith('/extend-offers')
      ? { status: 200, body: { ...devExtendOffers(Date.now()), options: [], unavailableReason: 'package_session' } }
      : api(path, method));
    renderSession({ auth: owner });

    fireEvent.click(screen.getByRole('button', { name: 'Продлить' }));

    expect(await screen.findByText(/продлевают новым стартом/)).toBeInTheDocument();
  });

  // Жанр в клубе не задан — плитка не пишет ничего: английское «Games» в русском экране
  // выглядело как недоперевод.
  it('игра без жанра не подписана выдуманным словом', () => {
    installFakeHost({ state: null });
    const base = devScenarioState('session')!;
    const state = {
      ...base,
      launcherApps: [
        { appId: 'a', displayName: 'Без жанра', category: '', iconUri: null, isAvailable: true },
        { appId: 'b', displayName: 'С жанром', category: 'MOBA', iconUri: null, isAvailable: true }
      ]
    };
    const { container } = render(
      <ShellI18nProvider initialLocale="ru">
        <SessionScreen state={state} receivedAtMs={Date.now()} variant="session" auth={owner} />
      </ShellI18nProvider>
    );

    const categories = Array.from(container.querySelectorAll('.library-tile__category')).map((node) => node.textContent);
    expect(categories).toEqual(['MOBA']);
  });

  // Продление подтверждено сразу, а агент принесёт новый конец только с сердцебиением: таймер не
  // должен ещё четверть минуты считать до старого.
  it('после «Продлить» таймер сразу считает до нового конца', async () => {
    renderSession({ auth: owner });
    expect(screen.getByTestId('countdown').textContent).toMatch(/^1:3\d:/);

    fireEvent.click(screen.getByRole('button', { name: 'Продлить' }));
    const hour = await screen.findByRole('button', { name: /^\+1 ч,/ });
    await act(async () => fireEvent.click(hour));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Продлить · 10/ })));

    await screen.findByText(/Продлено до/);
    expect(screen.getByTestId('countdown').textContent).toMatch(/^2:3\d:/);
  });
});

describe('«Мои приложения» и библиотека в сессии', () => {
  const launched = { launchId: '00000000-0000-4000-8000-000000000030', appId: 'cs2', displayName: 'Counter-Strike 2', processIds: [100] };

  function renderWith(patch: Partial<NonNullable<ReturnType<typeof devScenarioState>>>) {
    const host = installFakeHost({ state: null });
    const state = { ...devScenarioState('session')!, ...patch };
    render(
      <ShellI18nProvider initialLocale="ru">
        <SessionScreen state={state} receivedAtMs={Date.now()} variant="session" auth={owner} />
      </ShellI18nProvider>
    );
    return host;
  }

  it('кнопка в колонке открывает список запущенного игроком; число — сколько работает', () => {
    renderWith({ launchedApps: [launched] });

    const open = screen.getByRole('button', { name: /Мои приложения/ });
    expect(open).toHaveTextContent('1');
    fireEvent.click(open);

    const sheet = screen.getByRole('dialog', { name: 'Мои приложения' });
    expect(within(sheet).getByRole('button', { name: 'Вернуться: Counter-Strike 2' })).toBeInTheDocument();
  });

  it('гостю стойки кнопка тоже нужна: вернуться в игру и закрыть зависшую может любой', () => {
    installFakeHost({ state: null });
    const state = { ...devScenarioState('session')!, sessionOwnerKind: 'guest', sessionOwnerPlayerAccountId: null };
    render(
      <ShellI18nProvider initialLocale="ru">
        <SessionScreen state={state} receivedAtMs={Date.now()} variant="session" />
      </ShellI18nProvider>
    );

    expect(screen.getByRole('button', { name: /Мои приложения/ })).toBeInTheDocument();
  });

  it('сочетание клавиш в игре: хост присылает событие, и лист открывается сам', async () => {
    const host = renderWith({ launchedApps: [launched] });
    expect(screen.queryByRole('dialog')).toBeNull();

    host.send('apps.panelRequested');

    expect(await screen.findByRole('dialog', { name: 'Мои приложения' })).toBeInTheDocument();
  });

  // Вторая копия игры вешает слабый ПК: открытая помечена, и нажатие возвращает в неё.
  it('плитка уже запущенной игры помечена «Открыта» и возвращает в неё, а не запускает вторую', async () => {
    const host = renderWith({ launchedApps: [launched] });

    const tile = screen.getByRole('button', { name: 'Вернуться: Counter-Strike 2' });
    expect(tile).toHaveTextContent('Открыта');
    await act(async () => fireEvent.click(tile));

    expect(host.requests.filter((request) => request.type === 'app.launch')).toHaveLength(0);
    expect(host.requests.find((request) => request.type === 'app.focus')?.payload).toEqual({ launchId: launched.launchId });
    expect(screen.getByRole('button', { name: 'Играть: Dota 2' })).toBeInTheDocument();
  });

  it('окна запущенной игры не видно — плитка говорит, что делать, и сообщение не висит вечно', async () => {
    jest.useFakeTimers();
    installFakeHost({ state: null, reply: () => ({ ok: false, error: { code: 'app_window_not_found', message: 'none' } }) });
    const state = { ...devScenarioState('session')!, launchedApps: [launched] };
    render(
      <ShellI18nProvider initialLocale="ru">
        <SessionScreen state={state} receivedAtMs={Date.now()} variant="session" auth={owner} />
      </ShellI18nProvider>
    );

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Вернуться: Counter-Strike 2' })));

    // Выход из тупика: процесс остался без окна, а второй запуск агент не даст.
    expect(screen.getByRole('alert')).toHaveTextContent('закройте её в «Моих приложениях»');
    act(() => { jest.advanceTimersByTime(8_000); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it('пустой жанр не превращается в английское «Games»', () => {
    renderWith({
      launcherApps: [
        { appId: 'cs2', displayName: 'Counter-Strike 2', category: '', iconUri: null, isAvailable: true },
        { appId: 'dota2', displayName: 'Dota 2', category: 'MOBA', iconUri: null, isAvailable: true }
      ]
    });

    expect(screen.queryByText('Games')).toBeNull();
    expect(document.querySelectorAll('.library-tile__category')).toHaveLength(1);
    expect(screen.getByText('MOBA')).toBeInTheDocument();
  });
});
