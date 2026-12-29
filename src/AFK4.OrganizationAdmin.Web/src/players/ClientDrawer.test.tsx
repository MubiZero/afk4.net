import { describe, expect, it, afterEach, mock } from 'bun:test';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { ClientDrawer } from './ClientDrawer';
import type { PlayerClientItem } from '../operatorHelpers';
import type { LedgerEntryDto } from '../operatorApiClients';
import type { ClientLiveContext } from './playersModel';

afterEach(cleanup);

const client: PlayerClientItem = {
  playerAccountId: 'p1', name: 'Фариза Назарова', status: 'active', isActive: true, balanceMinorUnits: 45000,
  debtMinorUnits: 0, last: '', tone: 'active', detail: '', phoneNumber: '+992 93 100 20 30', source: 'backend',
  createdAtUtc: null, lastActivityAtUtc: null, activePackageName: null, activePackageRemainingMinutes: 0, platformPersonId: null, createdFromApp: false
};

const noLiveContext: ClientLiveContext = { session: null, nextBooking: null };

const entry = (over: Partial<LedgerEntryDto>): LedgerEntryDto => ({
  ledgerEntryId: 'le-x', organizationId: 'o', branchId: 'b', playerAccountId: 'p',
  sessionId: null, playerPackageId: null, entryType: 'top_up', accountType: 'wallet',
  amount: { currencyCode: 'TJS', minorUnits: 5000 }, quantitySeconds: 0,
  description: '', reason: '', reversesLedgerEntryId: null,
  createdByStaffUserId: 's', createdAtUtc: '2026-06-22T09:00:00Z', ...over
});

type DrawerProps = Parameters<typeof ClientDrawer>[0];

const baseProps: DrawerProps = {
  client,
  liveContext: noLiveContext,
  balanceMinorUnits: 45000,
  heldMinorUnits: 0,
  debtMinorUnits: 0,
  currencyCode: 'TJS',
  recentEntries: [],
  packages: [],
  packagesLoading: false,
  topUpAmount: '',
  canTopUp: true,
  onChangeTopUpAmount: () => {},
  onTopUp: () => {},
  onOpenDcTopUp: () => {},
  canPayDebt: true,
  onOpenPayDebt: () => {},
  canManageClient: true,
  canCorrect: false,
  canSellPackage: false,
  canStartSession: false,
  onStartSession: () => {},
  onSellPackage: () => {},
  canCreateReservation: true,
  onCorrect: () => {},
  onCreateReservation: () => {},
  onEditProfile: () => {},
  onToggleActive: () => {},
  onOpenFullHistory: () => {},
  onClose: () => {},
  reputation: { state: { status: 'idle' }, ask: () => {} },
};

const renderDrawer = (over: Partial<DrawerProps> = {}) =>
  render(<I18nProvider initialLocale="ru"><ClientDrawer {...baseProps} {...over} /></I18nProvider>);

// Строка фактов инспектора по подписи — или null, если такой строки нет.
const fact = (label: string) =>
  [...document.querySelectorAll('.ui-facts-row')].find((row) => row.querySelector('dt')?.textContent === label) ?? null;

