import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, mock } from 'bun:test';

// Без уборки паспорта предыдущего теста в документе оказывается несколько карточек сразу, и
// поиск по роли находит кнопку дважды.
afterEach(cleanup);
import { I18nProvider } from '@/i18n/I18nProvider';
import type { OrganizationDetail } from '@/api/types';
import { ClientPassport, type ClientPassportClients } from './ClientPassport';
import type { OrganizationPageAccess } from './OrganizationPage';
import { ToastProvider } from '@afk4/ui/react';

function organization(overrides: Partial<OrganizationDetail> = {}): OrganizationDetail {
  return {
    organizationId: 'o1',
    slug: 'orion',
    name: 'Orion Gaming',
    status: 'active',
    statusReason: null,
    statusChangedAtUtc: null,
    planCode: 'growth',
    subscriptionStatus: 'active',
    limits: { maxBranches: 3, maxDevicesPerBranch: 80, maxConcurrentSessions: 80, maxStaffUsersPerBranch: 12 },
    branches: [{ branchId: 'b1', slug: 'center', name: 'Orion Center', city: 'Tashkent', createdAtUtc: '2026-01-01T00:00:00Z' }],
    createdAtUtc: '2026-01-01T00:00:00Z',
    updatedAtUtc: '2026-01-02T00:00:00Z',
    referral: { code: null, referredByOrganizationId: null, referredByOrganizationName: null, rewardedAtUtc: null, referred: [] },
    contactEmail: null,
    contactPhone: null,
    legalDetails: null,
    updateChannel: 'stable',
    pinnedClientVersion: null,
    ...overrides
  };
}

function client(): ClientPassportClients {
  return {
    organizations: { getOrganization: mock(async () => undefined as never), updateProfile: mock(), updateStatus: mock(), updateUpdateChannel: mock(), transferOwner: mock() },
    plans: { listPlans: mock().mockResolvedValue([]) },
    subscriptions: {
      getSubscription: mock().mockResolvedValue({
        organizationSubscriptionId: 's1', organizationId: 'o1', planCode: 'growth', status: 'active',
        currentPeriodStartUtc: '2026-01-01T00:00:00Z', currentPeriodEndUtc: '2026-02-01T00:00:00Z',
        nextInvoiceUtc: '2026-02-01T00:00:00Z', amountMinorUnits: 150000, currencyCode: 'RUB',
        billingInterval: 'monthly', cancelAtPeriodEnd: false, createdAtUtc: '2026-01-01T00:00:00Z',
        updatedAtUtc: '2026-01-01T00:00:00Z', paymentGraceUntilUtc: null
      }),
      updateSubscription: mock()
    },
    organizationOwnerInvites: {
      listOrganizationOwnerInvites: mock().mockResolvedValue([
        { organizationOwnerInviteId: 'i1', organizationId: 'o1', branchId: 'b1', codeSuffix: '1234', status: 'accepted', ownerUserName: 'owner@orion.tj', ownerDisplayName: 'Alice Owner', expiresAtUtc: '2026-02-01T00:00:00Z', acceptedAtUtc: '2026-01-05T00:00:00Z', revokedAtUtc: null, revokedReason: null, createdAtUtc: '2026-01-01T00:00:00Z' }
      ])
    },
    debt: { listDebt: mock().mockResolvedValue([]) },
    pulse: { getPulse: mock().mockResolvedValue({ generatedAtUtc: '2026-01-01T00:00:00Z', organizations: [] }) }
  };
}

const fullAccess: OrganizationPageAccess = {
  canManageStatus: true,
  canManageLimits: true,
  canAddBranch: true,
  canManageAccess: true,
  canViewSupportNotes: true,
  canManageSupportNotes: true,
  canUseSupportAccess: true,
  canViewBilling: true,
  canManageSubscriptions: true, canManageInvoices: true,
  canManageProfile: true,
  canManageUpdateChannel: true,
  canTransferOwner: true,
  canViewAudit: true,
  canManageFeatures: true,
    canManageOffboarding: true
};

function setup(access: OrganizationPageAccess = fullAccess, orgOverrides: Partial<OrganizationDetail> = {}) {
  const c = client();
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization(orgOverrides)} access={access} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );
  return c;
}

