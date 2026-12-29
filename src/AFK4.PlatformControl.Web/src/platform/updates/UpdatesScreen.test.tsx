import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/i18n/I18nProvider';
import { PlatformApiError } from '@/api/platformTransport';
import { UpdatesScreen } from './UpdatesScreen';
import { ToastProvider } from '@afk4/ui/react';
import { chooseOption } from '@afk4/ui/react/testing';

afterEach(cleanup);

function rolloutRow(state: string) {
  return {
    updateRolloutId: 'r1', updatePackageId: 'p1', component: 'organization-admin', version: '1.4.0',
    channel: 'stable', state, targetKind: 'organization', organizationIds: ['org-1'], branchIds: [],
    deviceIds: [], batchPercent: 100, reason: 'Публикация', createdByPlatformAdminUserId: 'a1',
    createdAtUtc: '2026-07-29T11:00:00Z', startsAtUtc: '2026-07-29T11:00:00Z', completedAtUtc: null
  };
}

const packageRow = {
  updatePackageId: 'p1', component: 'organization-admin', version: '1.4.0', channel: 'stable',
  artifactUri: 'https://updates.afk4.net/admin.msi', sha256: 'a'.repeat(64), signature: 'sig',
  signatureAlgorithm: 'ecdsa-p256-sha256-ieee-p1363', sizeBytes: 1024, state: 'registered',
  releaseNotes: 'Safe release.', createdByPlatformAdminUserId: 'a1', createdAtUtc: '2026-07-29T10:00:00Z',
  validatedByPlatformAdminUserId: null, validatedAtUtc: null, retiredAtUtc: null
};

function setup(
  state: string = 'registered',
  rollouts: unknown[] = [],
  { packages = [{ ...packageRow, state }], canRegisterPackages = true, canManageRollouts = true, listRollouts = mock().mockResolvedValue(rollouts), progress = null }:
    { packages?: unknown[]; canRegisterPackages?: boolean; canManageRollouts?: boolean; listRollouts?: ReturnType<typeof mock>; progress?: unknown } = {}
) {
  const updates = {
    listPackages: mock().mockResolvedValue(packages),
    listRollouts,
    registerPackage: mock(),
    changePackageState: mock().mockResolvedValue({ ...packageRow, state: 'validated' }),
    createRollout: mock().mockResolvedValue({}),
    changeRolloutState: mock().mockResolvedValue(rolloutRow('paused')),
    changeRolloutBatch: mock().mockResolvedValue(rolloutRow('active')),
    getRolloutProgress: progress === null ? mock().mockRejectedValue(new Error('no progress')) : mock().mockResolvedValue(progress)
  };
  render(
    <I18nProvider><ToastProvider>
      <UpdatesScreen client={updates as never} canManagePackages={canRegisterPackages} canManageRollouts={canManageRollouts} />
    </ToastProvider></I18nProvider>
  );
  return { updates };
}

