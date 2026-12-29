import { useEffect, useState } from 'react';
import { useFormErrors } from '../../useFormErrors';
import { useI18n } from '@afk4/i18n';
import { PIN_LENGTH, isWellFormedPin, keepPinDigits } from '@afk4/contracts';
import { groupCode, PHONE_PREFIX } from '@afk4/formatting';
import { KeyRound, Pencil, Power, PowerOff, UserMinus, Users } from 'lucide-react';
import { ManagementScreen, ScreenAction } from '../ManagementScreen';
import { MgmtTable } from '../kit/MgmtTable';
import type { RowAction } from '../kit/types';
import { CriticalActionConfirmation } from '../../operatorPrimitives';
import { projectOperatorError } from '../../apiErrors';
import { hasPermission, ownerRoleName, permissionNames, staffRoleOptions } from '../../operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
  isGuid,
  operatorDisplayNameLabel,
  requireBackend,
  staffRoleLabel,
  staffRoleHint
} from '../../operatorHelpers';
import { managementScreenState, type DestinationProps } from './types';
import type { StaffUserDto } from '../../operatorApiClients';
import { Button, Inspector, useBlockedReason, Dialog } from '@afk4/ui/react';
import { ViewOnlyNotice } from '../ViewOnlyNotice';
import { SkeletonTable } from '../../LoadingSkeleton';
import { StaffFromNetworkModal } from './StaffFromNetworkModal';
import { PendingStaffInvites } from './staff/PendingStaffInvites';

// Настоящий тип, а не `Record<string, unknown>`: поле, которого в ответе сервера нет, теперь заметит компилятор.
type StaffUser = StaffUserDto;

// Колонки списка сотрудников — одни на таблицу и её заглушку.
const STAFF_GRID = '1.3fr 1fr 1.1fr 0.8fr';

export function toggleRole(current: string[], role: string): string[] {
  const next = current.includes(role)
    ? current.filter((candidate) => candidate !== role)
    : [...current, role];
  return staffRoleOptions.filter((candidate) => next.includes(candidate));
}

type CriticalAction =
  | { kind: 'disable'; staffUserId: string; name: string }
  | { kind: 'remove-from-branch'; staffUserId: string; name: string }
  | { kind: 'reset-password'; staffUserId: string; name: string; newPassword: string };

