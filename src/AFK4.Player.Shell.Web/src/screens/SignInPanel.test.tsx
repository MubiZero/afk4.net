import { afterEach, describe, expect, it } from 'bun:test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ShellI18nProvider } from '../i18n/ShellI18nProvider';
import { ShellBridgeEventTypeNames, ShellBridgeRequestTypeNames } from '@afk4/contracts';
import { App } from '../App';
import { devScenarioState } from '../host/devHost';
import { installFakeHost } from '../test/fakeHost';
import { pcSignInUrl, SignInPanel } from './SignInPanel';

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

async function approach(options: Parameters<typeof installFakeHost>[0] = { state: devScenarioState('idle') }) {
  const host = installFakeHost(options);
  renderShell();
  await screen.findByText('Свободен');
  await act(async () => host.send(ShellBridgeEventTypeNames.InputActivity, {}));
  await screen.findByRole('dialog');
  return host;
}

function fillIn(phone: string, pin: string) {
  fireEvent.change(screen.getByLabelText('Номер телефона'), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText('ПИН-код'), { target: { value: pin } });
}

describe('окно входа на свободном ПК', () => {
  it('открывается, когда к ПК подошли, и показывает QR с кодом посадки', async () => {
    await approach();

    expect(screen.getByRole('img', { name: 'Или с телефона' })).toBeInTheDocument();
    // Код — отдельной крупной строкой: камера не сработала — его читают и набирают.
    expect(screen.getByText('418 207')).toHaveClass('sign-in__code');
  });

  it('гость без ПИН-кода видит, где его взять, ещё до отказа', async () => {
    await approach();

    expect(screen.getByText('Нет ПИН-кода? Задайте его в приложении или подойдите к стойке.')).toBeInTheDocument();
  });

  it('закрывается по Esc', async () => {
    await approach();

    await act(async () => fireEvent.keyDown(window, { key: 'Escape' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Подвиньте мышь или нажмите клавишу, чтобы сесть')).toBeInTheDocument();
  });

  it('закрывается, когда от ПК отошли', async () => {
    const host = await approach();

    await act(async () => host.send(ShellBridgeEventTypeNames.InputIdle, {}));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('номер другой страны уходит как набран, а не чужим таджикским', async () => {
    const host = await approach();

    fillIn('+79161234567', '123456');
    expect(screen.getByLabelText('Номер телефона')).toHaveValue('+79161234567');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    const sent = host.requests.find((request) => request.type === ShellBridgeRequestTypeNames.AuthSignIn);
    expect(sent?.payload).toEqual({ phone: '+79161234567', pin: '123456' });
  });

  it('длинный номер без «+» объясняет, чего не хватает', async () => {
    await approach();

    fillIn('89161234567', '123456');

    expect(screen.getByRole('button', { name: 'Войти' })).toBeDisabled();
    expect(screen.getByLabelText('Номер телефона')).toHaveAccessibleDescription('Для номера другой страны наберите «+» и код страны.');
  });

  it('«Войти» ждёт полного номера и шести цифр ПИН-кода', async () => {
    await approach();
    const submit = screen.getByRole('button', { name: 'Войти' });

    fillIn('93 555 12', '1234');
    expect(submit).toBeDisabled();

    fillIn('93 555 12 40', '12ab3456789');
    // Буквы и лишние цифры поле просто не принимает.
    expect(screen.getByLabelText('ПИН-код')).toHaveValue('123456');
    expect(submit).toBeEnabled();
  });

  it('вход идёт через хост, а экран меняется только по его подтверждению', async () => {
    const host = await approach();
    fillIn('93 555 12 40', '123456');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    await waitFor(() =>
      expect(host.requests).toContainEqual({
        type: ShellBridgeRequestTypeNames.AuthSignIn,
        payload: { phone: '+992935551240', pin: '123456' }
      }));
    // Ответ пришёл, а события о входе ещё нет — экран не делает вид, что уже вошли.
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () =>
      host.send(ShellBridgeEventTypeNames.AuthChanged, { signedIn: true, displayName: 'Алишер', playerAccountId: null }));

    expect(await screen.findByText('Здравствуйте, Алишер')).toBeInTheDocument();
  });

  it('неверный ПИН-код — понятный отказ, и ПИН-код стирается', async () => {
    await approach({
      state: devScenarioState('idle'),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AuthSignIn
          ? { ok: false, error: { code: 'sign_in_refused', message: 'refused' } }
          : { ok: true, payload: {} }
    });
    fillIn('93 555 12 40', '000000');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    expect(await screen.findByText(/^Номер или ПИН-код не подошли/)).toBeInTheDocument();
    expect(screen.getByLabelText('ПИН-код')).toHaveValue('');
    // Отказ и есть момент вопроса «а какой у меня ПИН»: ответ раскрыт сам.
    expect(screen.getByText('Забыли ПИН-код?').closest('details')).toHaveAttribute('open');
  });

  it('«Забыли ПИН-код?» и «Впервые здесь?» свёрнуты и ведут к QR и приложению', async () => {
    await approach();

    const forgot = screen.getByText('Забыли ПИН-код?').closest('details');
    const firstTime = screen.getByText('Впервые здесь?').closest('details');
    expect(forgot).not.toHaveAttribute('open');
    expect(firstTime).not.toHaveAttribute('open');
    expect(forgot).toHaveTextContent(/Войдите по QR справа: ПИН-код не нужен/);
    expect(firstTime).toHaveTextContent(/скачать приложение AFK4\.NET/);
  });

  it('много неудач с этого ПК — говорит, когда можно снова', async () => {
    await approach({
      state: devScenarioState('idle'),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AuthSignIn
          ? { ok: false, error: { code: 'too_many_attempts', message: 'later' } }
          : { ok: true, payload: {} }
    });
    fillIn('93 555 12 40', '123456');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    expect(await screen.findByText(/Попробуйте через 15 минут/)).toBeInTheDocument();
  });

  it('агент молчит — просит позвать администратора', async () => {
    await approach({
      state: devScenarioState('idle'),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AuthSignIn
          ? { ok: false, error: { code: 'agent_unavailable', message: 'down' } }
          : { ok: true, payload: {} }
    });
    fillIn('93 555 12 40', '123456');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    expect(await screen.findByText('ПК не отвечает. Позовите администратора.')).toBeInTheDocument();
  });

  // ПК на месте, оборвалась дорога до клуба: «ПК не отвечает» отправило бы администратора чинить не то.
  it('нет связи с клубом — так и говорит', async () => {
    await approach({
      state: devScenarioState('idle'),
      reply: (type) =>
        type === ShellBridgeRequestTypeNames.AuthSignIn
          ? { ok: false, error: { code: 'platform_unreachable', message: 'offline' } }
          : { ok: true, payload: {} }
    });
    fillIn('93 555 12 40', '123456');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Войти' })));

    expect(await screen.findByText(/Нет связи с клубом/)).toBeInTheDocument();
  });
});

describe('вошедший', () => {
  it('может выйти', async () => {
    const host = installFakeHost({
      state: devScenarioState('idle'),
      auth: { signedIn: true, displayName: 'Алишер', playerAccountId: null }
    });
    renderShell();

    const signOut = await screen.findByRole('button', { name: 'Выйти' });
    await act(async () => fireEvent.click(signOut));

    await waitFor(() => expect(host.requests.map((request) => request.type)).toContain(ShellBridgeRequestTypeNames.AuthSignOut));
  });
});

describe('pcSignInUrl', () => {
  // Клуб — в самом QR: у игрока в приложении может быть открыт другой клуб сети.
  it('names the club so the app signs in at the right one', () => {
    expect(pcSignInUrl('482913', '11111111-1111-1111-1111-111111111111'))
      .toBe('https://afk4.net/s/482913?o=11111111-1111-1111-1111-111111111111');
    expect(pcSignInUrl('482913', null)).toBe('https://afk4.net/s/482913');
  });

  // Над идущей сессией родитель перерисовывается каждую секунду и отдаёт новый onClose. Эффект с
  // фокусом зависел от него и возвращал курсор в телефон, стоило уйти в ПИН-код по Tab.
  it('перерисовка родителя не отбирает фокус у ПИН-кода', () => {
    installFakeHost({ state: null });
    const state = devScenarioState('idle')!;
    const view = (onClose: () => void) => (
      <ShellI18nProvider initialLocale="ru">
        <SignInPanel state={state} onClose={onClose} />
      </ShellI18nProvider>
    );
    const { rerender } = render(view(() => {}));
    expect(screen.getByLabelText('Номер телефона')).toHaveFocus();

    screen.getByLabelText('ПИН-код').focus();
    rerender(view(() => {}));

    expect(screen.getByLabelText('ПИН-код')).toHaveFocus();
  });
});
