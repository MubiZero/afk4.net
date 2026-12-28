import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { permissionNames } from '../../../operatorPermissions';
import type { DeviceInventoryItemDto } from '../../../operatorApiClients';
import { ToastProvider } from '@afk4/ui/react';
import { chooseOption } from '@afk4/ui/react/testing';

const getDeviceDetail = mock(async () => ({
  machineName: 'PC-VIP-01',
  isOnline: true,
  isLocked: false,
  zoneName: 'Зал VIP',
  seatName: 'PC-01',
  lastHeartbeatAtUtc: '2026-07-16T10:00:00Z',
  agentVersion: '1.2.3',
  shellVersion: '1.0.0',
  activeCredentialCount: 1,
  installedAppCount: 4
}));
const listDevices = mock(async () => []);
const rotateDeviceCredential = mock(async () => ({ credentialId: '33333333-3333-3333-3333-333333333333', credentialSecret: 'top-secret' }));
const revokeDeviceCredential = mock(async () => undefined);
const assignDeviceSeat = mock(async () => ({}));
const renameDevice = mock(async () => ({}));
const removeDevice = mock(async () => ({}));
const listDeviceCommands = mock(async () => [
  {
    deviceId: '11111111-1111-1111-1111-111111111111',
    commandId: 'cmd-1',
    type: 'lock',
    status: 'failed',
    message: 'Agent timeout',
    createdAtUtc: '2026-07-16T09:58:00Z',
    updatedAtUtc: '2026-07-16T09:59:00Z'
  }
]);

const actualHelpers = await import('../../../operatorHelpers');
mock.module('../../../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    settings: { assignDeviceSeat },
    devices: {
      getDeviceDetail,
      listDevices,
      rotateDeviceCredential,
      revokeDeviceCredential,
      renameDevice,
      removeDevice,
      listDeviceCommands
    }
  })
}));

const { DevicesTab } = await import('./DevicesTab');

afterAll(() => {
  mock.module('../../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  getDeviceDetail.mockClear();
  listDevices.mockClear();
  rotateDeviceCredential.mockClear();
  revokeDeviceCredential.mockClear();
  assignDeviceSeat.mockClear();
  renameDevice.mockClear();
  removeDevice.mockClear();
});

const wrap = (ui: React.ReactNode) =>
  render(<I18nProvider initialLocale="ru"><ToastProvider>{ui}</ToastProvider></I18nProvider>);

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: {
    accessToken: 't',
    organizationId: 'org',
    permissions: [
      permissionNames.assignDeviceSeat,
      permissionNames.viewDeviceDetail,
      permissionNames.rotateDeviceCredential,
      permissionNames.revokeDeviceCredential
    ]
  },
  branchId: 'b1'
};

const deviceInventory: DeviceInventoryItemDto[] = [{
  deviceId: '11111111-1111-1111-1111-111111111111',
  machineName: 'PC-VIP-01',
  zoneName: 'Зал VIP',
  seatName: 'PC-01',
  seatId: '22222222-2222-2222-2222-222222222222',
  isOnline: true,
  isLocked: false,
  agentVersion: '1.2.3',
  installedAppCount: 4,
  pendingCommandCount: 0,
  failedCommandCount: 0,
  lastHeartbeatAtUtc: '2026-07-16T10:00:00Z'
} as never];

const layoutSeatOptions = [{ seatId: '22222222-2222-2222-2222-222222222222', label: 'Зал VIP · PC-01' }];

const baseProps = {
  deviceInventory,
  layoutSeatOptions,
  canManageBranchSettings: false,
  canViewDeviceCommands: false,
  onDeviceInventoryChange: mock(() => {}),
  onReload: mock(async () => {}),
  onFeedback: mock(() => {})
};

