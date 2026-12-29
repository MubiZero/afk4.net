import { afterEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { useState } from 'react';
import { SessionStartForm, createSessionStartSelection } from './SessionStartForm';
import { PlatformApiError } from '../platformApi';
import type { PlayerPackageDto, TariffOptionDto } from '../operatorApiClients';

afterEach(cleanup);

const tariffs: TariffOptionDto[] = [{
  tariffId: 'tariff-def-1', tariffVersionId: 'tariff-1', name: 'Standard', tariffRuleVersionId: 'rule-1',
  versionNumber: 1, currencyCode: 'TJS', pricePerHourMinorUnits: 3000, minimumBillableMinutes: 15,
  roundingIncrementMinutes: 5, effectiveFromUtc: '2026-01-01T00:00:00Z', appliesOnDaysMask: 0,
  appliesFromMinuteOfDay: null, appliesToMinuteOfDay: null, appliesNow: true
}];

describe('SessionStartForm', () => {
  // Сервер отдаёт тарифы по алфавиту, и днём первым вставал «Ночной». Стойка помнит, что выбрала
  // для этого зала в прошлый раз.
  it('offers the tariff this desk picked for the zone last time', async () => {
    localStorage.clear();
    const two: TariffOptionDto[] = [
      { ...tariffs[0]!, tariffId: 'night', tariffVersionId: 'v-night', name: 'Ночной' },
      { ...tariffs[0]!, tariffId: 'std', tariffVersionId: 'v-std', name: 'Стандарт' }
    ];
    const loadTariffs = async () => two;
    const loadPackages = async () => [];
    const chosen: Array<string | null> = [];
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection());
      chosen.push(value.tariffVersionId);
      return <SessionStartForm
        seatName="PC-01" zoneId="zone-main" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={null} loadTariffs={loadTariffs} loadPackages={loadPackages}
      />;
    }
    render(<I18nProvider><Harness /></I18nProvider>);
    await waitFor(() => expect(chosen.at(-1)).toBe('v-night'));
    fireEvent.click(screen.getByRole('combobox', { name: 'Тариф для сессии' }));
    fireEvent.click(screen.getByRole('option', { name: /Стандарт/ }));
    cleanup();

    chosen.length = 0;
    render(<I18nProvider><Harness /></I18nProvider>);
    await waitFor(() => expect(chosen.at(-1)).toBe('v-std'));
    localStorage.clear();
  });

  // Приёмка 30.09.2026: гость садился без тарифа и без суммы — час VIP бесплатно. Теперь гость платит
  // наличными у стойки: по умолчанию час вперёд, форма требует тариф и называет сумму.
  it('seats a guest for an hour by default and will not start without a tariff', async () => {
    const onChange = mock(() => {});
    const onValidityChange = mock(() => {});
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false}
      value={createSessionStartSelection()} onChange={onChange}
      fixedClient={null} loadTariffs={() => new Promise(() => {})} loadPackages={async () => []}
      onValidityChange={onValidityChange}
    /></I18nProvider>);

    expect(screen.getByRole('tab', { name: 'Гость' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /^1 ч/ })).toHaveClass('active');
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(false, expect.any(String)));
  });

  it('names the cash a guest pays by the tariff rules, minimum and rounding included', async () => {
    const onChargeChange = mock((_charge: number | null) => {});
    // Загрузчики родитель держит стабильными (useCallback): новая стрелка на каждую отрисовку
    // перезапускала бы загрузку тарифов бесконечно.
    const loadTariffs = async () => tariffs;
    const loadPackages = async () => [];
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection());
      return <SessionStartForm
        seatName="PC-01" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={null} loadTariffs={loadTariffs} loadPackages={loadPackages}
        onChargeChange={onChargeChange}
      />;
    }
    render(<I18nProvider><Harness /></I18nProvider>);

    // 60 минут по 50: 3000 — в сомони это «30 с.».
    await waitFor(() => expect(onChargeChange).toHaveBeenLastCalledWith(3000));
    expect(screen.getByText(/Принять наличными/)).toBeInTheDocument();

    // Открытый счёт: денег на старте нет, оплата при расчёте.
    fireEvent.click(screen.getByRole('button', { name: 'Открытый счёт' }));
    await waitFor(() => expect(onChargeChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByText(/гость платит наличными при расчёте/)).toBeInTheDocument();
  });

  // Бронь без аккаунта клиента запускается только гостем. Серая вкладка «Клиент клуба» молчала
  // об этом, и администратор искал, как привязать кошелёк.
  it('names why a reservation without an account starts only as a guest', () => {
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false}
      value={createSessionStartSelection()} onChange={() => {}}
      fixedClient={null} loadTariffs={() => new Promise(() => {})} loadPackages={async () => []}
    /></I18nProvider>);

    const member = screen.getByRole('tab', { name: 'Клиент клуба' });
    expect(member).toBeDisabled();
    const reason = screen.getByText(/Бронь без аккаунта клиента/);
    expect(member.getAttribute('aria-describedby')).toBe(reason.id);
  });

  it('says nothing about the account when the client can be picked', () => {
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false}
      value={createSessionStartSelection()} onChange={() => {}}
      searchClients={async () => []} loadTariffs={() => new Promise(() => {})} loadPackages={async () => []}
    /></I18nProvider>);

    expect(screen.getByRole('tab', { name: 'Клиент клуба' })).not.toBeDisabled();
    expect(screen.queryByText(/Бронь без аккаунта клиента/)).toBeNull();
  });

  it('locks a reservation client, supports wallet/package and validates comp reason', async () => {
    const loadTariffs = async () => tariffs;
    const nightPackage: PlayerPackageDto = {
      playerPackageId: 'pkg-1', packageDefinitionId: 'def-1', playerAccountId: 'p1', name: 'Night 5h',
      purchasedPrice: { currencyCode: 'TJS', minorUnits: 15000 }, includedSeconds: 18000, bonusSeconds: 0,
      remainingIncludedSeconds: 10800, remainingBonusSeconds: 0, purchasedAtUtc: '2026-01-01T00:00:00Z', expiresAtUtc: null
    };
    const loadPackages = async () => [nightPackage];
    const onValidityChange = mock(() => {});
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection('prepaid_wallet'));
      return <SessionStartForm
        seatName="PC-01" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={{ playerAccountId: 'p1', name: 'Мадина', phoneNumber: '', balanceMinorUnits: 45000, debtMinorUnits: 0 }}
        loadTariffs={loadTariffs}
        loadPackages={loadPackages}
        onValidityChange={onValidityChange}
      />;
    }
    render(<I18nProvider><Harness /></I18nProvider>);
    await act(async () => { await Promise.resolve(); });

    expect(screen.queryByRole('combobox', { name: 'Кто платит' })).toBeNull();
    expect(screen.getByText('Мадина')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Тариф для сессии' })).toHaveTextContent('Standard'));
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true, null));
    expect(screen.getByRole('button', { name: 'Открытый счёт' })).toBeDisabled();
    // Почему — видно словами, а не во всплывающей подсказке, которой на неактивной кнопке нет.
    const openReason = screen.getByText(/Открытый счёт бывает только для гостя или в долг/);
    expect(screen.getByRole('button', { name: 'Открытый счёт' }).getAttribute('aria-describedby')).toBe(openReason.id);

    fireEvent.click(screen.getByRole('tab', { name: 'Постоплата' }));
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true, null));

    fireEvent.click(screen.getByRole('tab', { name: 'Пакет' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Пакет для сессии' })).toHaveTextContent('Night 5h'));
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true, null));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Бесплатное время' }));
    expect(screen.getByRole('textbox', { name: 'Почему время бесплатное' })).toHaveAttribute('minlength', '8');
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(false, expect.any(String)));
    fireEvent.change(screen.getByRole('textbox', { name: 'Почему время бесплатное' }), { target: { value: 'manager courtesy' } });
    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true, null));
    expect(screen.getByRole('button', { name: 'Открытый счёт' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Тариф для сессии' })).toHaveTextContent('Standard');
    await act(async () => { await Promise.resolve(); });
  });

  it('говорит, где завести тарифы, когда их нет', async () => {
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection('prepaid_wallet'));
      return <SessionStartForm
        seatName="PC-01" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={{ playerAccountId: 'p1', name: 'Мадина', phoneNumber: '', balanceMinorUnits: 0, debtMinorUnits: 0 }}
        loadTariffs={async () => []} loadPackages={async () => []}
      />;
    }
    render(<I18nProvider><Harness /></I18nProvider>);

    expect(await screen.findByText(/нет тарифов. Их заводят в «Управление → Тарифы и пакеты»/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Пакет' }));
    expect(await screen.findByText(/нет активных пакетов. Пакет продаётся в кассе/)).toBeInTheDocument();
  });

  // Приёмка 10.12.2026: без связи список тарифов не загрузился, а форма говорила «в филиале нет
  // тарифов» и отправляла администратора их заводить.
  it('does not claim the branch has no tariffs or packages when they failed to load', async () => {
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection('prepaid_wallet'));
      return <SessionStartForm
        seatName="PC-01" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={{ playerAccountId: 'p1', name: 'Мадина', phoneNumber: '', balanceMinorUnits: 0, debtMinorUnits: 0 }}
        loadTariffs={async () => { throw new TypeError('Failed to fetch'); }}
        loadPackages={async () => { throw new TypeError('Failed to fetch'); }}
      />;
    }
    render(<I18nProvider><Harness /></I18nProvider>);

    await screen.findByRole('alert');
    expect(screen.queryByText(/нет тарифов/)).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Пакет' }));
    await screen.findByRole('alert');
    expect(screen.queryByText(/нет активных пакетов/)).toBeNull();
  });

  it('disables every interactive field while submitting', () => {
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled value={createSessionStartSelection()}
      onChange={() => {}} fixedClient={null} loadTariffs={() => new Promise(() => {})} loadPackages={async () => []}
    /></I18nProvider>);
    expect(screen.getAllByRole('button').every((button) => button.hasAttribute('disabled'))).toBe(true);
  });

  it('does not expose raw tariff-loader failures to the operator', async () => {
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false} value={createSessionStartSelection()}
      onChange={() => {}} fixedClient={null} loadTariffs={async () => { throw new Error('internal secret'); }} loadPackages={async () => []}
    /></I18nProvider>);
    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('internal secret');
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('does not expose raw package-loader failures to the operator', async () => {
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false}
      value={{ ...createSessionStartSelection('package'), playerPackageId: null }} onChange={() => {}}
      fixedClient={{ playerAccountId: 'p1', name: 'Мадина', phoneNumber: '', balanceMinorUnits: null, debtMinorUnits: 0 }}
      loadTariffs={async () => tariffs} loadPackages={async () => { throw new Error('package database secret'); }}
    /></I18nProvider>);
    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('package database secret');
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('uses the localized fallback for an unknown platform loader error', async () => {
    const raw = 'Platform API returned 500: internal database detail';
    render(<I18nProvider><SessionStartForm
      seatName="PC-01" currencyCode="TJS" disabled={false} value={createSessionStartSelection()}
      onChange={() => {}} fixedClient={null}
      loadTariffs={async () => { throw new PlatformApiError(500, raw, { body: '{"code":"unknown_internal"}' }); }}
      loadPackages={async () => []}
    /></I18nProvider>);
    expect(await screen.findByRole('alert')).not.toHaveTextContent(raw);
  });
});

