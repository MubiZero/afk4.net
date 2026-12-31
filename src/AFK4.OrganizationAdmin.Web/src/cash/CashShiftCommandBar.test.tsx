import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@afk4/http';
import { I18nProvider } from '@afk4/i18n';
import { CashShiftCommandBar, type CashShiftActionsClient, type ShiftMoneyReader } from './CashShiftCommandBar';
import { ClubSuspendedContext } from '../billing/clubStatus';
import type { OperatorAuthSession } from '../authClient';
import type { ShiftRevenueDto } from '../operatorApiClients';
import { shiftDto } from './cashFixtures';
import { ToastProvider } from '@afk4/ui/react';

afterEach(cleanup);

const backend = { config: { platformBaseUrl: 'x' }, session: { accessToken: 't', organizationId: 'org1', staffUserId: 'me' }, branchId: 'b1' } as never;
const allPerms = ['organization.shifts.open', 'organization.shifts.close', 'organization.shifts.cash.manage'];
const session = (perms: string[]) => ({ staffUserId: 'me', permissions: perms, organizationId: 'org1' } as unknown as OperatorAuthSession);

function fakeActions(): CashShiftActionsClient & { calls: Record<string, unknown[]> } {
  const calls: Record<string, unknown[]> = { open: [], movement: [], close: [] };
  return {
    calls,
    openShift: mock(async (branchId: string, request: unknown) => { calls.open.push({ branchId, request }); return {}; }),
    recordCashMovement: mock(async (shiftId: string, request: unknown) => { calls.movement.push({ shiftId, request }); return {}; }),
    closeShift: mock(async (shiftId: string, request: unknown) => { calls.close.push({ shiftId, request }); return shiftDto({ state: 'closed' }); })
  };
}