// Сотрудники и роли: список+drawer CRUD по эталону «Залы и ПК»/«Тарифы» (см.
// task-C2-staff-brief.md). Одна сущность — сотрудники (набор ролей — в карточке, не отдельный
// список). Все 5 операций (пригласить/профиль/роль/вкл-выкл/сброс пароля) портированы 1:1 из
// прежней формы настроек (удалена вместе с разделом Settings) — те же клиентские вызовы,
// тот же двойной
// permission-гейт (can*-проп + серверный hasPermission на каждый вызов), тот же мёрж результата
// в staffUsers через onStaffUsersChange (без full reload — сервер не отдаёт список целиком).
// Усиление против оригинала: отключение доступа и сброс пароля идут через
// CriticalActionConfirmation (в старой форме их можно было нажать одним кликом).
export function StaffRolesDestination({
  backend,
  session,
  staffUsers,
  onStaffUsersChange,
  onFeedback,
  onDirtyChange,
  loadStatus,
  failure,
  onRetry
}: DestinationProps) {
  const { t } = useI18n();
  const staffRows = staffUsers ?? [];

  const [selectedStaffUserId, setSelectedStaffUserId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const inviteForm = useFormErrors<'phone' | 'name' | 'roles'>();
  const profileForm = useFormErrors<'login' | 'name'>(selectedStaffUserId);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [criticalAction, setCriticalAction] = useState<CriticalAction | null>(null);
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleNames, setInviteRoleNames] = useState<string[]>(['operator']);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  // Растёт после каждого добавления — «Ждут первого входа» перечитывается.
  const [invitesVersion, setInvitesVersion] = useState(0);
  const [profileUserName, setProfileUserName] = useState('');
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [roleNames, setRoleNames] = useState<string[]>(['operator']);
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  // Если выбранный сотрудник пропал из выборки (мёрж после reload) — закрыть drawer, а не
  // показывать устаревшую запись.
  useEffect(() => {
    setSelectedStaffUserId((current) => (current && staffRows.some((user) => user.staffUserId === current) ? current : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffRows]);

  const selectedStaffUser = staffRows.find((user) => user.staffUserId === selectedStaffUserId) ?? null;
  const selectedStaffIsActive = selectedStaffUser?.isActive ?? true;
  const selectedStaffIsSelf = selectedStaffUserId !== null
    && session?.staffUserId?.toLowerCase() === selectedStaffUserId.toLowerCase();

  // Засев формы drawer'а из выбранного сотрудника.
  useEffect(() => {
    if (!selectedStaffUser) return;
    setProfileUserName(selectedStaffUser.userName);
    setProfileDisplayName(operatorDisplayNameLabel(selectedStaffUser.displayName, t));
    const currentRoles = selectedStaffUser.roleNames
      .filter((role) => staffRoleOptions.includes(role as (typeof staffRoleOptions)[number]));
    setRoleNames(currentRoles);
    setNewPassword('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStaffUserId]);

  const canManageBranchStaff = backend !== null && hasPermission(session, permissionNames.manageBranchStaff);
  const canManageRoles = backend !== null && hasPermission(session, permissionNames.manageRoles);
  // Staff invitation and password reset share the ManageBranchStaff permission name with profile/state edits, but the
  // server deliberately does NOT tag these endpoints for platform support. A support session's
  // ManageBranchStaff is still true (profile/state stay allowed), so these need their own gates — visible, enabled
  // buttons that always 403 are worse than ones that are disabled outright.
  const canInviteStaff = canManageBranchStaff && !session?.isSupportSession;
  // Добавить из сети и снять с филиала — это выдача и снятие ролей, то есть право владельца. Под
  // поддержкой платформы роли не меняются вовсе (сервер не пускает туда грант поддержки).
  const canMoveStaff = canManageRoles && !session?.isSupportSession;
  const selectedStaffIsOwner = selectedStaffUser?.roleNames.includes(ownerRoleName) ?? false;
  const canResetStaffPassword = canManageBranchStaff && !session?.isSupportSession;
  // Поле ПИН-кода и кнопка гасли без объяснения — ни у сотрудника без права, ни у поддержки
  // платформы, которой менять чужие ПИН-коды нельзя по построению.
  const resetBlocked = useBlockedReason(
    session?.isSupportSession
      ? t('op.settings.staff.resetBlockedSupport')
      : !canManageBranchStaff
        ? t('op.settings.staff.resetNoPermission')
        : null
  );

  const mergeStaffUser = (staffUser: StaffUser) => {
    const staffUserId = staffUser.staffUserId;
    onStaffUsersChange?.(staffRows.map((item) => (item.staffUserId === staffUserId ? staffUser : item)));
  };

  const openInvite = () => {
    inviteForm.reset();
    setInviteDisplayName('');
    setInvitePhone('');
    setInviteEmail('');
    setInviteRoleNames(['operator']);
    setInviteCode(null);
    setInviteOpen(true);
  };

  const submitInvite = async () => {
    // Код уже выдан: повторная отправка погасила бы его и послала второе SMS. Новый код — «Новый код».
    if (inviteCode !== null) return;
    const label = t('op.settings.action.inviteStaff');
    setBusy(true);
    onFeedback?.({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageBranchStaff)) {
        throw new Error(t('op.settings.staff.error.noPerm'));
      }

      const displayName = inviteDisplayName.trim();
      const phoneNumber = invitePhone.trim();
      // Логин — цифры номера, как в мастере установки: сотрудник входит номером, и придумывать
      // ему «operator3» — лишнее поле, которое никто потом не вспомнит. Номер уникален по сети,
      // значит и такой логин уникален в клубе.
      const userName = phoneNumber.replace(/\D/g, '');
      const email = inviteEmail.trim();
      // Телефон обязателен, почта — нет: сотрудник входит номером, а почты у администратора зала
      // может не быть вовсе.
      if (!inviteForm.check({
        phone: !userName && t('op.form.phoneRequired'),
        name: !displayName && t('op.form.staffNameRequired'),
        roles: inviteRoleNames.length === 0 && t('op.form.required')
      })) {
        onFeedback?.(emptyFeedback);
        return;
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const invite = await apiClients.settings.createStaffInvite(nextBackend.branchId, {
        organizationId: nextBackend.session.organizationId,
        userName,
        displayName,
        phoneNumber,
        email: email.length > 0 ? email : null,
        roleNames: inviteRoleNames
      });
      // Сотрудник появится в списке только после первого входа, когда придумает себе ПИН-код, —
      // поэтому список не обновляем, только показываем код первого входа.
      setInviteCode(invite.code);
      setInvitesVersion((version) => version + 1);
      onFeedback?.({ label, state: 'confirmed', result: t('op.result.inviteIssued') });
    } catch (error) {
      onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitProfile = async () => {
    if (!selectedStaffUser) return;
    const label = t('op.settings.action.updateStaffProfile');
    setBusy(true);
    onFeedback?.({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageBranchStaff)) {
        throw new Error(t('op.settings.staff.error.noPerm'));
      }

      const staffUserId = selectedStaffUser.staffUserId;
      const userName = profileUserName.trim();
      const displayName = profileDisplayName.trim();
      if (!profileForm.check({
        login: !userName && t('op.form.required'),
        name: !displayName && t('op.form.required')
      })) {
        onFeedback?.(emptyFeedback);
        return;
      }
      if (!isGuid(staffUserId)) {
        throw new Error(t('op.settings.staff.error.fillProfile'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const staffUser = await apiClients.settings.updateStaffUserProfile(nextBackend.branchId, staffUserId, {
        organizationId: nextBackend.session.organizationId,
        userName,
        displayName
      });
      mergeStaffUser(staffUser);
      onFeedback?.({ label, state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitRole = async () => {
    if (!selectedStaffUser) return;
    const label = t('op.settings.action.updateRole');
    setBusy(true);
    onFeedback?.({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageRoles)) {
        throw new Error(t('op.settings.staff.error.noPermRoles'));
      }

      const staffUserId = selectedStaffUser.staffUserId;
      if (!isGuid(staffUserId) || roleNames.length === 0 || roleNames.some((role) => !staffRoleOptions.includes(role as (typeof staffRoleOptions)[number]))) {
        throw new Error(t('op.settings.staff.error.selectStaffAndRole'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const staffUser = await apiClients.settings.updateStaffUserRoles(nextBackend.branchId, staffUserId, {
        organizationId: nextBackend.session.organizationId,
        roleNames
      });
      mergeStaffUser(staffUser);
      onFeedback?.({ label, state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitEnable = async (staffUserId: string) => {
    const label = t('op.settings.action.enableStaff');
    setBusy(true);
    onFeedback?.({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageBranchStaff)) {
        throw new Error(t('op.settings.staff.error.noPerm'));
      }
      if (!isGuid(staffUserId)) {
        throw new Error(t('op.settings.staff.error.selectStaff'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const staffUser = await apiClients.settings.updateStaffUserState(nextBackend.branchId, staffUserId, {
        organizationId: nextBackend.session.organizationId,
        isActive: true
      });
      mergeStaffUser(staffUser);
      onFeedback?.({ label, state: 'confirmed', result: t('op.result.staffEnabled') });
    } catch (error) {
      onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  // Включение доступа безобидно (обратимо в один клик) — идёт сразу. Отключение — через
  // CriticalActionConfirmation, т.к. блокирует вход сотруднику (усиление против оригинала).
  const toggleAccess = (staffUser: StaffUser) => {
    const staffUserId = staffUser.staffUserId;
    const name = operatorDisplayNameLabel(staffUser.displayName, t);
    if (staffUser.isActive) {
      setCriticalAction({ kind: 'disable', staffUserId, name });
    } else {
      void submitEnable(staffUserId);
    }
  };

  // Проверка формы — сразу, без диалога подтверждения; подтверждение открывается только для
  // ПИН-кода, который сервер точно примет.
  const requestResetPassword = () => {
    if (!selectedStaffUser) return;
    const staffUserId = selectedStaffUser.staffUserId;
    const trimmedPassword = newPassword.trim();
    if (!isGuid(staffUserId) || !isWellFormedPin(trimmedPassword)) {
      onFeedback?.({ label: t('op.settings.action.resetPassword'), state: 'failed', detail: t('op.settings.staff.error.passwordTooShort') });
      return;
    }

    setCriticalAction({
      kind: 'reset-password',
      staffUserId,
      name: operatorDisplayNameLabel(selectedStaffUser.displayName, t),
      newPassword: trimmedPassword
    });
  };

  const confirmCriticalAction = async () => {
    if (!criticalAction) return;
    const action = criticalAction;
    setCriticalAction(null);

    if (action.kind === 'remove-from-branch') {
      const label = t('op.management.staff.removeFromBranch.cta');
      onFeedback?.({ label, state: 'pending' });
      try {
        const nextBackend = requireBackend(backend, t);
        const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
        await apiClients.settings.removeStaffFromBranch(nextBackend.branchId, action.staffUserId);
        onStaffUsersChange?.(staffRows.filter((item) => item.staffUserId !== action.staffUserId));
        setSelectedStaffUserId(null);
        onFeedback?.({ label, state: 'confirmed', result: t('op.result.staffRemoved') });
      } catch (error) {
        onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
      }
    } else if (action.kind === 'disable') {
      const label = t('op.settings.action.disableStaff');
      onFeedback?.({ label, state: 'pending' });
      try {
        const nextBackend = requireBackend(backend, t);
        if (!hasPermission(nextBackend.session, permissionNames.manageBranchStaff)) {
          throw new Error(t('op.settings.staff.error.noPerm'));
        }

        const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
        const staffUser = await apiClients.settings.updateStaffUserState(nextBackend.branchId, action.staffUserId, {
          organizationId: nextBackend.session.organizationId,
          isActive: false
        });
        mergeStaffUser(staffUser);
        onFeedback?.({ label, state: 'confirmed', result: t('op.result.staffDisabled') });
      } catch (error) {
        onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
      }
    } else {
      const label = t('op.settings.action.resetPassword');
      onFeedback?.({ label, state: 'pending' });
      try {
        const nextBackend = requireBackend(backend, t);
        if (!hasPermission(nextBackend.session, permissionNames.manageBranchStaff)) {
          throw new Error(t('op.settings.staff.error.noPerm'));
        }

        const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
        const staffUser = await apiClients.settings.resetStaffUserPassword(nextBackend.branchId, action.staffUserId, {
          organizationId: nextBackend.session.organizationId,
          newPassword: action.newPassword
        });
        mergeStaffUser(staffUser);
        setNewPassword('');
        onFeedback?.({ label, state: 'confirmed', result: t('op.result.pinReset') });
      } catch (error) {
        onFeedback?.({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
      }
    }
  };

  const rowActions = canManageBranchStaff
    ? (staffUser: StaffUser): RowAction[] => {
      const isActive = staffUser.isActive;
      const isSelf = staffUser.staffUserId.toLowerCase() === session?.staffUserId?.toLowerCase();
      return [
        {
          id: 'edit',
          label: t('common.edit'),
          icon: <Pencil size={14} aria-hidden="true" />,
          onSelect: () => setSelectedStaffUserId(staffUser.staffUserId)
        },
        ...(!isSelf ? [{
          id: 'toggle-access',
          label: isActive ? t('op.settings.action.disableStaff') : t('op.settings.action.enableStaff'),
          icon: isActive ? <PowerOff size={14} aria-hidden="true" /> : <Power size={14} aria-hidden="true" />,
          danger: isActive,
          onSelect: () => toggleAccess(staffUser)
        } satisfies RowAction] : []),
        {
          id: 'reset-password',
          label: t('op.settings.action.resetPassword'),
          icon: <KeyRound size={14} aria-hidden="true" />,
          onSelect: () => setSelectedStaffUserId(staffUser.staffUserId)
        }
      ];
    }
    : undefined;

  return (
    <ManagementScreen
      title={t('op.management.dest.staff')}
      contentWidth="full"
      state={managementScreenState(loadStatus)}
      skeleton={
        <div className="mgmt-master-detail">
          <SkeletonTable gridTemplate={STAFF_GRID} rowActions={canManageBranchStaff} />
        </div>
      }
      failure={failure}
      onRetry={onRetry}
      viewOnly={backend !== null && !canManageBranchStaff ? t('op.management.viewOnly.staff') : null}
    >
      <div className="mgmt-master-detail">
        <MgmtTable<StaffUser>
          columns={[
            { key: 'name', header: t('op.management.staff.col.name'), render: (staffUser) => operatorDisplayNameLabel(staffUser.displayName, t) },
            { key: 'login', header: t('op.management.staff.col.login'), render: (staffUser) => staffUser.userName || t('op.settings.staff.userFallback') },
            {
              key: 'role',
              header: t('op.management.staff.col.role'),
              render: (staffUser) => staffUser.roleNames.map((role) => staffRoleLabel(role, t)).join(', ') || t('op.settings.staff.roleEmpty')
            },
            {
              key: 'status',
              header: t('common.status'),
              render: (staffUser) => staffUser.isActive ? t('op.settings.staff.active') : t('op.settings.staff.inactive')
            }
          ]}
          rows={staffRows}
          rowKey={(staffUser) => staffUser.staffUserId}
          gridTemplate={STAFF_GRID}
          selectedKey={selectedStaffUserId}
          onSelectRow={(staffUser) => setSelectedStaffUserId(staffUser.staffUserId)}
          rowActions={rowActions}
          empty={{
            icon: <Users size={22} aria-hidden="true" />,
            title: t('op.management.staff.staffEmpty.title'),
            description: t('op.management.staff.staffEmpty.description'),
            next: canInviteStaff ? { kind: 'formAbove' } : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') }
          }}
        />
        {(canMoveStaff || canInviteStaff) && (
          <ScreenAction>
            {canMoveStaff && (
              <Button onClick={() => setNetworkOpen(true)}>
                {t('op.management.staff.network.cta')}
              </Button>
            )}
            {canInviteStaff && <Button variant="primary" onClick={openInvite}>{t('op.management.staff.addStaffCta')}</Button>}
          </ScreenAction>
        )}

        {selectedStaffUser && (
          <Inspector
            title={operatorDisplayNameLabel(selectedStaffUser.displayName, t)}
            subtitle={selectedStaffIsActive ? t('op.settings.staff.active') : t('op.settings.staff.inactive')}
            close={{ onClose: () => setSelectedStaffUserId(null) }}
          >
            <div className="mgmt-drawer-section">
              <div className="mgmt-section-title"><span>{t('common.profile')}</span></div>
              <form className="mgmt-form" {...profileForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitProfile(); }}>
                <div className="mgmt-form-grid">
                  <label>{t('op.settings.staff.profileLogin')}
                    <input {...profileForm.fieldProps('login')} value={profileUserName} disabled={!canManageBranchStaff || busy} onChange={(event) => setProfileUserName(event.currentTarget.value)} />{profileForm.note('login')}
                  </label>
                  <label>{t('op.settings.staff.profileName')}
                    <input {...profileForm.fieldProps('name')} value={profileDisplayName} disabled={!canManageBranchStaff || busy} onChange={(event) => setProfileDisplayName(event.currentTarget.value)} />{profileForm.note('name')}
                  </label>
                </div>
                <div className="mgmt-form-actions">
                  <Button type="submit" variant="primary" disabled={!canManageBranchStaff || busy}>{t('common.save')}</Button>
                </div>
              </form>
            </div>

            <div className="mgmt-drawer-section">
              <div className="mgmt-section-title"><span>{t('op.management.staff.roleSection.title')}</span></div>
              {/* Роли назначает только владелец: у управляющего вся секция серая, и молча. */}
              <ViewOnlyNotice reason={backend !== null && !canManageRoles ? t('op.management.viewOnly.roles') : null} />
              <div className="mgmt-form">
                <div className="mgmt-form-grid">
                  <fieldset className="mgmt-role-set">
                    <legend>{t('op.management.staff.roleSection.rolesLabel')}</legend>
                    {staffRoleOptions.map((role) => (
                      <label key={role} className="mgmt-check">
                        <input
                          type="checkbox"
                          aria-label={staffRoleLabel(role, t)}
                          aria-describedby={`staff-role-hint-${role}`}
                          checked={roleNames.includes(role)}
                          disabled={!canManageRoles || busy}
                          onChange={() => setRoleNames((current) => toggleRole(current, role))}
                        />
                        <span className="mgmt-role-text">
                          <span>{staffRoleLabel(role, t)}</span>
                          <small id={`staff-role-hint-${role}`}>{staffRoleHint(role, t)}</small>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </div>
                <div className="mgmt-form-actions">
                  <Button variant="primary" disabled={!canManageRoles || busy || roleNames.length === 0} onClick={() => void submitRole()}>
                    {t('op.settings.action.updateRole')}
                  </Button>
                </div>
              </div>
            </div>

            <div className="mgmt-drawer-section">
              <div className="mgmt-section-title"><span>{t('op.management.staff.accessSection.title')}</span></div>
              <div className="mgmt-form">
                <div className="mgmt-form-actions">
                  {!selectedStaffIsSelf && (
                    <Button
                      variant={selectedStaffIsActive ? 'danger' : 'secondary'}
                      disabled={!canManageBranchStaff || busy}
                      onClick={() => toggleAccess(selectedStaffUser)}
                    >
                      {selectedStaffIsActive ? t('op.settings.action.disableStaff') : t('op.settings.action.enableStaff')}
                    </Button>
                  )}
                </div>
                <div className="mgmt-form-grid">
                  <label className="mgmt-form-wide">{t('op.settings.staff.newPassword')}
                    <input
                      type="password"
                      value={newPassword}
                      disabled={!canResetStaffPassword || busy}
                      inputMode="numeric"
                      maxLength={PIN_LENGTH}
                      onChange={(event) => setNewPassword(keepPinDigits(event.currentTarget.value))}
                    />
                  </label>
                </div>
                <div className="mgmt-form-actions">
                  <Button disabled={!canResetStaffPassword || busy} aria-describedby={resetBlocked.describedBy} onClick={requestResetPassword}>
                    {t('op.settings.action.resetPassword')}
                  </Button>
                </div>
                {resetBlocked.hint}
              </div>
            </div>

            {/* Снять с филиала — не то же, что отключить: человек остаётся в сети, работает в других
                филиалах и возвращается сюда кнопкой «Добавить из сети». Себя и владельца не снять. */}
            {canMoveStaff && !selectedStaffIsSelf && !selectedStaffIsOwner && (
              <div className="mgmt-drawer-section">
                <div className="mgmt-section-title"><span>{t('op.management.staff.removeFromBranch.title')}</span></div>
                <div className="mgmt-form">
                  <p className="mgmt-drawer-hint">{t('op.management.staff.removeFromBranch.hint')}</p>
                  <div className="mgmt-form-actions">
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => setCriticalAction({
                        kind: 'remove-from-branch',
                        staffUserId: selectedStaffUser.staffUserId,
                        name: operatorDisplayNameLabel(selectedStaffUser.displayName, t)
                      })}
                    >
                      <UserMinus size={14} aria-hidden="true" />
                      {t('op.management.staff.removeFromBranch.cta')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Inspector>
        )}
      </div>

      {canInviteStaff && backend !== null && (
        <PendingStaffInvites backend={backend} refreshKey={invitesVersion} onFeedback={onFeedback} />
      )}

      {inviteOpen && (
        <Dialog title={t('op.management.staff.inviteModal.title')} onClose={() => setInviteOpen(false)} closeDisabled={busy}>
          <form className="mgmt-form" {...inviteForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitInvite(); }}>
            <div className="mgmt-form-grid">
              <label>{t('op.settings.staff.phone')}
                <input {...inviteForm.fieldProps('phone')} type="tel" inputMode="tel" placeholder={`${PHONE_PREFIX} 93 738 00 70`} value={invitePhone} disabled={busy || inviteCode !== null} onChange={(event) => setInvitePhone(event.currentTarget.value)} autoFocus />{inviteForm.note('phone')}
              </label>
              <label>{t('op.settings.staff.displayName')}
                <input {...inviteForm.fieldProps('name')} value={inviteDisplayName} placeholder={t('op.settings.placeholder.staffName')} disabled={busy || inviteCode !== null} onChange={(event) => setInviteDisplayName(event.currentTarget.value)} />{inviteForm.note('name')}
              </label>
              <label>{t('op.settings.staff.emailOptional')}
                <input type="email" value={inviteEmail} disabled={busy || inviteCode !== null} onChange={(event) => setInviteEmail(event.currentTarget.value)} />
              </label>
              <fieldset className="mgmt-role-set">
                <legend>{t('op.management.staff.inviteModal.rolesLabel')}</legend>
                {staffRoleOptions.map((role) => (
                  <label key={role} className="mgmt-check">
                    <input
                      {...inviteForm.fieldProps('roles')}
                      type="checkbox"
                      checked={inviteRoleNames.includes(role)}
                      disabled={busy || inviteCode !== null}
                      onChange={() => setInviteRoleNames((current) => toggleRole(current, role))}
                    />
                    {staffRoleLabel(role, t)}
                  </label>
                ))}
                {inviteForm.note('roles')}
              </fieldset>
            </div>

            {inviteCode && (
              <>
                <div className="mgmt-form-grid">
                  <label className="mgmt-form-wide mgmt-first-sign-in-code">{t('op.settings.staff.inviteCode')}
                    <input readOnly value={groupCode(inviteCode)} onFocus={(event) => event.currentTarget.select()} />
                  </label>
                </div>
                <p className="mgmt-drawer-hint">{t('op.management.staff.inviteModal.codeHint')}</p>
              </>
            )}

            <div className="mgmt-form-actions">
              {inviteCode === null ? (
                <>
                  <Button onClick={() => setInviteOpen(false)} disabled={busy}>{t('common.cancel')}</Button>
                  <Button type="submit" variant="primary" disabled={busy || inviteRoleNames.length === 0}>{t('op.settings.action.inviteStaff')}</Button>
                </>
              ) : (
                // Свой ключ: иначе React переделал бы кнопку отправки в эту, и тот же клик ушёл бы в форму.
                <Button key="done" variant="primary" onClick={() => setInviteOpen(false)}>{t('common.done')}</Button>
              )}
            </div>
          </form>
        </Dialog>
      )}

      {networkOpen && backend !== null && (
        <StaffFromNetworkModal
          backend={backend}
          onClose={() => setNetworkOpen(false)}
          onAdded={(staffUser) => {
            onStaffUsersChange?.([...staffRows.filter((item) => item.staffUserId !== staffUser.staffUserId), staffUser]);
            setNetworkOpen(false);
            onFeedback?.({ label: t('op.management.staff.network.submit'), state: 'confirmed', result: t('op.result.staffAdded') });
          }}
        />
      )}

      {criticalAction?.kind === 'remove-from-branch' && (
        <CriticalActionConfirmation
          title={t('op.management.staff.removeFromBranch.confirmTitle')}
          detail={criticalAction.name}
          impact={t('op.management.staff.removeFromBranch.impact')}
          confirmLabel={t('op.management.staff.removeFromBranch.cta')}
          onCancel={() => setCriticalAction(null)}
          onConfirm={() => void confirmCriticalAction()}
        />
      )}
      {criticalAction?.kind === 'disable' && (
        <CriticalActionConfirmation
          title={t('op.management.staff.confirmDisable.title')}
          detail={criticalAction.name}
          impact={t('op.management.staff.confirmDisable.impact')}
          confirmLabel={t('op.settings.action.disableStaff')}
          onCancel={() => setCriticalAction(null)}
          onConfirm={() => void confirmCriticalAction()}
        />
      )}
      {criticalAction?.kind === 'reset-password' && (
        <CriticalActionConfirmation
          title={t('op.management.staff.confirmResetPassword.title')}
          detail={criticalAction.name}
          impact={t('op.management.staff.confirmResetPassword.impact')}
          confirmLabel={t('op.settings.action.resetPassword')}
          onCancel={() => setCriticalAction(null)}
          onConfirm={() => void confirmCriticalAction()}
        />
      )}
    </ManagementScreen>
  );
}
