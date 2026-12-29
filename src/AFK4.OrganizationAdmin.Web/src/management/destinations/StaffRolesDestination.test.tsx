import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PIN_LENGTH } from '@afk4/contracts';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { permissionNames } from '../../operatorPermissions';
import type { StaffUserDto } from '../../operatorApiClients';
import { ToastProvider } from '@afk4/ui/react';

const createStaffInvite = mock(async () => ({ staffInviteId: 'inv-1', code: 'ABCD-1234', expiresAtUtc: '2026-01-08T00:00:00Z' }));
const updateStaffUserProfile = mock(async () => ({ staffUserId: 'u1', userName: 'operator1x', displayName: 'Марина Сидорова', roleNames: ['operator'], isActive: true }));
const updateStaffUserRoles = mock(async () => ({ staffUserId: 'u1', userName: 'operator1', displayName: 'Марина Сидорова', roleNames: ['shift_supervisor'], isActive: true }));
const updateStaffUserState = mock(async (_branchId: string, _staffUserId: string, request: Record<string, unknown>) => ({
  staffUserId: 'u1',
  userName: 'operator1',
  displayName: 'Марина Сидорова',
  roleNames: ['operator'],
  isActive: request.isActive
}));
const resetStaffUserPassword = mock(async () => ({ staffUserId: 'u1', userName: 'operator1', displayName: 'Марина Сидорова', roleNames: ['operator'], isActive: true }));
const getStaffCandidates = mock(async () => [
  { staffUserId: 'c1', userName: 'dilnoza', displayName: 'Дильноза Каримова', isActive: true, branchNames: ['Филиал Север'] },
  { staffUserId: 'c2', userName: 'rustam', displayName: 'Рустам Назаров', isActive: true, branchNames: [] }
]);
const removeStaffFromBranch = mock(async () => undefined);

const actualHelpers = await import('../../operatorHelpers');
mock.module('../../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    settings: { createStaffInvite, updateStaffUserProfile, updateStaffUserRoles, updateStaffUserState, resetStaffUserPassword, getStaffCandidates, removeStaffFromBranch, listStaffInvites: async () => [] }
  })
}));

const { StaffRolesDestination } = await import('./StaffRolesDestination');

afterAll(() => {
  mock.module('../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  createStaffInvite.mockClear();
  updateStaffUserProfile.mockClear();
  updateStaffUserRoles.mockClear();
  updateStaffUserState.mockClear();
  resetStaffUserPassword.mockClear();
  getStaffCandidates.mockClear();
  removeStaffFromBranch.mockClear();
});

const wrap = (ui: React.ReactNode) =>
  render(<I18nProvider initialLocale="ru"><ToastProvider>{ui}</ToastProvider></I18nProvider>);

const session = (perms: string[], staffUserId?: string, isSupportSession?: boolean) => ({ permissions: perms, organizationId: 'org', displayName: 'x', staffUserId, isSupportSession }) as never;

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: { accessToken: 't', organizationId: 'org', permissions: [permissionNames.manageBranchStaff, permissionNames.manageRoles] },
  branchId: 'b1'
};

const staffUserId = '11111111-1111-1111-1111-111111111111';

const staffUsers: StaffUserDto[] = [{
  staffUserId,
  userName: 'operator1',
  displayName: 'Марина Сидорова',
  roleNames: ['operator'],
  isActive: true
} as never];

