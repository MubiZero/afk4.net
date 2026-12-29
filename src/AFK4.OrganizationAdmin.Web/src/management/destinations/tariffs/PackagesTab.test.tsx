import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
// Кнопка создания живёт в шапке экрана (ScreenAction), поэтому вкладка рендерится внутри него.
import { ManagementScreen } from '../../ManagementScreen';
import { permissionNames } from '../../../operatorPermissions';
import type { PackageOptionDto } from '../../../operatorApiClients';
import { ToastProvider } from '@afk4/ui/react';

const createPackageDefinition = mock(async () => ({ packageDefinitionId: 'pkg-new' }));
const updatePackageDefinition = mock(async () => ({ packageDefinitionId: 'p1' }));

const actualHelpers = await import('../../../operatorHelpers');
mock.module('../../../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    settings: { createPackageDefinition, updatePackageDefinition }
  })
}));

const { PackagesTab } = await import('./PackagesTab');

afterAll(() => {
  mock.module('../../../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../../../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  createPackageDefinition.mockClear();
  updatePackageDefinition.mockClear();
});

const wrap = (ui: React.ReactNode) =>
  render(<I18nProvider initialLocale="ru"><ToastProvider><ManagementScreen title="Тарифы и пакеты">{ui}</ManagementScreen></ToastProvider></I18nProvider>);

const backend = {
  config: { platformBaseUrl: 'http://test' },
  session: { accessToken: 't', organizationId: 'org', permissions: [permissionNames.managePackages] },
  branchId: 'b1'
};

const packageDefinitionId = '33333333-3333-3333-3333-333333333333';

const packageOptions: PackageOptionDto[] = [{
  packageDefinitionId,
  name: 'Ночной пакет',
  priceMinorUnits: 25000, // 250.00 TJS
  includedSeconds: 300 * 60, // 300 minutes
  bonusSeconds: 30 * 60, // 30 bonus minutes
  expiresAfterDays: 30,
  isActive: true,
  currencyCode: 'TJS'
} as never];

const onReload = mock(async () => {});
const onFeedback = mock(() => {});

// Новый пакет открывается пустым: название, цену и минуты вводит человек.
const fillNewPackage = () => {
  const dialog = within(screen.getByRole('dialog', { name: 'Новый пакет' }));
  for (const [label, value] of [['Название пакета', 'Ночной'], ['Цена', '250'], ['Включено, мин', '300']]) {
    fireEvent.change(dialog.getByRole('textbox', { name: label }), { target: { value } });
  }
};

describe('PackagesTab', () => {
  it('новый пакет пуст и без цены не создаётся', () => {
    wrap(<PackagesTab packageOptions={[]} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getAllByRole('button', { name: '+ Пакет' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Новый пакет' });
    expect(within(dialog).getByRole('textbox', { name: /^Цена/ })).toHaveValue('');
    expect(within(dialog).getByRole('textbox', { name: /^Включено, мин/ })).toHaveValue('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать пакет' }));
    expect(createPackageDefinition).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Введите цену')).toBeTruthy();
  });

  it('renders the package list and the price without an amber/warning class — money is neutral', () => {
    const { container } = wrap(
      <PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={null} canManagePackages={false} onReload={onReload} onFeedback={onFeedback} />
    );
    expect(screen.getByText('Ночной пакет')).toBeTruthy();
    const priceEl = container.querySelector('.ui-money');
    expect(priceEl).toBeTruthy();
    expect(priceEl!.textContent).toContain('250');
    expect(priceEl!.className).toBe('ui-money');
  });

  it('hides the "+ Пакет" primary action and row menu without canManagePackages', () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={null} canManagePackages={false} onReload={onReload} onFeedback={onFeedback} />);
    expect(screen.queryByRole('button', { name: '+ Пакет' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Действия' })).toBeNull();
  });

  it('shows a create-first-package empty state when there are no packages', () => {
    wrap(<PackagesTab packageOptions={[]} currencyCode="TJS" backend={null} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    expect(screen.getByText('Нет пакетов')).toBeTruthy();
  });

  it('clicking a row opens the drawer with the package form', () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={null} canManagePackages={false} onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByText('Ночной пакет'));
    expect(screen.getByRole('textbox', { name: 'Название пакета' })).toHaveValue('Ночной пакет');
  });

  it('"+ Пакет" opens the create modal and submits createPackageDefinition', async () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Пакет' }));
    expect(screen.getByRole('dialog', { name: 'Новый пакет' })).toBeTruthy();

    fillNewPackage();

    fireEvent.click(screen.getByRole('button', { name: 'Создать пакет' }));

    await waitFor(() => expect(createPackageDefinition).toHaveBeenCalledTimes(1));
    expect(createPackageDefinition).toHaveBeenCalledWith('b1', expect.objectContaining({
      organizationId: 'org',
      price: { currencyCode: 'TJS', minorUnits: 25000 },
      includedSeconds: 300 * 60,
      bonusSeconds: 0,
      expiresAfterDays: 30
    }));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it('saves an edit from the drawer form via updatePackageDefinition', async () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByText('Ночной пакет'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updatePackageDefinition).toHaveBeenCalledWith('b1', packageDefinitionId, expect.objectContaining({
      organizationId: 'org',
      name: 'Ночной пакет',
      isActive: true
    })));
  });

  it('shows the package hours in the list, round the clock when there are none', () => {
    const night = { ...packageOptions[0], appliesFromMinuteOfDay: 22 * 60, appliesToMinuteOfDay: 8 * 60 };
    const allDay = { ...packageOptions[0], packageDefinitionId: '44444444-4444-4444-4444-444444444444', name: 'Дневной' };
    wrap(<PackagesTab packageOptions={[night, allDay]} currencyCode="TJS" backend={null} canManagePackages={false} onReload={onReload} onFeedback={onFeedback} />);
    expect(screen.getByText('22:00–08:00')).toBeTruthy();
    expect(screen.getByText('Круглосуточно')).toBeTruthy();
  });

  it('creates a package with hours that cross midnight', async () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Пакет' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый пакет' });
    expect(within(dialog).getByText('Часы действия')).toBeTruthy();
    // У пакета нет дней недели: только часы.
    expect(within(dialog).queryByRole('group', { name: 'Дни недели' })).toBeNull();

    fireEvent.change(within(dialog).getByLabelText('С'), { target: { value: '22:00' } });
    fireEvent.change(within(dialog).getByLabelText('До'), { target: { value: '08:00' } });
    expect(within(dialog).getByText('Пакет тратится только в эти часы. Время вне их оплачивают тарифом.')).toBeTruthy();
    fillNewPackage();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать пакет' }));

    await waitFor(() => expect(createPackageDefinition).toHaveBeenCalledTimes(1));
    expect(createPackageDefinition).toHaveBeenCalledWith('b1', expect.objectContaining({
      hours: { appliesFromMinuteOfDay: 22 * 60, appliesToMinuteOfDay: 8 * 60 }
    }));
  });

  it('does not create a package with only one end of the hours', async () => {
    onFeedback.mockClear();
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Пакет' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый пакет' });
    fireEvent.change(within(dialog).getByLabelText('С'), { target: { value: '22:00' } });
    fillNewPackage();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать пакет' }));

    expect(await screen.findByText('Укажите оба конца окна, и пусть они различаются')).toBeInTheDocument();
    expect(createPackageDefinition).not.toHaveBeenCalled();
  });

  it('edits the hours of a package and clears them back to round the clock', async () => {
    const night = { ...packageOptions[0], appliesFromMinuteOfDay: 22 * 60, appliesToMinuteOfDay: 8 * 60 };
    wrap(<PackagesTab packageOptions={[night]} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByText('Ночной пакет'));
    expect(screen.getByLabelText('С')).toHaveValue('22:00');
    expect(screen.getByLabelText('До')).toHaveValue('08:00');

    fireEvent.change(screen.getByLabelText('С'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('До'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(updatePackageDefinition).toHaveBeenCalledWith('b1', packageDefinitionId, expect.objectContaining({
      hours: { appliesFromMinuteOfDay: null, appliesToMinuteOfDay: null }
    })));
  });

  it('retiring a package via the row menu asks for confirmation before calling updatePackageDefinition with isActive:false', async () => {
    const { container } = wrap(
      <PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />
    );
    fireEvent.click(within(container).getAllByRole('button', { name: 'Действия' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Снять пакет' }));

    expect(updatePackageDefinition).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Снять пакет' }));
    await waitFor(() => expect(updatePackageDefinition).toHaveBeenCalledWith('b1', packageDefinitionId, expect.objectContaining({ isActive: false })));
    // Снятие с продажи о часах не знает и не стирает их: поле не передаётся вовсе.
    const retireCalls = updatePackageDefinition.mock.calls as unknown as Array<[string, string, Record<string, unknown>]>;
    expect('hours' in retireCalls[0][2]).toBe(false);
  });

  it('cancelled «+ Пакет» leaves the selected package form untouched', async () => {
    wrap(<PackagesTab packageOptions={packageOptions} currencyCode="TJS" backend={backend as never} canManagePackages onReload={onReload} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByText('Ночной пакет'));
    fireEvent.click(screen.getByRole('button', { name: '+ Пакет' }));
    const dialog = screen.getByRole('dialog');
    const [name, price] = within(dialog).getAllByRole('textbox');
    fireEvent.change(name!, { target: { value: 'Дневной' } });
    fireEvent.change(price!, { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(updatePackageDefinition).toHaveBeenCalled());
    expect(updatePackageDefinition.mock.calls[0]).toMatchObject(['b1', packageDefinitionId, { name: 'Ночной пакет', price: { minorUnits: 25000 }, includedSeconds: 18000 }]);
  });
});
