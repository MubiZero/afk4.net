import { describe, expect, it, mock } from 'bun:test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ShellBridgeRequestTypeNames, type LauncherAppDto } from '@afk4/contracts';
import { ShellI18nProvider } from '../../i18n/ShellI18nProvider';
import { installFakeHost } from '../../test/fakeHost';
import { Library } from './Library';

const games: LauncherAppDto[] = [
  { appId: 'cs2', displayName: 'Counter-Strike 2', category: 'Шутеры', iconUri: null, isAvailable: true, gameKey: 'k-cs2', inGameAccess: 'steam_overlay' },
  { appId: 'tanki', displayName: 'Танки Онлайн', category: 'Шутеры', iconUri: null, isAvailable: true, inGameAccess: 'club_overlay' },
  { appId: 'lol', displayName: 'League of Legends', category: 'MOBA', iconUri: null, isAvailable: true, inGameAccess: 'switch_screen' },
  { appId: 'generals', displayName: 'Generals', category: 'Стратегии', iconUri: null, isAvailable: true }
];

function renderLibrary(props: Partial<Parameters<typeof Library>[0]> = {}) {
  const host = installFakeHost({ state: null });
  render(
    <ShellI18nProvider initialLocale="ru">
      <section className="library">
        <Library apps={games} titled favorites={null} recent={[]} {...props} />
      </section>
    </ShellI18nProvider>
  );
  return host;
}

const tileNames = () => screen.queryAllByRole('button', { name: /^Играть: / }).map((button) => button.getAttribute('aria-label')?.replace('Играть: ', ''));

describe('библиотека в сессии', () => {
  it('поиск по названию: без регистра и по кириллице', () => {
    renderLibrary();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Найти игру' }), { target: { value: 'тАНКИ' } });

    expect(tileNames()).toEqual(['Танки Онлайн']);
  });

  it('ничего не нашлось — сказано, и поиск можно сбросить одной кнопкой', () => {
    renderLibrary();
    const search = screen.getByRole('searchbox', { name: 'Найти игру' });

    fireEvent.change(search, { target: { value: 'minecraft' } });
    expect(screen.getByText('Ничего не нашлось')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Очистить поиск' })[0]);

    expect(search).toHaveValue('');
    expect(tileNames()).toHaveLength(4);
  });

  it('жанр из плиток клуба: «Шутеры» оставляют только шутеры, второе нажатие снимает фильтр', () => {
    renderLibrary();
    const genres = screen.getByRole('group', { name: 'Жанры' });
    const shooters = within(genres).getByRole('button', { name: 'Шутеры' });

    fireEvent.click(shooters);
    expect(shooters).toHaveAttribute('aria-pressed', 'true');
    expect(tileNames()).toEqual(['Counter-Strike 2', 'Танки Онлайн']);

    fireEvent.click(shooters);
    expect(within(genres).getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'true');
    expect(tileNames()).toHaveLength(4);
  });

  it('гостю звёзд и полок нет', () => {
    renderLibrary({ favorites: null, recent: ['tanki'] });

    expect(screen.queryByRole('button', { name: /^В избранное/ })).toBeNull();
    expect(screen.queryByText('Недавние')).toBeNull();
  });

  it('«Избранное» и «Недавние» над общей сеткой; при поиске полки уходят', () => {
    renderLibrary({ favorites: ['k-cs2'], recent: ['generals', 'tanki'], onToggleFavorite: () => {} });

    const favorites = screen.getByRole('list', { name: 'Избранное' });
    const recent = screen.getByRole('list', { name: 'Недавние' });
    expect(within(favorites).getAllByRole('button', { name: /^Играть: / }).map((button) => button.getAttribute('aria-label'))).toEqual(['Играть: Counter-Strike 2']);
    expect(within(recent).getAllByRole('button', { name: /^Играть: / }).map((button) => button.getAttribute('aria-label'))).toEqual(['Играть: Generals', 'Играть: Танки Онлайн']);
    expect(screen.getByText('Все игры')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Найти игру' }), { target: { value: 'generals' } });

    expect(screen.queryByRole('list', { name: 'Избранное' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Недавние' })).toBeNull();
    expect(tileNames()).toEqual(['Generals']);
  });

  it('звезда отдаёт ключ игры: каталога, а без него свою игру клуба', () => {
    const onToggleFavorite = mock((_key: string) => {});
    renderLibrary({ favorites: ['k-cs2'], onToggleFavorite });

    const remove = screen.getAllByRole('button', { name: 'Убрать из избранного: Counter-Strike 2' });
    expect(remove[0]).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(remove[0]);
    fireEvent.click(screen.getByRole('button', { name: 'В избранное: Танки Онлайн' }));

    expect(onToggleFavorite.mock.calls.map(([key]) => key)).toEqual(['k-cs2', 'tanki']);
  });

  it('под названием сказано, как вернуться к клубу из этой игры', () => {
    renderLibrary();

    expect(screen.getByRole('button', { name: 'Играть: Counter-Strike 2' })).toHaveAccessibleDescription('Ctrl+Alt+F10 вернёт сюда');
    expect(screen.getByRole('button', { name: 'Играть: Танки Онлайн' })).toHaveAccessibleDescription('Окно клуба поверх игры');
    expect(screen.getByRole('button', { name: 'Играть: League of Legends' })).toHaveAccessibleDescription('Ctrl+Alt+F10 вернёт сюда');
    expect(document.querySelectorAll('.library-tile__access')).toHaveLength(3);
  });

  it('запущенная игра уходит в «Недавние» только после ответа хоста', async () => {
    const onLaunched = mock((_key: string) => {});
    const host = renderLibrary({ onLaunched });

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Играть: Counter-Strike 2' })));

    await waitFor(() => expect(onLaunched).toHaveBeenCalledWith('k-cs2'));
    expect(host.requests).toContainEqual({ type: ShellBridgeRequestTypeNames.AppLaunch, payload: { appId: 'cs2' } });
  });

  it('игра не запустилась — в «Недавние» не попадает', async () => {
    const onLaunched = mock((_key: string) => {});
    installFakeHost({ state: null, reply: () => ({ ok: false, error: { code: 'launch_failed', message: 'failed' } }) });
    render(
      <ShellI18nProvider initialLocale="ru">
        <Library apps={games} titled favorites={null} recent={[]} onLaunched={onLaunched} />
      </ShellI18nProvider>
    );

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Играть: Generals' })));

    expect(await screen.findByText('Игра не запустилась. Позовите администратора.')).toBeInTheDocument();
    expect(onLaunched).not.toHaveBeenCalled();
  });
});
