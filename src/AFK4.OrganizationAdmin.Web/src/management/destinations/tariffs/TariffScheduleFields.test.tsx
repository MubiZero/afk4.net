import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { TariffScheduleFields } from './TariffScheduleFields';
import { ALL_HOURS } from './tariffSchedule';

afterEach(cleanup);

const renderFields = (from: string, to: string, kind?: 'tariff' | 'package') =>
  render(
    <I18nProvider initialLocale="ru">
      <TariffScheduleFields value={{ ...ALL_HOURS, from, to }} kind={kind} onChange={() => {}} />
    </I18nProvider>
  );

// Владелец, поставивший 08:00–16:00, иначе ждёт, что в 16:00 сессия оборвётся или подорожает.
describe('TariffScheduleFields', () => {
  it('says a session started within the hours stays on this tariff to the end', () => {
    renderFields('08:00', '16:00');
    expect(screen.getByText(/до конца считается по этому тарифу/)).toBeInTheDocument();
  });

  it('does not talk about the start rule for a round-the-clock tariff', () => {
    renderFields('', '');
    expect(screen.queryByText(/до конца считается по этому тарифу/)).toBeNull();
  });

  it('for a package shows only the hours and says the package is spent only within them', () => {
    renderFields('22:00', '08:00', 'package');
    expect(screen.getByText('Часы действия')).toBeInTheDocument();
    expect(screen.getByText('Пакет тратится только в эти часы. Время вне их оплачивают тарифом.')).toBeInTheDocument();
    expect(screen.getByText('Окно переходит через полночь.')).toBeInTheDocument();
    expect(screen.queryByText(/до конца считается по этому тарифу/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Дни недели' })).toBeNull();
  });
});
