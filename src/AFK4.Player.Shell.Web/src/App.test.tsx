import { afterEach, describe, expect, it, jest } from 'bun:test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ShellI18nProvider } from './i18n/ShellI18nProvider';
import { DeviceLiveSessionHoldNames, PlayerShellStateNames, ShellBridgeEventTypeNames, ShellBridgeRequestTypeNames } from '@afk4/contracts';
import { App, CONNECTING_STUCK_MS } from './App';
import { PLAYER_UNAUTHORIZED_EVENT } from './api/playerApi';
import { devScenarioState } from './host/devHost';
import { installFakeHost } from './test/fakeHost';

function renderShell() {
  return render(
    <ShellI18nProvider initialLocale="ru">
      <App />
    </ShellI18nProvider>
  );
}

afterEach(() => {
  window.chrome = undefined;
  localStorage.clear();
});

describe('оболочка выбирает экран по состоянию ПК', () => {
  it('пока агент молчит — «Подключаемся к ПК»', async () => {
    installFakeHost({ state: null });
    renderShell();
    expect(await screen.findByText('Подключаемся к ПК…')).toBeInTheDocument();
    // Связь с клубом ещё не проверена: «Нет связи» в строке снизу было бы неправдой.
    expect(screen.queryByText('Нет связи')).not.toBeInTheDocument();
    expect(screen.queryByText('На связи')).not.toBeInTheDocument();
  });

  it('служба ПК молчит дольше 20 секунд — экран говорит, что делать, а не крутит колесо', async () => {
    installFakeHost({ state: null });
    jest.useFakeTimers();
    try {
      renderShell();
      expect(screen.queryByText(/Служба ПК не отвечает/)).toBeNull();

      act(() => { jest.advanceTimersByTime(CONNECTING_STUCK_MS); });

      expect(screen.getByText(/Служба ПК не отвечает/)).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('свободный ПК показывает свой номер и что он свободен', async () => {
    installFakeHost({ state: devScenarioState('idle') });
    renderShell();
    expect(await screen.findByText('ПК 07')).toBeInTheDocument();
    expect(screen.getByText('Свободен')).toBeInTheDocument();
    expect(screen.getByText('Общий зал')).toBeInTheDocument();
  });

  it('без связи говорит, что сесть нельзя, и не зовёт к коду', async () => {
    installFakeHost({ state: devScenarioState('offline') });
    renderShell();
    expect(await screen.findByText('Нет связи с клубом')).toBeInTheDocument();
    expect(screen.queryByText('418207')).not.toBeInTheDocument();
    expect(screen.getByText('Нет связи')).toBeInTheDocument();
  });

  it('на паузе не выдаёт себя за свободный ПК: говорит про паузу и к администратору', async () => {
    installFakeHost({ state: { ...devScenarioState('idle')!, holdKind: DeviceLiveSessionHoldNames.Paused } });
    renderShell();
    expect(await screen.findByText('Сессия на паузе')).toBeInTheDocument();
    expect(screen.getByText(/Вернитесь к администратору/)).toBeInTheDocument();
    expect(screen.queryByText('Свободен')).not.toBeInTheDocument();
    expect(screen.queryByText(/Подвиньте мышь/)).not.toBeInTheDocument();
  });

  it('сам закончил без оплаты — зовёт на кассу, а не «администратор снимет паузу»', async () => {
    const session = devScenarioState('session')!;
    const host = installFakeHost({ state: session, auth: { signedIn: true, playerAccountId: session.sessionOwnerPlayerAccountId } });
    const realFetch = globalThis.fetch;
    const money = { currencyCode: 'TJS', minorUnits: 0 };
    globalThis.fetch = (async (input: RequestInfo | URL) => new Response(JSON.stringify(
      String(input).endsWith('/end-quote') ? { billedMinutes: 35, refund: money, packageMinutesReturned: 0 }
        : String(input).endsWith('/end') ? { billedMinutes: 0, refunded: money, packageMinutesReturned: 0, awaitingCheckout: true }
          : {}), { status: 200 })) as unknown as typeof fetch;
    try {
      renderShell();
      fireEvent.click(await screen.findByRole('button', { name: 'Встать раньше' }));
      await screen.findByText(/Оплачено за/);
      await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Встать и освободить ПК' })));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Встать и освободить ПК' })).toBeNull());
      await act(async () => host.send(ShellBridgeEventTypeNames.StateChanged,
        { ...devScenarioState('idle')!, holdKind: DeviceLiveSessionHoldNames.Paused }));
      expect(await screen.findByText('Оплатите у администратора')).toBeInTheDocument();
      expect(screen.queryByText(/Вернитесь к администратору/)).not.toBeInTheDocument();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('заперт администратором посреди сессии — так и пишет, без витрины', async () => {
    installFakeHost({ state: { ...devScenarioState('idle')!, holdKind: DeviceLiveSessionHoldNames.Operator } });
    renderShell();
    expect(await screen.findByText('ПК временно закрыт администратором')).toBeInTheDocument();
    expect(screen.queryByText('Свободен')).not.toBeInTheDocument();
  });

  it('на обслуживании сжимается в полосу: какой ПК, кто и когда, и «Вернуть в зал»', async () => {
    installFakeHost({ state: devScenarioState('maintenance') });
    renderShell();
    expect(await screen.findByText('ПК 07 на обслуживании')).toBeInTheDocument();
    expect(screen.getByText(/^Включено из Панели AFK4\.NET в \d\d:\d\d · Шерзод$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Вернуть в зал' })).toBeInTheDocument();
    // Полоса — служебная строка над рабочим столом техника: системной строки гостя в ней нет.
    expect(screen.queryByText('Нет связи')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'RU' })).not.toBeInTheDocument();
  });

  it('в сессии показывает остаток и игры клуба', async () => {
    installFakeHost({ state: devScenarioState('session') });
    renderShell();
    expect(await screen.findByText('Counter-Strike 2')).toBeInTheDocument();
    expect(screen.getByTestId('countdown').textContent).toMatch(/^1:3[45]:\d\d$/);
    // Игры, которой на ПК нет, запустить нельзя — и это видно.
    expect(screen.getByText('Нет на этом ПК')).toBeInTheDocument();
  });

  it('без связи посреди сессии говорит, что сессия идёт, а продлить нельзя', async () => {
    installFakeHost({ state: devScenarioState('grace') });
    renderShell();
    expect(await screen.findByText(/Сессия продолжается, но продлить её сейчас нельзя/)).toBeInTheDocument();
  });

  it('в последнюю минуту предупреждает', async () => {
    installFakeHost({ state: devScenarioState('ending') });
    renderShell();
    expect(await screen.findByText('Осталось меньше минуты')).toBeInTheDocument();
  });

  it('новое состояние от агента меняет экран без перезагрузки', async () => {
    const host = installFakeHost({ state: devScenarioState('idle') });
    renderShell();
    await screen.findByText('Свободен');

    await act(async () => {
      host.send(ShellBridgeEventTypeNames.StateChanged, { ...devScenarioState('idle'), state: PlayerShellStateNames.Offline, isOnline: false });
    });

    expect(await screen.findByText('Нет связи с клубом')).toBeInTheDocument();
  });
});

/** Сессия, где ещё ничего не запускали: у открытой игры плитка возвращает в неё, а не запускает. */
const nothingRuns = () => ({ ...devScenarioState('session')!, launchedApps: [] });

describe('действия идут через хост', () => {
  // Нажимается вся плитка; её имя для диктора — «Играть: Counter-Strike 2».
  it('«Играть» просит хост запустить игру', async () => {
    const host = installFakeHost({ state: nothingRuns() });
    renderShell();
    const play = await screen.findAllByRole('button', { name: /^Играть: / });

    await act(async () => play[0].click());

    await waitFor(() => expect(host.requests).toContainEqual({ type: ShellBridgeRequestTypeNames.AppLaunch, payload: { appId: 'cs2' } }));
  });

  it('запущенная игра не просит нажать второй раз, пока её окно открывается', async () => {
    const host = installFakeHost({ state: nothingRuns() });
    renderShell();
    const play = await screen.findAllByRole('button', { name: /^Играть: / });

    await act(async () => play[0].click());
    await waitFor(() => expect(host.requests.filter((request) => request.type === ShellBridgeRequestTypeNames.AppLaunch)).toHaveLength(1));

    const tile = await screen.findByRole('button', { name: /^Запускаем…: / });
    expect(tile).toBeDisabled();
  });

  // Игры нет на этом ПК — плитка не нажимается, причина написана на ней.
  it('недоступная игра — не кнопка', async () => {
    installFakeHost({ state: devScenarioState('session') });
    renderShell();
    expect(await screen.findByText('Нет на этом ПК')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Valorant/ })).toBeNull();
  });

  it('игра не запустилась — экран говорит об этом, а не молчит', async () => {
    installFakeHost({
      state: nothingRuns(),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AppLaunch
          ? { ok: false, error: { code: 'launch_failed', message: 'failed' } }
          : { ok: true, payload: {} }
    });
    renderShell();
    const play = await screen.findAllByRole('button', { name: /^Играть: / });

    await act(async () => play[0].click());

    expect(await screen.findByText('Игра не запустилась. Позовите администратора.')).toBeInTheDocument();
  });

  // Принять вызов может только человек у стойки; кнопка честно говорит «позвали», а не «идёт».
  it('вызов дошёл до стойки — «Администратора позвали»', async () => {
    installFakeHost({ state: devScenarioState('error') });
    renderShell();
    const call = await screen.findByRole('button', { name: 'Позвать администратора' });

    await act(async () => call.click());

    expect(await screen.findByText('Администратора позвали')).toBeInTheDocument();
    expect(screen.queryByText('Администратор идёт')).not.toBeInTheDocument();
  });

  it('«Администратора позвали» — только когда стойка узнала', async () => {
    installFakeHost({
      state: devScenarioState('error'),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AssistCall
          ? { ok: false, error: { code: 'platform_unreachable', message: 'unreachable' } }
          : { ok: true, payload: {} }
    });
    renderShell();
    const call = await screen.findByRole('button', { name: 'Позвать администратора' });

    await act(async () => call.click());

    expect(await screen.findByText('Не дозвались до стойки. Подойдите сами.')).toBeInTheDocument();
    expect(screen.queryByText('Администратора позвали')).not.toBeInTheDocument();
  });

  it('язык филиала, пришедший позже, не перебивает выбор человека', async () => {
    const host = installFakeHost({ state: null });
    renderShell();
    const tajik = await screen.findByRole('button', { name: 'Тоҷ' });

    await act(async () => tajik.click());
    await act(async () => {
      host.send(ShellBridgeEventTypeNames.StateChanged, { ...devScenarioState('idle'), locale: 'ru' });
    });

    expect(await screen.findByText('Озод')).toBeInTheDocument();
  });

  it('язык переключается и хост узнаёт выбор', async () => {
    const host = installFakeHost({ state: devScenarioState('idle') });
    renderShell();
    const tajik = await screen.findByRole('button', { name: 'Тоҷ' });

    await act(async () => tajik.click());

    expect(await screen.findByText('Озод')).toBeInTheDocument();
    await waitFor(() => expect(host.requests).toContainEqual({ type: ShellBridgeRequestTypeNames.UiSetLocale, payload: { locale: 'tg' } }));
  });

  // Посаженный со стойки не входит, поэтому «вышел» с ним не случается: выбор кончается с его сессией.
  it('гость без входа выбрал язык в сессии: следующий видит язык клуба, и хост тоже', async () => {
    const host = installFakeHost({ state: devScenarioState('session') });
    renderShell();
    await screen.findByRole('button', { name: 'Позвать администратора' });
    const tajik = screen.getByRole('button', { name: 'Тоҷ' });
    await act(async () => tajik.click());

    await act(async () => {
      host.send(ShellBridgeEventTypeNames.StateChanged, { ...devScenarioState('idle'), locale: 'ru' });
    });

    expect(await screen.findByText('Свободен')).toBeInTheDocument();
    await waitFor(() => expect(host.requests).toContainEqual({ type: ShellBridgeRequestTypeNames.UiSetLocale, payload: { locale: 'ru' } }));
  });
});