function renderBar(opts: {
  isOpen: boolean;
  perms?: string[];
  actions?: CashShiftActionsClient;
  onShiftChanged?: () => void;
  revenue?: ShiftRevenueDto | null;
  openedByStaffUserId?: string | null;
  lastClosedShift?: { getLastClosedShift: (branchId: string) => Promise<never> };
  money?: ShiftMoneyReader;
}) {
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <CashShiftCommandBar
          backend={backend}
          session={session(opts.perms ?? allPerms)}
          shiftId={opts.isOpen ? 's1' : null}
          isOpen={opts.isOpen}
          openedByStaffUserId={opts.openedByStaffUserId ?? 'me'}
          expectedCash={{ currencyCode: 'TJS', minorUnits: 11500 }}
          currencyCode="TJS"
          revenue={opts.revenue ?? null}
          onShiftChanged={opts.onShiftChanged ?? (() => {})}
          actions={opts.actions}
          lastClosedShift={opts.lastClosedShift}
          money={opts.money}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

describe('CashShiftCommandBar', () => {
  it('закрытая смена → только кнопка «Открыть смену»', () => {
    renderBar({ isOpen: false });
    expect(screen.getByRole('button', { name: 'Открыть смену' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Внести' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Закрыть смену' })).not.toBeInTheDocument();
  });

  it('открытая смена → Внести/Изъять/Закрыть, без «Открыть»', () => {
    renderBar({ isOpen: true });
    expect(screen.getByRole('button', { name: 'Внести' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Изъять' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Закрыть смену' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открыть смену' })).not.toBeInTheDocument();
  });

  it('права гейтят кнопки: без shifts.open закрытая смена не даёт «Открыть»', () => {
    renderBar({ isOpen: false, perms: [] });
    expect(screen.queryByRole('button', { name: 'Открыть смену' })).not.toBeInTheDocument();
  });

  it('открытие смены: модалка → submit → openShift с payload + onShiftChanged', async () => {
    const actions = fakeActions();
    const onShiftChanged = mock(() => {});
    renderBar({ isOpen: false, actions, onShiftChanged });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть смену' }));
    // в модалке поля предзаполнены; меняем старт наличных
    fireEvent.change(screen.getByLabelText('Старт наличных'), { target: { value: '150.00' } });
    // После открытия модалки есть ДВЕ кнопки «Открыть смену» — ищем submit внутри диалога
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Открыть смену' }));
    await waitFor(() => expect(actions.calls.open.length).toBe(1));
    const { branchId, request } = actions.calls.open[0] as { branchId: string; request: Record<string, unknown> };
    expect(branchId).toBe('b1');
    expect(request).toMatchObject({ organizationId: 'org1', startingCash: { currencyCode: 'TJS', minorUnits: 15000 } });
    expect(String(request.idempotencyKey)).toMatch(/^shift-open-/);
    await waitFor(() => expect(onShiftChanged).toHaveBeenCalledTimes(1));
  });

  // Приёмка 30.09.2026: «Старт наличных» был пуст, хотя прошлая смена закрылась с посчитанной
  // суммой; комментарий «Утренняя смена» подставлялся в любое время суток.
  it('открытие смены: старт наличных — остаток прошлой смены, комментарий пуст', async () => {
    const getLastClosedShift = mock(async () => ({ shiftId: 'prev', state: 'closed', countedCash: { currencyCode: 'TJS', minorUnits: 324500 } }) as never);
    renderBar({ isOpen: false, lastClosedShift: { getLastClosedShift } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть смену' }));

    await waitFor(() => expect(screen.getByLabelText('Старт наличных')).toHaveValue('3245'));
    expect(getLastClosedShift).toHaveBeenCalledWith('b1');
    expect(screen.getByLabelText('Комментарий')).toHaveValue('');
  });

  it('закрытие смены: модалка → submit → closeShift с countedCash', async () => {
    const actions = fakeActions();
    renderBar({ isOpen: true, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    fireEvent.change(screen.getByLabelText('Факт в кассе'), { target: { value: '115.00' } });
    // После открытия модалки есть ДВЕ кнопки «Закрыть смену» — ищем submit внутри диалога
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть смену' }));
    await waitFor(() => expect(actions.calls.close.length).toBe(1));
    const { shiftId, request } = actions.calls.close[0] as { shiftId: string; request: Record<string, unknown> };
    expect(shiftId).toBe('s1');
    expect(request).toMatchObject({ countedCash: { currencyCode: 'TJS', minorUnits: 11500 } });
  });

  it('закрытие с недостачей: допуск не пришёл, сервер потребовал причину, и закрывающий подтверждает сам', async () => {
    const actions = fakeActions();
    const requests: Record<string, unknown>[] = [];
    actions.closeShift = mock(async (_shiftId: string, request: unknown) => {
      requests.push(request as Record<string, unknown>);
      if (requests.length === 1) throw new ApiError(400, 'x', { code: 'shift_sign_off_required' });
      return shiftDto({ state: 'closed' });
    });
    renderBar({ isOpen: true, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Факт в кассе'), { target: { value: '15.00' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Закрыть смену' }));
    fireEvent.change(await dialog.findByLabelText('Причина расхождения'), { target: { value: ' обсчитался ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Закрыть смену' }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0]).toMatchObject({ managerSignOffStaffUserId: null, signOffReason: null });
    expect(requests[1]).toMatchObject({ managerSignOffStaffUserId: 'me', signOffReason: 'обсчитался' });
  });

  // Ответ на изъятие потерялся: деньги могли уйти. Повтор обязан прийти с тем же ключом, чтобы
  // сервер вернул уже записанное изъятие, а не провёл его второй раз.
  it('изъятие, ответ на которое потерялся, повторяется с тем же ключом', async () => {
    const keys: string[] = [];
    const actions = fakeActions();
    actions.recordCashMovement = mock(async (_shiftId: string, request: { idempotencyKey: string }) => {
      keys.push(request.idempotencyKey);
      if (keys.length === 1) throw new TypeError('Failed to fetch');
      return {};
    }) as never;
    renderBar({ isOpen: true, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Изъять' }));
    fireEvent.change(screen.getByLabelText('Сумма'), { target: { value: '50.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Инкассация' }));
    const submit = within(screen.getByRole('dialog')).getByRole('button', { name: 'Изъять' });
    fireEvent.click(submit);
    await waitFor(() => expect(keys).toHaveLength(1));
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toMatch(/^shift-cash-movement-/);
    expect(keys[1]).toBe(keys[0]);
  });

  const m = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
  const makeRevenue = () => ({
    shiftId: 's1', organizationId: 'o', branchId: 'b1', openedByStaffUserId: 'u1', closedByStaffUserId: null,
    state: 'open',
    earned: { time: m(82000), goods: m(41000), noShow: m(0), tournaments: m(0), total: m(123000) },
    inflow: { cash: m(90000), nonCash: m(33000), walletTopUps: m(15000), directTotal: m(123000) },
    cash: { starting: m(100000), expected: m(190000), counted: null, difference: null, cashSales: m(0), topUps: m(0), debtPayments: m(0), cashIn: m(0), cashOut: m(0) },
    openedAtUtc: '2026-06-24T08:00:00Z', closedAtUtc: null
  } as never);

  it('кнопка X-отчёт открывает форму отчёта по снимку выручки', async () => {
    renderBar({ isOpen: true, perms: [...allPerms, 'organization.reports.view'], revenue: makeRevenue(), money: { current: async () => makeRevenue(), forShift: async () => makeRevenue() } });
    fireEvent.click(screen.getByRole('button', { name: /X-отчёт/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('X-отчёт')).toBeInTheDocument();
    expect(within(dialog).getByText('Выручка смены')).toBeInTheDocument();
  });

  it('успешное закрытие показывает Z-отчёт', async () => {
    const revenue = makeRevenue();
    const actions: CashShiftActionsClient = {
      openShift: mock(async () => ({})),
      recordCashMovement: mock(async () => ({})),
      closeShift: mock(async () => shiftDto({
        state: 'closed', countedCash: m(185000), difference: m(-5000), closedAtUtc: '2026-06-24T18:00:00Z'
      }))
    };
    renderBar({ isOpen: true, revenue, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Факт в кассе'), { target: { value: '1850.00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть смену' }));
    expect(await screen.findByText('Z-отчёт')).toBeInTheDocument();
  });

  // Гейт после входа ЗАСТАВЛЯЕТ кассира открыть смену, а закрыть её он не мог: в шесть утра он
  // один. Узкое право закрывает ровно свою смену и сверку кассы не отменяет.
  // Кнопки денег в чужой смене исчезали молча, и новичок не знал, кого звать.
  it('чужая смена: вместо исчезнувших кнопок сказано, чья она и кто может', () => {
    renderBar({ isOpen: true, perms: ['organization.shifts.close_own'], openedByStaffUserId: 'other', revenue: { openedByName: 'Фаррух' } as never });
    expect(screen.getByText(/Смену открыл Фаррух/).textContent).toContain('старший смены');
    expect(screen.queryByRole('button', { name: 'Внести' })).toBeNull();
  });

  it('своя смена такой строки не показывает', () => {
    renderBar({ isOpen: true, revenue: { openedByName: 'Фаррух' } as never });
    expect(screen.queryByText(/Смену открыл/)).toBeNull();
  });

  it('кассир закрывает свою смену', () => {
    renderBar({
      isOpen: true,
      perms: ['organization.shifts.open', 'organization.shifts.view', 'organization.shifts.close_own'],
      openedByStaffUserId: 'me'
    });

    expect(screen.getByRole('button', { name: 'Закрыть смену' })).toBeInTheDocument();
  });

  it('чужую смену кассир закрыть не может', () => {
    renderBar({
      isOpen: true,
      perms: ['organization.shifts.open', 'organization.shifts.view', 'organization.shifts.close_own'],
      openedByStaffUserId: 'someone-else'
    });

    expect(screen.queryByRole('button', { name: 'Закрыть смену' })).not.toBeInTheDocument();
  });

  it('кассир в своей смене вносит, изымает и снимает X-отчёт', () => {
    renderBar({ isOpen: true, perms: ['organization.shifts.view', 'organization.shifts.close_own'], revenue: makeRevenue(), openedByStaffUserId: 'me' });
    for (const name of ['Внести', 'Изъять', 'Закрыть смену', 'X-отчёт']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  // Шапка прочитала смену до последней продажи: окно закрытия обязано взять свежую сумму, иначе
  // «расхождение 0» на экране записывается недостачей.
  it('окно закрытия берёт свежую ожидаемую сумму, а не ту, что в шапке', async () => {
    const fresh = makeRevenue() as unknown as ShiftRevenueDto;
    renderBar({ isOpen: true, money: { current: async () => fresh, forShift: async () => fresh } });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('1 900 с.')).toBeInTheDocument());
    fireEvent.change(within(dialog).getByLabelText('Факт в кассе'), { target: { value: '1888' } });
    expect(within(dialog).getByText('−12 с.')).toBeInTheDocument();
  });

  // Широкое право к правилу «только своя» не относится.
  it('старший закрывает и чужую смену', () => {
    renderBar({
      isOpen: true,
      perms: ['organization.shifts.view', 'organization.shifts.close'],
      openedByStaffUserId: 'someone-else'
    });

    expect(screen.getByRole('button', { name: 'Закрыть смену' })).toBeInTheDocument();
  });
});

it('приостановленный клуб: «Внести» и «Изъять» погашены с причиной, закрыть смену можно', () => {
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <ClubSuspendedContext.Provider value>
          <CashShiftCommandBar backend={backend} session={session(allPerms)} shiftId="s1" isOpen expectedCash={null} currencyCode="TJS" onShiftChanged={() => {}} />
        </ClubSuspendedContext.Provider>
      </ToastProvider>
    </I18nProvider>
  );
  expect(screen.getByRole('button', { name: 'Внести' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Изъять' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Закрыть смену' })).toBeEnabled();
  expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeInTheDocument();
});