it('shows the name, plan, price, next invoice, owner and update channel', async () => {
  setup();
  // Имя клуба — заголовок страницы; паспорт его не повторяет и озаглавлен «О клубе» (решение
  // владельца 29.09: имя клуба на экране один раз).
  expect(screen.getByRole('heading', { name: 'О клубе' })).toBeVisible();
  expect(screen.queryByText('Orion Gaming')).toBeNull();
  expect(screen.getByText('Growth')).toBeVisible();
  expect(screen.getByText('Стабильный')).toBeVisible();
  await waitFor(() => expect(screen.getByText(/1.?500/u)).toBeVisible());
  await waitFor(() => expect(screen.getByText('Alice Owner')).toBeVisible());
});

it('shows the club’s own code and says plainly when none was issued yet', () => {
  setup(fullAccess, { referral: { code: null, referredByOrganizationId: null, referredByOrganizationName: null, rewardedAtUtc: null, referred: [] } });
  expect(screen.getByText('не выдан: клуб ещё не открывал свой тариф')).toBeVisible();
});

it('shows who referred this club and whether the reward was credited', async () => {
  setup(fullAccess, {
    referral: {
      code: 'AFK-ORION1',
      referredByOrganizationId: 'r1',
      referredByOrganizationName: 'Nova Gaming',
      rewardedAtUtc: '2026-06-01T00:00:00Z',
      referred: []
    }
  });
  expect(screen.getByText('AFK-ORION1')).toBeVisible();
  expect(screen.getByText(/Nova Gaming/u)).toBeVisible();
  await waitFor(() => expect(screen.getByText(/начислено/u)).toBeVisible());
});

// Поддержке важно отличить друга, который уже принёс месяц скидки, от того, кто пока просто
// зарегистрировался, — не открывая для этого счета обоих клубов по отдельности.
it('lists clubs this one referred, marking which have not paid yet', () => {
  setup(fullAccess, {
    referral: {
      code: 'AFK-ORION1',
      referredByOrganizationId: null,
      referredByOrganizationName: null,
      rewardedAtUtc: null,
      referred: [
        { organizationId: 'a1', name: 'Alpha Club', createdAtUtc: '2026-05-01T00:00:00Z', rewarded: true },
        { organizationId: 'b2', name: 'Beta Club', createdAtUtc: '2026-05-05T00:00:00Z', rewarded: false }
      ]
    }
  });
  expect(screen.getByText('Alpha Club, Beta Club (ещё не оплатил)')).toBeVisible();
});

it('shows a debt chip when the subscription is past due', () => {
  setup(fullAccess, { subscriptionStatus: 'past_due' });
  expect(screen.getByText('Просрочен платёж')).toBeVisible();
});

it('does not show a debt chip for an active subscription', () => {
  setup(fullAccess, { subscriptionStatus: 'active' });
  expect(screen.queryByText('Просрочен платёж')).not.toBeInTheDocument();
});

it('does not claim the club has no debt when the staffer lacks billing.view (the endpoint would 403)', async () => {
  const c = client();
  // /api/platform/debt requires platform.billing.view; the endpoint would reject the request,
  // so the effect must not even call it — a support staffer without billing access must see an
  // honest "unknown", never the confident "Долгов нет" the passport used to show by swallowing
  // the 403.
  c.debt.listDebt = mock().mockResolvedValue([]);
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization()} access={{ ...fullAccess, canViewBilling: false }} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );
  const block = await screen.findByTestId('passport-debt');
  expect(block.textContent).toContain('Неизвестно');
  expect(block.textContent).not.toContain('Долгов нет');
  expect(c.debt.listDebt).not.toHaveBeenCalled();
  // Подписку сервер отдаёт по тому же праву: запрос без него ломал карточку роли «Поддержка».
  expect(c.subscriptions.getSubscription).not.toHaveBeenCalled();
  expect(screen.queryByText('Повторить')).toBeNull();
});