describe('ClientDrawer', () => {
  it('renders the client name and phone', () => {
    renderDrawer();
    expect(screen.getByText('Фариза Назарова')).toBeInTheDocument();
    expect(screen.getByText('+992 93 100 20 30')).toBeInTheDocument();
  });

  // Имя карточки клубное и остаётся заголовком; имя из аккаунта AFK4 рядом, мелко.
  it('keeps the club name as the title and shows the AFK4 account name beside it', () => {
    renderDrawer({ client: { ...client, accountName: 'Фариза Н.' } });
    expect(screen.getByRole('heading', { name: 'Фариза Назарова' })).toBeInTheDocument();
    expect(screen.getByText('Аккаунт AFK4: Фариза Н.')).toBeInTheDocument();
  });

  it('shows no account name for a front-desk card', () => {
    renderDrawer();
    expect(screen.queryByText(/Аккаунт AFK4/)).toBeNull();
  });

  it('называет карточку, заведённую самим игроком: стойка этого человека не оформляла', () => {
    renderDrawer({ client: { ...client, createdFromApp: true } });
    expect(screen.getByText('Из приложения')).toBeInTheDocument();
  });

  it('карточке, заведённой стойкой, метку «из приложения» не рисует', () => {
    renderDrawer();
    expect(screen.queryByText('Из приложения')).toBeNull();
  });

  // Где играет и ближайшая бронь — строки фактов, и только когда они есть: «Не играет» и
  // «Нет брони» у каждого второго клиента были шумом.
  it('shows where the client plays and the next booking as facts', () => {
    renderDrawer({ liveContext: { session: { seatName: 'PC-01', untilLabel: '11:20' }, nextBooking: { timeLabel: '19:00', seatName: 'VIP-03' } } });
    expect(fact('Сейчас')).toHaveTextContent('PC-01 · до 11:20');
    expect(fact('Ближайшая бронь')).toHaveTextContent('19:00 · VIP-03');
  });

  it('draws no placeholders when there is neither a session nor a booking', () => {
    renderDrawer();
    expect(fact('Сейчас')).toBeNull();
    expect(fact('Ближайшая бронь')).toBeNull();
    expect(screen.queryByText('Не играет')).toBeNull();
  });

  it('renders the balance as the one big figure', () => {
    renderDrawer({ balanceMinorUnits: 45000 });
    expect(document.querySelector('.ui-inspector-figure')).toHaveTextContent('Баланс450 с.');
  });

  it('shows what is held for bookings as a fact, only when something is held', () => {
    const { rerender } = renderDrawer({ heldMinorUnits: 0 });
    expect(fact('Придержано под бронь')).toBeNull();
    rerender(<I18nProvider initialLocale="ru"><ClientDrawer {...baseProps} heldMinorUnits={12000} /></I18nProvider>);
    expect(fact('Придержано под бронь')).toHaveTextContent('120 с.');
    // Остаток не пересчитываем: холд из него уже вычтен сервером.
    expect(document.querySelector('.ui-inspector-figure')).toHaveTextContent('450 с.');
  });

  it('shows the debt as a fact only when the client has debt', () => {
    const { rerender } = renderDrawer({ debtMinorUnits: 0 });
    expect(fact('Долг')).toBeNull();
    rerender(<I18nProvider initialLocale="ru"><ClientDrawer {...baseProps} debtMinorUnits={28000} /></I18nProvider>);
    expect(fact('Долг')).toHaveTextContent('280 с.');
  });

  it('shows inactive lifecycle together with debt, offers activation and hides money actions', () => {
    renderDrawer({
      client: { ...client, isActive: false, status: 'inactive', tone: 'regular', debtMinorUnits: 28000 },
      debtMinorUnits: 28000,
    });

    expect(screen.getByText('Неактивен')).toBeInTheDocument();
    expect(fact('Долг')).toHaveTextContent('280 с.');
    fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
    expect(screen.getByRole('menuitem', { name: 'Активировать' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Пополнить/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Оплатить долг' })).toBeNull();
  });

  // Нет права — нет кнопки: серая «Пополнить» с приписанной причиной была шестой строкой колонки.
  it('draws no top-up form and no DushanbeCity without the top-up right', () => {
    renderDrawer({ canTopUp: false });
    expect(screen.queryByLabelText('Сумма пополнения')).toBeNull();
    expect(screen.queryByRole('button', { name: /DushanbeCity/ })).toBeNull();
  });

  it('seats at a PC from a visible button, and not someone who is already playing', () => {
    const onStartSession = mock(() => {});
    const { rerender } = renderDrawer({ canStartSession: true, onStartSession });
    fireEvent.click(screen.getByRole('button', { name: 'Посадить за ПК' }));
    expect(onStartSession).toHaveBeenCalled();
    rerender(<I18nProvider initialLocale="ru"><ClientDrawer {...baseProps} canStartSession liveContext={{ session: { seatName: 'PC-01', untilLabel: null }, nextBooking: null }} /></I18nProvider>);
    expect(screen.queryByRole('button', { name: 'Посадить за ПК' })).toBeNull();
  });

  it('keeps manual correction in «⋯» only', () => {
    renderDrawer({ canCorrect: true });
    expect(screen.queryByRole('button', { name: /корректировк/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
    expect(screen.getByRole('menuitem', { name: /Поправка вручную/ })).toBeInTheDocument();
  });

  it('fires onTopUp from the top-up form', () => {
    const onTopUp = mock(() => {});
    renderDrawer({ onTopUp, topUpAmount: '50' });
    fireEvent.click(screen.getByRole('button', { name: /Пополнить/ }));
    expect(onTopUp).toHaveBeenCalled();
  });

  // Это оплата долга, а не списание: кнопка называет, что происходит с деньгами.
  it('shows «Оплатить долг» when the client has debt and fires onOpenPayDebt', () => {
    const onOpenPayDebt = mock(() => {});
    renderDrawer({ debtMinorUnits: 28000, onOpenPayDebt });
    fireEvent.click(screen.getByRole('button', { name: 'Оплатить долг' }));
    expect(onOpenPayDebt).toHaveBeenCalled();
  });

  it('fires onOpenDcTopUp from the DushanbeCity button', () => {
    const onOpenDcTopUp = mock(() => {});
    renderDrawer({ onOpenDcTopUp });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод DushanbeCity' }));
    expect(onOpenDcTopUp).toHaveBeenCalled();
  });

  it('renders exactly the limited number of recent entries, not the full list', () => {
    const entries = Array.from({ length: 6 }, (_, index) => entry({ ledgerEntryId: `le-${index}` }));
    const { container } = renderDrawer({ recentEntries: entries });
    expect(container.querySelectorAll('.ui-ledger-row')).toHaveLength(4);
  });

  it('fires onOpenFullHistory from the «вся история →» link', () => {
    const onOpenFullHistory = mock(() => {});
    renderDrawer({ recentEntries: [entry({})], onOpenFullHistory });
    fireEvent.click(screen.getByRole('button', { name: /Вся история/ }));
    expect(onOpenFullHistory).toHaveBeenCalled();
  });

  it('fires onClose from the close button', () => {
    const onClose = mock(() => {});
    renderDrawer({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('«⋯» actions menu', () => {
    it('opens with items gated by permission: reservation, edit, deactivate — no correction', () => {
      renderDrawer({ canCreateReservation: true, canManageClient: true, canCorrect: false });
      fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
      const items = screen.getAllByRole('menuitem');
      expect(items.map((item) => item.textContent)).toEqual([
        'Создать бронь',
        'Править профиль',
        'Деактивировать',
      ]);
    });

    it('adds the correction item when canCorrect is granted', () => {
      renderDrawer({ canCorrect: true });
      fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
      expect(screen.getByRole('menuitem', { name: /Поправка вручную/ })).toBeInTheDocument();
    });

    it('fires onCreateReservation/onCorrect from their menu items', () => {
      const onCreateReservation = mock(() => {});
      const onCorrect = mock(() => {});
      renderDrawer({ canCorrect: true, onCreateReservation, onCorrect });
      fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /Создать бронь/ }));
      expect(onCreateReservation).toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Действия с клиентом' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /Поправка вручную/ }));
      expect(onCorrect).toHaveBeenCalled();
    });

    it('hides the trigger entirely when the operator has none of the three permissions', () => {
      renderDrawer({ canManageClient: false, canCreateReservation: false, canCorrect: false });
      expect(screen.queryByRole('button', { name: 'Действия с клиентом' })).toBeNull();
    });
  });
});