describe('итог после любого конца сессии', () => {
  it('время кончилось само — вошедший видит итог, а не сразу выбор времени', async () => {
    // Итог просит чек у сервера клуба — в тесте его нет, и в сеть тест не ходит.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    try {
      const owner = { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' };
      const host = installFakeHost({ state: devScenarioState('session'), auth: owner });
      renderShell();
      await screen.findByRole('button', { name: 'Продлить' });

      await act(async () => host.send(ShellBridgeEventTypeNames.StateChanged, devScenarioState('idle')));

      expect(await screen.findByText('Сессия закончена')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Играть ещё' })).toBeInTheDocument();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});


describe('вход без сессии', () => {
  it('Esc закрывает окно входа, и запоздалый сигнал об этой же клавише его не открывает', async () => {
    const host = installFakeHost({ state: devScenarioState('idle') });
    renderShell();
    await waitFor(() => expect(document.querySelector('[data-screen="idle"]')).not.toBeNull());

    act(() => host.send(ShellBridgeEventTypeNames.InputActivity));
    await waitFor(() => expect(document.querySelector('[data-screen="approach"]')).not.toBeNull());

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    act(() => host.send(ShellBridgeEventTypeNames.InputActivity));

    expect(document.querySelector('[data-screen="idle"]')).not.toBeNull();
  });

  // Сервер гасит вход без сессии только через 5 минут: без выхода по тишине подошедший следом
  // начал бы сессию на чужие деньги.
  it('минута тишины на «Сколько играем» выводит вошедшего', async () => {
    const host = installFakeHost({
      state: devScenarioState('idle'),
      auth: { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' }
    });
    renderShell();
    await waitFor(() => expect(document.querySelector('[data-screen="chooseTime"]')).not.toBeNull());

    act(() => host.send(ShellBridgeEventTypeNames.InputIdle));

    await waitFor(() =>
      expect(host.requests.some((request) => request.type === ShellBridgeRequestTypeNames.AuthSignOut)).toBe(true));
  });

  // 401 не значит «вход кончился»: доступ живёт 15 минут и за время обрыва связи успевает истечь.
  // Выходить сразу — выкинуть игрока из идущей сессии; решает хост, который идёт за новым доступом.
  it('401 от сервера спрашивает хост об обновлении входа, а не выводит игрока', async () => {
    const host = installFakeHost({
      state: devScenarioState('session'),
      auth: { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' }
    });
    renderShell();
    expect(await screen.findByText('Counter-Strike 2')).toBeInTheDocument();

    act(() => { window.dispatchEvent(new Event(PLAYER_UNAUTHORIZED_EVENT)); });

    await waitFor(() =>
      expect(host.requests.some((request) => request.type === ShellBridgeRequestTypeNames.AuthRefresh)).toBe(true));
    expect(host.requests.some((request) => request.type === ShellBridgeRequestTypeNames.AuthSignOut)).toBe(false);
  });

  it('пачка 401 подряд — один запрос обновления', async () => {
    const host = installFakeHost({
      state: devScenarioState('session'),
      auth: { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' }
    });
    renderShell();
    expect(await screen.findByText('Counter-Strike 2')).toBeInTheDocument();

    act(() => {
      for (let i = 0; i < 5; i += 1) window.dispatchEvent(new Event(PLAYER_UNAUTHORIZED_EVENT));
    });

    await waitFor(() =>
      expect(host.requests.some((request) => request.type === ShellBridgeRequestTypeNames.AuthRefresh)).toBe(true));
    expect(host.requests.filter((request) => request.type === ShellBridgeRequestTypeNames.AuthRefresh)).toHaveLength(1);
  });
});