it('does not claim the club has no debt when the debt request fails over a flaky network', async () => {
  const c = client();
  c.debt.listDebt = mock().mockRejectedValue(new Error('network blip'));
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization()} access={fullAccess} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );
  const block = await screen.findByTestId('passport-debt');
  await waitFor(() => expect(c.debt.listDebt).toHaveBeenCalled());
  expect(block.textContent).toContain('Неизвестно');
  expect(block.textContent).not.toContain('Долгов нет');
});

it('hides the alarming past-due chip once an active payment grace is confirmed', async () => {
  const c = client();
  c.debt.listDebt = mock().mockResolvedValue([
    {
      organizationId: 'o1', organizationName: 'Orion Gaming', organizationSlug: 'orion', organizationStatus: 'active',
      subscriptionStatus: 'past_due', outstandingMinorUnits: 290000, currencyCode: 'TJS',
      oldestOverdueInvoiceNumber: 42, oldestOverdueInvoiceId: 'i1', daysOverdue: 10, dunningStage: 3,
      graceUntilUtc: '2026-09-01T00:00:00Z', settledButSuspended: false
    }
  ]);
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization({ subscriptionStatus: 'past_due' })} access={fullAccess} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );
  await screen.findByTestId('passport-debt-stage');
  // Отсрочка не откатывает past_due (§7/§8): чип должен погаснуть, только когда мы точно знаем
  // про активную отсрочку, а не одновременно с ней противоречить.
  expect(screen.queryByText('Просрочен платёж')).not.toBeInTheDocument();
});

it('shows the outstanding debt amount from the debt queue without leaving the passport', async () => {
  const c = client();
  c.debt.listDebt = mock().mockResolvedValue([
    {
      organizationId: 'o1', organizationName: 'Orion Gaming', organizationSlug: 'orion', organizationStatus: 'active',
      subscriptionStatus: 'past_due', outstandingMinorUnits: 290000, currencyCode: 'TJS',
      oldestOverdueInvoiceNumber: 42, oldestOverdueInvoiceId: 'i1', daysOverdue: 10, dunningStage: 3,
      graceUntilUtc: null, settledButSuspended: false
    }
  ]);
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization()} access={fullAccess} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );
  const block = await screen.findByTestId('passport-debt');
  await waitFor(() => expect(block.textContent).toContain('42'));
  expect(block.textContent).toContain('10');
});

it('hides billing and organization-management levers without the matching rights', () => {
  setup({
    canManageStatus: false,
  canManageLimits: false,
    canAddBranch: false,
    canManageAccess: false,
    canViewSupportNotes: false,
  canManageSupportNotes: false,
  canUseSupportAccess: false,
    canViewBilling: false,
    canManageSubscriptions: false, canManageInvoices: false,
    canManageProfile: false,
    canManageUpdateChannel: false,
    canTransferOwner: false,
    canViewAudit: false,
    canManageFeatures: false,
    canManageOffboarding: false
  });
  expect(screen.queryByRole('button', { name: 'Изменить подписку' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Отсрочка' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Править профиль' })).not.toBeInTheDocument();
  // Меню «⋯» без единого доступного пункта не рисуется вовсе.
  expect(screen.queryByRole('button', { name: 'Ещё действия с клубом' })).not.toBeInTheDocument();
});