// Ночной пакет днём: сказано до нажатия «Посадить», а не отказом сервера после него.
describe('SessionStartForm · часы пакета', () => {
  it('помечает пакет вне своих часов и не даёт посадить', async () => {
    const night = {
      playerPackageId: 'pkg-night', packageDefinitionId: 'def', playerAccountId: 'p1', name: 'Ночной',
      purchasedPrice: { currencyCode: 'TJS', minorUnits: 4000 }, includedSeconds: 18000, bonusSeconds: 0,
      remainingIncludedSeconds: 18000, remainingBonusSeconds: 0, purchasedAtUtc: '2026-12-01T00:00:00Z',
      expiresAtUtc: null, appliesFromMinuteOfDay: 22 * 60, appliesToMinuteOfDay: 8 * 60, appliesNow: false
    } satisfies PlayerPackageDto;
    const onValidityChange = mock((_valid: boolean, _reason: string | null) => {});
    const loadTariffs = async () => tariffs;
    const loadPackages = async () => [night];
    function Harness() {
      const [value, setValue] = useState(createSessionStartSelection('package'));
      return <SessionStartForm
        seatName="PC-01" currencyCode="TJS" disabled={false} value={value} onChange={setValue}
        fixedClient={{ playerAccountId: 'p1', name: 'Юсуф', phoneNumber: '', balanceMinorUnits: 0, debtMinorUnits: 0 }}
        loadTariffs={loadTariffs} loadPackages={loadPackages} onValidityChange={onValidityChange}
      />;
    }
    render(<I18nProvider initialLocale="ru"><Harness /></I18nProvider>);

    await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(false, 'пакет действует 22:00–08:00. Сейчас возьмите тариф'));
    expect(screen.getByText(/22:00–08:00 · сейчас не действует/)).toBeInTheDocument();
    // Время на пакете выбирают: у края окна помогает только «меньше времени».
    expect(screen.getByRole('button', { name: /^30/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открытый счёт' })).toBeNull();
  });
});