describe('StaffRolesDestination', () => {
  it('renders the section title', () => {
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={[]} />);
    expect(screen.getByRole('heading', { name: 'Сотрудники и роли' })).toBeTruthy();
  });

  it('renders a staff row with login, role and status columns', () => {
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={staffUsers} />);
    expect(screen.getByText('Марина Сидорова')).toBeTruthy();
    expect(screen.getByText('operator1')).toBeTruthy();
    expect(screen.getByText('Администратор')).toBeTruthy();
    expect(screen.getByText('активен')).toBeTruthy();
  });

  it('calls onDirtyChange(false) on mount since the section saves per-action', () => {
    const onDirtyChange = mock(() => {});
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={[]} onDirtyChange={onDirtyChange} />);
    expect(onDirtyChange).toHaveBeenCalledWith(false);
  });

  it('shows a four-column staff table as its loading shape', async () => {
    const { container } = wrap(
      <StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={staffUsers} loadStatus="loading" />
    );
    await waitFor(() => expect(container.querySelector('[data-skeleton="table"]')).toBeTruthy());
    expect(container.querySelectorAll('[data-skeleton="table"] .ctable-head > span')).toHaveLength(4);
    expect(screen.queryByText('Марина Сидорова')).toBeNull();
  });

  it('shows the concrete error detail and retries via onRetry when loadStatus is failed', () => {
    const onRetry = mock(() => {});
    wrap(
      <StaffRolesDestination
        backend={null}
        session={session([])}
        currencyCode="TJS"
        staffUsers={staffUsers}
        loadStatus="failed"
        failure={{ title: '', detail: 'boom', retryCanHelp: true }}
        onRetry={onRetry}
      />
    );
    expect(screen.getByText('boom')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows a create-first-staff empty state when there are no staff members', () => {
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={[]} />);
    expect(screen.getByText('Нет сотрудников')).toBeTruthy();
  });

  it('hides the "+ Сотрудник" primary action and row menu without canManageBranchStaff', () => {
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={staffUsers} />);
    expect(screen.queryByRole('button', { name: '+ Сотрудник' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Действия' })).toBeNull();
  });

  it('hides the "+ Сотрудник" button during a support session, even with canManageBranchStaff', () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff], undefined, true)}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    expect(screen.queryByRole('button', { name: '+ Сотрудник' })).toBeNull();
  });

  it('shows the "+ Сотрудник" button for a regular staff member with canManageBranchStaff', () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff], undefined, false)}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    expect(screen.getByRole('button', { name: '+ Сотрудник' })).toBeTruthy();
  });

  it('clicking a row opens the drawer with profile, role and access sections', () => {
    wrap(<StaffRolesDestination backend={null} session={session([])} currencyCode="TJS" staffUsers={staffUsers} />);
    fireEvent.click(screen.getByText('Марина Сидорова'));
    const drawer = screen.getByRole('complementary');
    expect(within(drawer).getByText('Профиль')).toBeTruthy();
    expect(within(drawer).getByText('Роль')).toBeTruthy();
    expect(within(drawer).getByText('Доступ')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Логин профиля' })).toHaveValue('operator1');
  });

  it('"+ Сотрудник" adds by phone, sends every selected role and shows the first sign-in code', async () => {
    const onFeedback = mock(() => {});
    createStaffInvite.mockImplementationOnce(async () => ({ staffInviteId: 'i2', code: '482915', expiresAtUtc: '2026-09-26T10:00:00Z' }));
    wrap(<StaffRolesDestination backend={backend as never} session={session([permissionNames.manageBranchStaff])} currencyCode="TJS" staffUsers={staffUsers} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Сотрудник' }));
    expect(screen.getByRole('dialog', { name: 'Добавить сотрудника' })).toBeTruthy();
    // Логина в форме нет: сотрудник входит номером, логином становятся цифры номера.
    expect(screen.queryByRole('textbox', { name: 'Логин для входа' })).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'Имя в смене' }), { target: { value: 'Новый сотрудник' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Телефон сотрудника' }), { target: { value: '+992 93 738 00 70' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Email (необязательно)' }), { target: { value: 'new@club.tj' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Администратор' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Управляющий' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Техник' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить сотрудника' }));

    await waitFor(() => expect(createStaffInvite).toHaveBeenCalledTimes(1));
    expect(createStaffInvite).toHaveBeenCalledWith('b1', expect.objectContaining({
      organizationId: 'org',
      userName: '992937380070',
      displayName: 'Новый сотрудник',
      phoneNumber: '+992 93 738 00 70',
      email: 'new@club.tj',
      roleNames: ['branch_manager', 'technician']
    }));
    // Код диктуют вслух — тройками, как его и читают.
    expect(await screen.findByDisplayValue('482 915')).toBeTruthy();
  });

  it('saves a profile edit from the drawer via updateStaffUserProfile and merges the result', async () => {
    const onStaffUsersChange = mock(() => {});
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
        onStaffUsersChange={onStaffUsersChange}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Логин профиля' }), { target: { value: 'operator1x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updateStaffUserProfile).toHaveBeenCalledWith('b1', staffUserId, expect.objectContaining({
      organizationId: 'org',
      userName: 'operator1x'
    })));
    await waitFor(() => expect(onStaffUsersChange).toHaveBeenCalled());
  });

  it('changes the complete role set via updateStaffUserRoles', async () => {
    const multiRoleStaffUsers: StaffUserDto[] = [{ ...staffUsers[0], roleNames: ['operator', 'branch_manager'] } as never];
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff, permissionNames.manageRoles])}
        currencyCode="TJS"
        staffUsers={multiRoleStaffUsers}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Администратор' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Техник' }));
    fireEvent.click(screen.getByRole('button', { name: 'Обновить роль' }));

    await waitFor(() => expect(updateStaffUserRoles).toHaveBeenCalledWith('b1', staffUserId, {
      organizationId: 'org',
      roleNames: ['branch_manager', 'technician']
    }));
  });

  it('disables the role section without canManageRoles', () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    expect(screen.getByRole('checkbox', { name: 'Администратор' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Обновить роль' })).toBeDisabled();
    // Почему серое — сказано словами: роли назначает только владелец.
    expect(screen.getByRole('note')).toHaveTextContent('Роли сотрудника назначает только владелец клуба.');
  });

  it('does not offer access deactivation for the authenticated staff user', () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff], staffUserId)}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );

    fireEvent.click(screen.getByText('Марина Сидорова'));

    expect(screen.queryByRole('button', { name: 'Отключить сотрудника' })).toBeNull();
  });

  it('disabling access asks for confirmation before calling updateStaffUserState with isActive:false', async () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.click(screen.getByRole('button', { name: 'Отключить сотрудника' }));

    expect(updateStaffUserState).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Отключить сотрудника' }));
    await waitFor(() => expect(updateStaffUserState).toHaveBeenCalledWith('b1', staffUserId, expect.objectContaining({ isActive: false })));
  });

  it('re-enabling access calls updateStaffUserState with isActive:true directly, without a confirm dialog', async () => {
    const disabledStaffUsers: StaffUserDto[] = [{ ...staffUsers[0], isActive: false } as never];
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={disabledStaffUsers}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.click(screen.getByRole('button', { name: 'Включить сотрудника' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(updateStaffUserState).toHaveBeenCalledWith('b1', staffUserId, expect.objectContaining({ isActive: true })));
  });

  it('rejects a reset password shorter than the minimum without opening a confirm dialog', () => {
    const onFeedback = mock(() => {});
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
        onFeedback={onFeedback}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.change(screen.getByLabelText('Новый ПИН-код для входа'), {
      // Короче минимума, каким бы он ни был: правило живёт в @afk4/contracts.
      target: { value: 'x'.repeat(PIN_LENGTH) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить ПИН-код' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(resetStaffUserPassword).not.toHaveBeenCalled();
    expect(onFeedback).toHaveBeenCalledWith(expect.objectContaining({ state: 'failed' }));
  });

  it('resetting a password of valid length asks for confirmation before calling resetStaffUserPassword', async () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.change(screen.getByLabelText('Новый ПИН-код для входа'), { target: { value: '246813' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить ПИН-код' }));

    expect(resetStaffUserPassword).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Сбросить ПИН-код' }));
    await waitFor(() => expect(resetStaffUserPassword).toHaveBeenCalledWith('b1', staffUserId, {
      organizationId: 'org',
      newPassword: '246813'
    }));
  });

  // Сотрудника другого филиала раньше было не поставить в этот (приглашение на тот же телефон
  // отказывает), а снятого с последнего филиала не показывал ни один список.
  it('adds someone from the network to this branch with the chosen roles', async () => {
    const onStaffUsersChange = mock(() => {});
    updateStaffUserRoles.mockImplementationOnce(async () => ({ staffUserId: 'c2', userName: 'rustam', displayName: 'Рустам Назаров', roleNames: ['technician'], isActive: true }));
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff, permissionNames.manageRoles])}
        currencyCode="TJS"
        staffUsers={staffUsers}
        onStaffUsersChange={onStaffUsersChange}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '+ Сотрудник из сети' }));

    expect(await screen.findByText('Работает: Филиал Север')).toBeTruthy();
    expect(screen.getByText('Без филиала: войти ему некуда')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Рустам Назаров/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Администратор' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Техник' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в филиал' }));

    await waitFor(() => expect(updateStaffUserRoles).toHaveBeenCalledWith('b1', 'c2', { organizationId: 'org', roleNames: ['technician'] }));
    await waitFor(() => expect(onStaffUsersChange).toHaveBeenCalledWith([...staffUsers, expect.objectContaining({ staffUserId: 'c2' })]));
  });

  it('offers adding from the network and removing from the branch to the owner only', () => {
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff])}
        currencyCode="TJS"
        staffUsers={staffUsers}
      />
    );
    expect(screen.queryByRole('button', { name: '+ Сотрудник из сети' })).toBeNull();
    fireEvent.click(screen.getByText('Марина Сидорова'));
    expect(screen.queryByRole('button', { name: 'Снять с филиала' })).toBeNull();
  });

  it('removes someone from this branch after confirmation, without disabling them', async () => {
    const onStaffUsersChange = mock(() => {});
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff, permissionNames.manageRoles])}
        currencyCode="TJS"
        staffUsers={staffUsers}
        onStaffUsersChange={onStaffUsersChange}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    fireEvent.click(screen.getByRole('button', { name: 'Снять с филиала' }));
    expect(removeStaffFromBranch).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Снять с филиала' }));

    await waitFor(() => expect(removeStaffFromBranch).toHaveBeenCalledWith('b1', staffUserId));
    await waitFor(() => expect(onStaffUsersChange).toHaveBeenCalledWith([]));
    expect(updateStaffUserState).not.toHaveBeenCalled();
  });

  it('does not offer removing yourself or an owner from the branch', () => {
    const owner = { ...staffUsers[0], staffUserId: '22222222-2222-2222-2222-222222222222', displayName: 'Владелец Сети', roleNames: ['organization_owner'] } as never;
    wrap(
      <StaffRolesDestination
        backend={backend as never}
        session={session([permissionNames.manageBranchStaff, permissionNames.manageRoles], staffUserId)}
        currencyCode="TJS"
        staffUsers={[...staffUsers, owner]}
      />
    );
    fireEvent.click(screen.getByText('Марина Сидорова'));
    expect(screen.queryByRole('button', { name: 'Снять с филиала' })).toBeNull();
    fireEvent.click(screen.getByText('Владелец Сети'));
    expect(screen.queryByRole('button', { name: 'Снять с филиала' })).toBeNull();
  });
});