it('shows billing and organization-management levers with the matching rights', () => {
  setup();
  expect(screen.getByRole('button', { name: 'Изменить подписку' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Отсрочка' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Править профиль' })).toBeVisible();
  // Счёт выставляют на вкладке «Счета»: в паспорте второй такой кнопки нет.
  expect(screen.queryByRole('button', { name: 'Выставить счёт' })).toBeNull();
  // Редкое и опасное — в «⋯», а не кнопками во всю ширину.
  expect(screen.queryByRole('button', { name: 'Приостановить' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ещё действия с клубом' }));
  expect(screen.getByRole('menuitem', { name: 'Передать владельцу' })).toBeVisible();
  expect(screen.getByRole('menuitem', { name: 'Приостановить' })).toBeVisible();
  expect(screen.getByRole('menuitem', { name: 'Начать уход' })).toBeVisible();
});

it('меняет статус клуба из меню паспорта: приостановить и начать уход', async () => {
  const c = setup();
  const updateStatus = mock().mockResolvedValue(organization({ status: 'deletion_pending' }));
  c.organizations.updateStatus = updateStatus as never;
  fireEvent.click(screen.getByRole('button', { name: 'Ещё действия с клубом' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Начать уход' }));
  expect(screen.getByText('Начать уход клуба?')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Закрывается' } });
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
  await waitFor(() => expect(updateStatus).toHaveBeenCalledWith('o1', 'deletion_pending', 'Закрывается'));
});

it('приостановленный клуб возвращают в работу из того же меню', () => {
  setup(fullAccess, { status: 'suspended' });
  fireEvent.click(screen.getByRole('button', { name: 'Ещё действия с клубом' }));
  expect(screen.getByRole('menuitem', { name: 'Вернуть в работу' })).toBeVisible();
  expect(screen.queryByRole('menuitem', { name: 'Приостановить' })).toBeNull();
});

// Раньше сбой любого из трёх фоновых запросов гасился пустым catch: цена и дата счёта висели
// вечным скелетоном, владелец молча становился «—» (неотличимо от «владельца нет»), а главная
// кнопка карточки — «Изменить подписку» — выглядела живой, но диалог не открывала.
it('несостоявшуюся загрузку сведений видно словами, а не вечным ожиданием', async () => {
  const c = client();
  c.subscriptions.getSubscription = mock().mockRejectedValue(new Error('network')) as never;
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization()} access={fullAccess} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );

  await waitFor(() => expect(screen.getAllByText('Не удалось узнать').length).toBeGreaterThan(0));
  expect(screen.getByText('Часть сведений о клубе не загрузилась.')).toBeVisible();
  const edit = screen.getByRole('button', { name: 'Изменить подписку' });
  expect(edit).toBeDisabled();
  // Полоса сверху говорит «что-то не загрузилось», а какая из кнопок из-за этого серая — нет.
  expect(edit.getAttribute('aria-describedby')).toBe(screen.getByText('Подписка не загрузилась. Нажмите «Повторить» выше.').id);
});

it('пока подписка загружается или уже пришла, причину у кнопки не пишет', async () => {
  setup();
  // В пути — это запрос, о нём говорит скелетон цены, а не подпись у кнопки.
  expect(screen.queryByText('Подписка не загрузилась. Нажмите «Повторить» выше.')).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Изменить подписку' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Изменить подписку' }).getAttribute('aria-describedby')).toBeNull();
  expect(screen.queryByText('Подписка не загрузилась. Нажмите «Повторить» выше.')).toBeNull();
});

it('владелец, которого не удалось узнать, не выдаётся за отсутствующего', async () => {
  const c = client();
  c.organizationOwnerInvites.listOrganizationOwnerInvites = mock().mockRejectedValue(new Error('network')) as never;
  render(
    <I18nProvider>
      <ToastProvider>
        <ClientPassport client={c} organization={organization()} access={fullAccess} onUpdated={() => {}} />
      </ToastProvider>
    </I18nProvider>
  );

  await waitFor(() => expect(screen.getByText('Не удалось узнать')).toBeVisible());
  expect(screen.queryByText('Alice Owner')).toBeNull();
});

// Каждая кнопка паспорта видна ровно по праву, которое сервер спрашивает на её запрос: с правом
// только на счета нельзя менять подписку, с правом только на лимиты — приостанавливать клуб.
it('shows each passport lever by the exact right the server checks', async () => {
  setup({ ...fullAccess, canManageSubscriptions: false, canManageStatus: false });
  expect(await screen.findByRole('button', { name: 'Править профиль' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Изменить подписку' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Отсрочка' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ещё действия с клубом' }));
  expect(screen.getByRole('menuitem', { name: 'Передать владельцу' })).toBeVisible();
  expect(screen.queryByRole('menuitem', { name: 'Приостановить' })).toBeNull();
});

it('offers subscription and grace without the invoice right', async () => {
  setup({ ...fullAccess, canManageInvoices: false });
  expect(await screen.findByRole('button', { name: 'Изменить подписку' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Отсрочка' })).toBeInTheDocument();
});