describe('DevicesTab', () => {
  it('renders the device inventory list with status', () => {
    const { container } = wrap(
      <DevicesTab
        {...baseProps}
        backend={null}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    expect(screen.getByText('PC-VIP-01')).toBeTruthy();
    expect(container.querySelector('.mgmt-status-pair')?.textContent).toContain('онлайн');
  });

  // Пять фактов одной строкой («Версия · приложений · в работе · ошибок · время») обрезались на
  // «ошибо…» и прятали как раз то, ради чего смотрят колонку. Теперь в строке — время связи и
  // отметки только о зависших и упавших командах; версия и приложения — в карточке ПК.
  it('в колонке состояния — время связи и отметки только о командах, которые ждут или упали', () => {
    const props = { ...baseProps, backend: null, canAssignDeviceSeat: false, canViewDeviceDetail: false, canRotateDeviceCredential: false, canRevokeDeviceCredential: false };
    const { container, unmount } = wrap(<DevicesTab {...props} />);
    const quiet = container.querySelectorAll('.mgmt-status-pair')[1];
    expect(quiet?.querySelectorAll('.ui-chip')).toHaveLength(0);
    expect(quiet?.textContent).not.toContain('1.2.3');
    unmount();

    const troubled = [{ ...deviceInventory[0], pendingCommandCount: 2, failedCommandCount: 5 } as never];
    const again = wrap(<DevicesTab {...props} deviceInventory={troubled} />);
    const cell = again.container.querySelectorAll('.mgmt-status-pair')[1];
    expect(within(cell as HTMLElement).getByText('2 команды в работе')).toBeTruthy();
    expect(within(cell as HTMLElement).getByText('5 ошибок').className).toContain('is-danger');
  });

  it('has no "+ Подключить устройство" enrollment CTA anywhere — provisioning moved to the Setup Wizard', () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat
        canViewDeviceDetail
        canRotateDeviceCredential
        canRevokeDeviceCredential
      />
    );
    expect(screen.queryByRole('button', { name: '+ Подключить устройство' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Подключить устройство' })).toBeNull();
  });

  it('shows a wizard-provisioning empty state, without a code CTA, when there is no inventory', () => {
    wrap(
      <DevicesTab
        {...baseProps}
        deviceInventory={[]}
        backend={null}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    expect(screen.getByText('Нет подключённых устройств')).toBeTruthy();
    expect(screen.getByText('Устройства появляются здесь, когда ПК подключают через мастер установки.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Подключить устройство' })).toBeNull();
  });

  it('opens the drawer and loads the device card on row click', async () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat
        canViewDeviceDetail
        canRotateDeviceCredential
        canRevokeDeviceCredential
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));
    await waitFor(() => expect(getDeviceDetail).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111'));
    await waitFor(() => expect(screen.getByText('1.2.3')).toBeTruthy());
  });

  it('hides drawer sections without the matching permissions', () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));
    expect(screen.queryByText('Назначение на место')).toBeNull();
    expect(screen.queryByText('Безопасность')).toBeNull();
    expect(getDeviceDetail).not.toHaveBeenCalled();
  });

  // Команды отсюда не отправляют: блокировка и разблокировка живут на Карте, рядом с местом и
  // гостем. Журнал — только чтение, и он не возвращает сюда рычаги управления.
  it('has no command dispatch controls in the drawer — dispatch moved to the Map', () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat
        canViewDeviceDetail
        canViewDeviceCommands
        canRotateDeviceCredential
        canRevokeDeviceCredential
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));
    expect(screen.queryByText('Команды')).toBeNull();
    expect(screen.queryByText('История команд филиала')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Отправить команду' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Обновить историю команд' })).toBeNull();
  });

  // При разборе «команда на ПК не сработала» видно было только состояние последней команды:
  // сколько раз её слали и чем каждая кончилась, узнать было неоткуда, хотя сервер это отдаёт.
  it('показывает журнал отправленных этому ПК команд', async () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canViewDeviceCommands
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));

    expect(await screen.findByText('История команд')).toBeTruthy();
    await waitFor(() => expect(listDeviceCommands).toHaveBeenCalled());
    // Тип, состояние и пояснение приходят машинными словами — на экране они по-русски.
    expect(screen.getByText('Блокировка')).toBeTruthy();
    expect(screen.getByText('не выполнена')).toBeTruthy();
    expect(screen.queryByText('Agent timeout')).toBeNull();
  });

  it('без права на статус команд журнала нет', () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canViewDeviceCommands={false}
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));

    expect(screen.queryByText('История команд')).toBeNull();
  });

  it('assigns a device to a seat from the drawer', async () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat
        canViewDeviceDetail={false}
        canRotateDeviceCredential={false}
        canRevokeDeviceCredential={false}
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));
    fireEvent.click(screen.getByRole('button', { name: 'Назначить устройство' }));
    await waitFor(() => expect(assignDeviceSeat).toHaveBeenCalledWith('b1', '11111111-1111-1111-1111-111111111111', { organizationId: 'org', seatId: '22222222-2222-2222-2222-222222222222' }));
  });

  it('rotates then revokes a device credential behind a confirmation', async () => {
    wrap(
      <DevicesTab
        {...baseProps}
        backend={backend as never}
        canAssignDeviceSeat={false}
        canViewDeviceDetail={false}
        canRotateDeviceCredential
        canRevokeDeviceCredential
      />
    );
    fireEvent.click(screen.getByText('PC-VIP-01'));
    // До ротации отзыв недоступен — нет ключа, ждущего отзыва.
    expect(screen.getByRole('button', { name: 'Отозвать ключ' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Выдать новый ключ' }));
    await waitFor(() => expect(rotateDeviceCredential).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111'));
    expect(await screen.findByDisplayValue('top-secret')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Отозвать ключ' }));
    const confirmDialog = screen.getByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Отозвать ключ' }));
    await waitFor(() => expect(revokeDeviceCredential).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'));
  });

  it('renames with trimmed text and removes only after reason and confirmation', async () => {
    wrap(<DevicesTab {...baseProps} backend={backend as never} canAssignDeviceSeat canViewDeviceDetail={false} canRotateDeviceCredential={false} canRevokeDeviceCredential />);
    fireEvent.click(screen.getByText('PC-VIP-01'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Название устройства' }), { target: { value: '  VIP-02  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Переименовать' }));
    await waitFor(() => expect(renameDevice).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111', { organizationId: 'org', displayName: 'VIP-02' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'Причина удаления' }), { target: { value: '  списан  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить устройство' }));
    expect(removeDevice).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Удалить устройство' }));
    await waitFor(() => expect(removeDevice).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111', { organizationId: 'org', reason: 'списан' }));
    await waitFor(() => expect(baseProps.onReload).toHaveBeenCalled());
  });
});

// «Назначить устройство» заранее выбирало первое место, даже занятое, и молча снимало с него другой ПК.
describe('DevicesTab: занятое место', () => {
  const free = '44444444-4444-4444-4444-444444444444';
  const newcomer = { ...deviceInventory[0], deviceId: '55555555-5555-5555-5555-555555555555', machineName: 'DESKTOP-7Q2KL', seatId: null, seatName: null, zoneName: null };
  const seats = [...layoutSeatOptions, { seatId: free, label: 'Зал VIP · PC-02' }];
  const open = () => {
    wrap(<DevicesTab {...baseProps} deviceInventory={[deviceInventory[0], newcomer as never]} layoutSeatOptions={seats} backend={backend as never} canAssignDeviceSeat canViewDeviceDetail={false} canRotateDeviceCredential={false} canRevokeDeviceCredential={false} />);
    fireEvent.click(screen.getByText('DESKTOP-7Q2KL'));
  };

  it('по умолчанию выбрано свободное место', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Назначить устройство' }));
    await waitFor(() => expect(assignDeviceSeat).toHaveBeenCalledWith('b1', newcomer.deviceId, expect.objectContaining({ seatId: free })));
  });

  it('занятое место подписано именем ПК, замена спрашивает подтверждение', async () => {
    open();
    chooseOption(screen.getByRole('combobox', { name: 'Рабочее место' }), 'Зал VIP · PC-01 · занято: PC-VIP-01');
    fireEvent.click(screen.getByRole('button', { name: 'Назначить устройство' }));
    expect(assignDeviceSeat).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Заменить' }));
    await waitFor(() => expect(assignDeviceSeat).toHaveBeenCalledTimes(1));
  });
});