describe('StaffRolesDestination: пустое имя', () => {
  it('просит имя, а не название', () => {
    wrap(<StaffRolesDestination backend={backend as never} session={session([permissionNames.manageBranchStaff])} currencyCode="TJS" staffUsers={[]} />);
    fireEvent.click(screen.getAllByRole('button', { name: /Сотрудник/ })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.submit(dialog.querySelector('form')!);
    expect(within(dialog).getByText('Введите имя')).toBeInTheDocument();
  });
});

// Повторное нажатие после выдачи кода гасило показанный код и слало второе SMS.
describe('StaffRolesDestination: код первого входа', () => {
  it('после выдачи кода остаётся одна кнопка «Готово», а форма второй раз не уходит', async () => {
    createStaffInvite.mockImplementationOnce(async () => ({ staffInviteId: 'i2', code: '482915', expiresAtUtc: '2026-09-26T10:00:00Z' }));
    wrap(<StaffRolesDestination backend={backend as never} session={session([permissionNames.manageBranchStaff])} currencyCode="TJS" staffUsers={[]} />);
    fireEvent.click(screen.getAllByRole('button', { name: /Сотрудник/ })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Телефон сотрудника' }), { target: { value: '+992935556677' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Имя в смене' }), { target: { value: 'Фаррух' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Добавить сотрудника' }));
    await within(dialog).findByDisplayValue('482 915');

    expect(within(dialog).queryByRole('button', { name: 'Добавить сотрудника' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Отмена' })).toBeNull();
    expect(within(dialog).getByRole('textbox', { name: 'Телефон сотрудника' })).toBeDisabled();
    fireEvent.submit(dialog.querySelector('form')!);
    expect(createStaffInvite).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Готово' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
