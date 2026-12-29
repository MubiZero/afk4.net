import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  ShellBridgeRequestTypeNames,
  type PlayerShellPreferencesDto,
  type PlayerShellStateDto,
  type ShellAuthStateDto
} from '@afk4/contracts';
import { devScenarioState } from '../../host/devHost';
import { ShellI18nProvider } from '../../i18n/ShellI18nProvider';
import { EMPTY_PREFERENCES } from '../../model/preferences';
import { installFakeHost } from '../../test/fakeHost';
import { SessionScreen } from '../SessionScreen';

const owner: ShellAuthStateDto = { signedIn: true, displayName: 'Алишер', playerAccountId: '00000000-0000-4000-8000-000000000020' };
const realFetch = globalThis.fetch;
let calls: { url: string; method: string; body: unknown }[] = [];
let stored: PlayerShellPreferencesDto;
let signIns: unknown[];

const prefsCalls = () => calls.filter((call) => call.url === '/api/me/shell-preferences');
const puts = () => prefsCalls().filter((call) => call.method === 'PUT');

beforeEach(() => {
  calls = [];
  stored = {
    ...EMPTY_PREFERENCES,
    mouseSpeed: 14,
    mouseAcceleration: false,
    volume: 40,
    micMuted: true,
    keyboardLayout: 'EN',
    favoriteGames: [],
    recentGames: [],
    rememberLauncherSignIns: true
  };
  signIns = [{ launcher: 'steam', capturedAtUtc: '2026-12-18T10:00:00Z', capturedAtClubName: 'Орбита' }];
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof URL ? input.href : String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: url.pathname, method, body });
    if (url.pathname === '/api/me/shell-preferences') {
      if (method === 'PUT') stored = { ...stored, ...body };
      return Response.json(stored);
    }
    if (url.pathname === '/api/me/launcher-sign-ins') return Response.json(signIns);
    if (url.pathname.startsWith('/api/me/launcher-sign-ins/') && method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({});
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function renderSession(patch: Partial<PlayerShellStateDto> = {}, auth: ShellAuthStateDto | undefined = owner, onLocaleChosen?: () => void) {
  const host = installFakeHost({ state: null });
  const state = { ...devScenarioState('session')!, restoredLauncherSignIns: null, ...patch };
  render(
    <ShellI18nProvider initialLocale="ru">
      <SessionScreen state={state} receivedAtMs={Date.now()} variant="session" auth={auth} onLocaleChosen={onLocaleChosen} />
    </ShellI18nProvider>
  );
  return host;
}

const applied = (host: ReturnType<typeof installFakeHost>) =>
  host.requests.filter((request) => request.type === ShellBridgeRequestTypeNames.SystemApplyPreferences).map((request) => request.payload);

describe('«Мои настройки» в сессии', () => {
  it('после входа владельца применяет на ПК только разрешённые клубом группы', async () => {
    const host = renderSession({ playerSettings: ['mouse'] });

    await waitFor(() => expect(applied(host)).toHaveLength(1));
    expect(applied(host)[0]).toEqual({
      mouseSpeed: 14, mouseAcceleration: false, mouseSwapButtons: null, doubleClickMs: null,
      volume: null, micMuted: null, keyboardLayout: null
    });
  });

  it('клуб не прислал список — применяется всё заданное игроком', async () => {
    const host = renderSession({ playerSettings: null });

    await waitFor(() => expect(applied(host)).toHaveLength(1));
    expect(applied(host)[0]).toMatchObject({ mouseSpeed: 14, volume: 40, micMuted: true, keyboardLayout: 'EN' });
  });

  it('язык игрока переключает экран, если клуб разрешил клавиатуру', async () => {
    stored = { ...stored, locale: 'en' };
    const onLocaleChosen = mock(() => {});
    const host = renderSession({ playerSettings: ['keyboard'] }, owner, onLocaleChosen);

    expect(await screen.findByRole('button', { name: 'Extend' })).toBeInTheDocument();
    expect(onLocaleChosen).toHaveBeenCalled();
    expect(host.requests).toContainEqual({ type: ShellBridgeRequestTypeNames.UiSetLocale, payload: { locale: 'en' } });
  });

  it('язык не трогается, если клавиатура клубом не разрешена', async () => {
    stored = { ...stored, locale: 'en' };
    const host = renderSession({ playerSettings: ['mouse'] });

    await waitFor(() => expect(applied(host)).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Продлить' })).toBeInTheDocument();
    expect(host.requests.some((request) => request.type === ShellBridgeRequestTypeNames.UiSetLocale)).toBe(false);
  });

  it('гостю стойки и не вошедшему настройки не грузятся, звёзд нет', async () => {
    const guest = renderSession({ sessionOwnerKind: 'guest', sessionOwnerPlayerAccountId: null }, undefined);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(prefsCalls()).toHaveLength(0);
    expect(applied(guest)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /избранное/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Алишер/ })).toBeNull();
  });

  it('запуск игры дописывает её в «Недавние» и сохраняет целиком', async () => {
    renderSession();
    await waitFor(() => expect(prefsCalls()).toHaveLength(1));
    await screen.findAllByRole('button', { name: /^В избранное/ });

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Играть: Dota 2' })));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].body).toMatchObject({ recentGames: ['00000000-0000-4000-8000-00000000c002'], mouseSpeed: 14, rememberLauncherSignIns: true });
    expect(await screen.findByRole('list', { name: 'Недавние' })).toBeInTheDocument();
  });

  it('звезда сохраняется сразу и поднимает игру на полку «Избранное»', async () => {
    renderSession();
    const star = (await screen.findAllByRole('button', { name: 'В избранное: Counter-Strike 2' }))[0];

    fireEvent.click(star);

    const favorites = await screen.findByRole('list', { name: 'Избранное' });
    // Учебная сессия держит CS2 открытой: плитка зовёт вернуться в игру, а не запустить вторую копию.
    expect(within(favorites).getByRole('button', { name: /^(Играть|Вернуться): Counter-Strike 2$/ })).toBeInTheDocument();
    await waitFor(() => expect(puts().at(-1)?.body).toMatchObject({ favoriteGames: ['00000000-0000-4000-8000-00000000c001'] }));
  });

  it('сохранение не дошло — тихое предупреждение, звезда остаётся', async () => {
    renderSession();
    const star = (await screen.findAllByRole('button', { name: 'В избранное: Dota 2' }))[0];
    globalThis.fetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;

    fireEvent.click(star);

    expect(await screen.findByText(/Не сохранилось на сервере/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Убрать из избранного: Dota 2' }).length).toBeGreaterThan(0);
  });

  it('«Steam уже вошёл» — когда агент вернул вход', () => {
    renderSession({ restoredLauncherSignIns: ['steam'] });
    expect(screen.getByText('Steam уже вошёл')).toBeInTheDocument();
  });
});

describe('профиль игрока', () => {
  async function openProfile(patch: Partial<PlayerShellStateDto> = {}) {
    const host = renderSession(patch);
    await waitFor(() => expect(prefsCalls()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Алишер/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Алишер' });
    await within(dialog).findByText('Мои настройки');
    return { host, dialog };
  }

  it('показывает только группы, которые разрешил клуб', async () => {
    const { dialog } = await openProfile({ playerSettings: ['sound'] });

    expect(await within(dialog).findByText('Звук')).toBeInTheDocument();
    expect(within(dialog).queryByText('Мышь')).toBeNull();
    expect(within(dialog).queryByText('Клавиатура и язык')).toBeNull();
  });

  it('клуб ничего не разрешил — так и сказано', async () => {
    const { dialog } = await openProfile({ playerSettings: [] });
    expect(await within(dialog).findByText('Клуб не разрешает менять настройки на своих ПК.')).toBeInTheDocument();
  });

  it('без «Помнить входы» у клуба раздела лаунчеров нет', async () => {
    const { dialog } = await openProfile({ keepLauncherSignIns: [] });
    expect(within(dialog).queryByText('Вход в лаунчеры')).toBeNull();
  });

  it('значение или «как у клуба»: сброс отдаёт null, тумблер в три положения', async () => {
    const { dialog, host } = await openProfile({ playerSettings: null });
    const speed = within(dialog).getByRole('slider', { name: 'Скорость указателя' });
    expect(speed).toHaveValue('14');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Скорость указателя: Как у клуба' }));
    await waitFor(() => expect(puts().at(-1)?.body).toMatchObject({ mouseSpeed: null }));
    expect(within(dialog).getByRole('slider', { name: 'Скорость указателя' })).toHaveAttribute('aria-valuetext', 'Как у клуба');

    const swap = within(dialog).getByRole('radiogroup', { name: 'Левша: основная кнопка правая' });
    expect(within(swap).getByRole('radio', { name: 'Как у клуба' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(swap).getByRole('radio', { name: 'Вкл' }));

    await waitFor(() => expect(applied(host).at(-1)).toEqual({
      mouseSpeed: null, mouseAcceleration: null, mouseSwapButtons: true, doubleClickMs: null,
      volume: null, micMuted: null, keyboardLayout: null
    }));
    await waitFor(() => expect(puts().at(-1)?.body).toMatchObject({ mouseSwapButtons: true }));
  });

  it('ползунок применяется на ПК сразу, а сохраняется после паузы', async () => {
    const { dialog, host } = await openProfile({ playerSettings: null });
    const before = applied(host).length;

    fireEvent.change(within(dialog).getByRole('slider', { name: 'Скорость указателя' }), { target: { value: '6' } });
    fireEvent.change(within(dialog).getByRole('slider', { name: 'Скорость указателя' }), { target: { value: '7' } });
    expect(puts()).toHaveLength(0);

    await waitFor(() => expect(applied(host).length).toBe(before + 1));
    expect(applied(host).at(-1)).toMatchObject({ mouseSpeed: 7, volume: null });
    await waitFor(() => expect(puts()).toHaveLength(1), { timeout: 2_000 });
    expect(puts()[0].body).toMatchObject({ mouseSpeed: 7 });
  });

  it('список сохранённых входов и «Забыть»', async () => {
    const { dialog } = await openProfile();

    const forget = await within(dialog).findByRole('button', { name: 'Забыть вход: Steam' });
    expect(within(dialog).getByText(/Орбита/)).toBeInTheDocument();
    await act(async () => fireEvent.click(forget));

    await waitFor(() => expect(calls).toContainEqual({ url: '/api/me/launcher-sign-ins/steam', method: 'DELETE', body: null }));
    expect(within(dialog).queryByRole('button', { name: 'Забыть вход: Steam' })).toBeNull();
  });

  it('выключить согласие: сначала спросить, потом сохранить и очистить список', async () => {
    const { dialog } = await openProfile();
    await within(dialog).findByRole('button', { name: 'Забыть вход: Steam' });
    const consent = within(dialog).getByRole('switch', { name: 'Помнить мой вход в Steam' });
    expect(consent).toBeChecked();

    fireEvent.click(consent);
    expect(within(dialog).getByText('Выключить и стереть сохранённые входы?')).toBeInTheDocument();
    expect(puts()).toHaveLength(0);

    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Выключить и стереть' })));

    await waitFor(() => expect(puts().at(-1)?.body).toMatchObject({ rememberLauncherSignIns: false }));
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: 'Помнить мой вход в Steam' })).not.toBeChecked());
    expect(within(dialog).queryByRole('button', { name: 'Забыть вход: Steam' })).toBeNull();
    expect(within(dialog).queryByText('Выключить и стереть сохранённые входы?')).toBeNull();
  });

  it('«Оставить» в вопросе ничего не меняет', async () => {
    const { dialog } = await openProfile();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Помнить мой вход в Steam' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Оставить' }));

    expect(within(dialog).getByRole('switch', { name: 'Помнить мой вход в Steam' })).toBeChecked();
    expect(puts()).toHaveLength(0);
  });
});