describe('UpdatesScreen', () => {
  it('shows the global package catalog and validates a registered package with a reason', async () => {
    const { updates } = setup();
    await screen.findByText('Панель AFK4.NET');
    fireEvent.click(screen.getByRole('button', { name: 'Проверить пакет' }));
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Подпись и хеш проверены.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить проверку' }));
    await waitFor(() => expect(updates.changePackageState).toHaveBeenCalledWith('p1', 'validated', 'Подпись и хеш проверены.'));
  });

  // Публикация по умолчанию доходит до КАЖДОГО ПК канала, включая клубы, заведённые позже:
  // «все клубы» без списка, а не снимок списка клубов на момент нажатия.
  it('publishes a validated package to every club at once by default', async () => {
    const { updates } = setup('validated');
    await screen.findByText('Панель AFK4.NET');
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Опубликовать' })[1]);
    await waitFor(() => expect(updates.createRollout).toHaveBeenCalled());
    const request = updates.createRollout.mock.calls[0][0];
    expect(request.targetKind).toBe('all');
    expect(request.organizationIds).toEqual([]);
    expect(request.batchPercent).toBe(100);
  });

  // Волна выбирается явно: без выбора сборка уходит всем.
  it('publishes to a part of the PCs when a smaller share is chosen', async () => {
    const { updates } = setup('validated');
    await screen.findByText('Панель AFK4.NET');
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
    chooseOption(screen.getByLabelText('Кому сначала'), '25% ПК');
    fireEvent.click(screen.getAllByRole('button', { name: 'Опубликовать' })[1]);
    await waitFor(() => expect(updates.createRollout).toHaveBeenCalled());
    expect(updates.createRollout.mock.calls[0][0].batchPercent).toBe(25);
  });

  // Ход раздачи на виду: волна, которую забыли расширить, и сбои не прячутся.
  it('shows how far a live delivery got and widens a partial one', async () => {
    const { updates } = setup('validated', [{ ...rolloutRow('active'), batchPercent: 25 }], {
      progress: {
        updateRolloutId: 'r1', state: 'active', batchPercent: 25, targetDeviceCount: 40, inBatchDeviceCount: 10,
        reportedDeviceCount: 8, notReportedDeviceCount: 2,
        statuses: [{ status: 'installed', deviceCount: 7 }, { status: 'failed', deviceCount: 1 }], problemDevices: []
      }
    });

    expect(await screen.findByTestId('rollout-progress')).toHaveTextContent('Обновлено 7 из 10 ПК · 25% ПК · сбоев: 1 · не на связи: 2');

    fireEvent.click(screen.getByRole('button', { name: /^Ещё действия/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Расширить раздачу' }));
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Первая волна прошла чисто' } });
    fireEvent.click(screen.getByRole('button', { name: 'Расширить' }));

    await waitFor(() => expect(updates.changeRolloutBatch).toHaveBeenCalledWith('r1', 100, 'Первая волна прошла чисто'));
  });

  // Остановка и пометка к откату существовали на сервере и не вызывались ниоткуда: плохая сборка
  // уезжала на весь парк, и прекратить раздачу было нечем.
  it('stops a rollout that is already going out, with a reason for the journal', async () => {
    const { updates } = setup('validated', [rolloutRow('active')]);
    await screen.findByText('Раздаётся');

    fireEvent.click(screen.getByRole('button', { name: 'Остановить' }));
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Клубы сообщают о падениях' } });
    fireEvent.click(screen.getByRole('button', { name: 'Остановить раздачу' }));

    await waitFor(() => expect(updates.changeRolloutState)
      .toHaveBeenCalledWith('r1', 'paused', 'Клубы сообщают о падениях'));
  });

  it('resumes a stopped rollout and can still flag it for rollback', async () => {
    const { updates } = setup('validated', [rolloutRow('paused')]);
    await screen.findByText('Остановлена');

    // Откат необратим и живёт в «⋯» строки; на виду — следующий обычный шаг «Возобновить».
    fireEvent.click(screen.getByRole('button', { name: /^Ещё действия/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Пометить к откату' }));
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Версия ломает кассу' } });
    // Подпись кнопки подтверждения намеренно отличается от подписи в строке: одинаковые подписи в
    // одном дереве означают, что ни тест, ни человек с клавиатуры не отличают «открыть» от «сделать».
    fireEvent.click(screen.getByRole('button', { name: 'Остановить и отметить к откату' }));

    await waitFor(() => expect(updates.changeRolloutState)
      .toHaveBeenCalledWith('r1', 'rollback-requested', 'Версия ломает кассу'));
    expect(screen.getByRole('button', { name: 'Возобновить' })).toBeInTheDocument();
  });

  // Сервер отвечает отказом на попытку изменить завершённую раскатку, поэтому кнопки, которая
  // обещает это сделать, быть не должно.
  it('offers nothing for a rollout that is already finished', async () => {
    setup('validated', [rolloutRow('rolled-back')]);
    await screen.findByText('Откачена');

    expect(screen.queryByRole('button', { name: 'Остановить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Возобновить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Пометить к откату' })).toBeNull();
  });

  // Причина обязательна на сервере: без неё запрос вернётся отказом, а человек не поймёт почему.
  it('will not send a state change without a reason', async () => {
    const { updates } = setup('validated', [rolloutRow('active')]);
    await screen.findByText('Раздаётся');

    fireEvent.click(screen.getByRole('button', { name: 'Остановить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Остановить раздачу' }));

    expect(updates.changeRolloutState).not.toHaveBeenCalled();
  });

  // Раздачу, которая уже идёт всем, расширять некуда: пункта нет.
  it('offers no widening for a delivery that already reaches every PC', async () => {
    setup('validated', [rolloutRow('active')]);
    await screen.findByText('Раздаётся');
    fireEvent.click(screen.getByRole('button', { name: /^Ещё действия/ }));
    expect(screen.queryByRole('menuitem', { name: 'Расширить раздачу' })).toBeNull();
  });

  // Форма отправляла имена приложений, которых сервер не знает («organization_admin»), и
  // регистрация пакета падала целиком — каждый раз, на любом приложении.
  it('регистрирует пакет под тем именем приложения, которое принимает сервер', async () => {
    const { updates } = setup();
    await screen.findByText('Панель AFK4.NET');
    fireEvent.click(screen.getAllByRole('button', { name: 'Зарегистрировать пакет' })[0]!);

    fireEvent.change(screen.getByLabelText('Версия'), { target: { value: '1.5.0' } });
    fireEvent.change(screen.getByLabelText('Размер файла, байт'), { target: { value: '2048' } });
    fireEvent.change(screen.getByLabelText('Ссылка на установщик'), { target: { value: 'https://updates.afk4.net/admin.msi' } });
    fireEvent.change(screen.getByLabelText('Отпечаток SHA-256'), { target: { value: 'b'.repeat(64) } });
    fireEvent.change(screen.getByLabelText('Подпись'), { target: { value: 'sig' } });
    fireEvent.change(screen.getByLabelText('Описание релиза'), { target: { value: 'Ничего страшного.' } });
    fireEvent.submit(screen.getByLabelText('Версия').closest('form')!);

    await waitFor(() => expect(updates.registerPackage).toHaveBeenCalled());
    expect(updates.registerPackage.mock.calls[0][0].component).toBe('organization-admin');
  });

  // Раскатки и каталог пакетов — разные запросы. Отказ раскаток не должен стирать каталог, но и
  // «Опубликовать» без них показывать нельзя: по раскаткам экран понимает, что сборка уже
  // опубликована, и без них предложил бы выложить её второй раз.
  it('отказ раскаток оставляет каталог, прячет публикацию и повторяет только раскатки', async () => {
    const { updates } = setup('validated', [], { listRollouts: mock()
      .mockRejectedValueOnce(new PlatformApiError(500, 'boom'))
      .mockResolvedValue([]) });

    expect(await screen.findByText('Панель AFK4.NET')).toBeInTheDocument();
    expect(await screen.findByText('Не удалось загрузить раздачи. Пока их нет, публиковать и менять раздачу нельзя')).toBeInTheDocument();
    expect(screen.getByText('Сервер вернул ошибку. Повторите позже.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Опубликовать' })).toBeNull();
    const packageCalls = updates.listPackages.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByRole('button', { name: 'Опубликовать' })).toBeInTheDocument();
    expect(updates.listPackages.mock.calls.length).toBe(packageCalls);
    expect(updates.listRollouts).toHaveBeenCalledTimes(2);
  });

  it('пустой каталог зовёт зарегистрировать первый пакет', async () => {
    setup('registered', [], { packages: [] });

    fireEvent.click(await screen.findByRole('button', { name: 'Зарегистрировать первый пакет' }));

    expect(screen.getByLabelText('Версия')).toBeInTheDocument();
  });

  // Раздел открыт по праву на просмотр, а регистрацию сервер спрашивает по отдельному праву на
  // пакеты. Кнопка «Зарегистрировать пакет» раньше висела у всех, и ответом на неё был отказ.
  it('без права на пакеты не зовёт регистрировать, а говорит, у кого это право', async () => {
    setup('registered', [], { packages: [], canRegisterPackages: false });

    expect(await screen.findByText('Это может сотрудник платформы с правом «Загружать и отзывать пакеты обновлений».')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зарегистрировать первый пакет' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Зарегистрировать пакет' })).toBeNull();
  });

  // «Проверить» и «Снять» — право на пакеты, «Опубликовать» и рычаги раскатки — право на
  // раскатки. Раньше их видел каждый, кто открыл раздел.
  it('без права на раскатки не предлагает публиковать', async () => {
    setup('validated', [], { canManageRollouts: false });
    // «Снять пакет» — необратимое, в «⋯» строки.
    fireEvent.click(await screen.findByRole('button', { name: /^Ещё действия/ }));
    expect(screen.getByRole('menuitem', { name: 'Снять пакет' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Опубликовать' })).toBeNull();
  });

  it('без права на пакеты не предлагает проверять и снимать пакет', async () => {
    setup('registered', [], { canRegisterPackages: false });
    await screen.findByText('Панель AFK4.NET');
    expect(screen.queryByRole('button', { name: 'Проверить пакет' })).toBeNull();
  });
});

// Помеченная к откату раздача оставляла тревогу у клубов навсегда: в интерфейсе выхода не было.
it('closes a rollback-requested rollout', async () => {
  const { updates } = setup('validated', [rolloutRow('rollback-requested')]);
  fireEvent.click(await screen.findByRole('button', { name: 'Откат выполнен' }));
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'ПК вернули на прежнюю версию' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Откат выполнен' }).at(-1)!);
  await waitFor(() => expect(updates.changeRolloutState).toHaveBeenCalledWith('r1', 'rolled-back', 'ПК вернули на прежнюю версию'));
});
