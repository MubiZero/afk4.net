import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { PlatformApiError } from './platformApi';
import { ToastProvider } from '@afk4/ui/react';

const pendingRequest = {
  moneyActionRequestId: 'ma-1', organizationId: 'o', branchId: 'b1', shiftId: 'sh-1',
  actionType: 'refund', requestedByStaffUserId: 'u1', amountMinorUnits: 12000,
  currencyCode: 'TJS', reason: 'Ошибочный чек', state: 'pending',
  createdAtUtc: new Date(Date.now() - 10 * 60_000).toISOString(),
  expiresAtUtc: new Date(Date.now() + 60 * 60_000).toISOString()
};
const listPending = mock(async () => ({ requests: [pendingRequest] }));
const approve = mock(async () => ({}));
const reject = mock(async () => ({}));
const search = mock(async () => ({ records: [] }));
const getStaffUsers = mock(async () => [{ staffUserId: 'u1', displayName: 'Фаррух' }]);

const actualHelpers = await import('./operatorHelpers');
mock.module('./operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({
    moneyActions: { listPending, approve, reject },
    settings: { getStaffUsers },
    audit: { search }
  })
}));
const { ReviewWorkspace } = await import('./ReviewWorkspace');
const { ClubSuspendedContext } = await import('./billing/clubStatus');

afterAll(() => {
  mock.module('./operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('./operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

afterEach(() => {
  cleanup();
  listPending.mockClear();
  approve.mockClear();
  reject.mockClear();
  search.mockClear();
  getStaffUsers.mockClear();
  mock.restore();
});

const backend = { config: { platformBaseUrl: 'http://test' }, session: { accessToken: 't' }, branchId: 'b1' } as never;
function renderReview() {
  render(<I18nProvider initialLocale="ru"><ToastProvider><ReviewWorkspace currencyCode="TJS" backend={backend} /></ToastProvider></I18nProvider>);
}

describe('ReviewWorkspace', () => {
  it('пустая очередь — спокойное состояние: что здесь появится, без кнопок в списке', async () => {
    listPending.mockImplementationOnce(async () => ({ requests: [] }));
    renderReview();
    expect(await screen.findByText('Нет заявок на одобрение')).toBeInTheDocument();
    expect(screen.getByText('Возвраты, поправки вручную и списания долга, которые ждут решения, появятся здесь.')).toBeInTheDocument();
  });

  // Журнал с суммой «от» пуст — не значит, что действий не было: сброс возвращает весь журнал.
  it('пустой журнал под фильтром снимается «Сбросить фильтр» и перечитывает без отбора', async () => {
    renderReview();
    fireEvent.click(await screen.findByRole('tab', { name: 'Журнал операций' }));
    fireEvent.change(screen.getByLabelText('Сумма от'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить фильтр' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ minAmount: 5000 })));

    fireEvent.click(await screen.findByRole('button', { name: 'Сбросить фильтр' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ minAmount: 0, maxAmount: null, actorStaffUserId: null })));
    expect((screen.getByLabelText('Сумма от') as HTMLInputElement).value).toBe('');
  });

  it('выбирает заявку в инспектор риска', async () => {
    renderReview();
    fireEvent.click(await screen.findByRole('row', { name: /Возврат.*120/ }));
    const inspector = screen.getByLabelText('Детали выбранной записи');
    expect(inspector).toHaveTextContent('Истекает');
    expect(inspector).toHaveTextContent('Ошибочный чек');
  });

  // Второй клик по «Одобрить», пока первый в пути, раньше уходил вторым запросом: сервер
  // схлопывает повтор, но оператор получал 409 поверх уже принятого решения.
  it('одобрение — одно нажатие: кнопки заперты, пока решение в пути', async () => {
    let release: () => void = () => {};
    approve.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({}); }));
    renderReview();
    fireEvent.click(await screen.findByRole('row', { name: /Возврат.*120/ }));
    const approveButton = screen.getByRole('button', { name: 'Одобрить' });

    fireEvent.click(approveButton);
    fireEvent.click(approveButton);

    await waitFor(() => expect(approveButton).toBeDisabled());
    const inspector = screen.getByLabelText('Детали выбранной записи');
    expect(within(inspector).getByRole('button', { name: 'Отклонить' })).toBeDisabled();
    expect(approve).toHaveBeenCalledTimes(1);
    release();
  });

  it('после ошибки backend сохраняет причину отклонения', async () => {
    reject.mockRejectedValueOnce(new Error('network'));
    renderReview();
    fireEvent.click(await screen.findByRole('row', { name: /Возврат.*120/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Отклонить' }));
    fireEvent.change(screen.getByLabelText('Причина отклонения'), { target: { value: 'Нет подтверждения клиента' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отклонение' }));
    expect(await screen.findByDisplayValue('Нет подтверждения клиента')).toBeInTheDocument();
    await waitFor(() => expect(reject).toHaveBeenCalled());
  });

  // Имена сотрудников — подпись к заявке, а не сама заявка. Их отказ не должен стирать очередь:
  // заявку можно проверить и по сумме с причиной, а кто её подал — видно по началу номера.
  it('отказ имён сотрудников не прячет очередь и повторяет только имена', async () => {
    getStaffUsers.mockImplementationOnce(async () => { throw new PlatformApiError(500, 'boom'); });
    renderReview();

    expect(await screen.findByRole('row', { name: /Возврат.*120/ })).toBeInTheDocument();
    expect(await screen.findByText(/Не удалось загрузить имена сотрудников/)).toHaveTextContent('Сервер вернул ошибку. Повторите позже.');

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByText('Фаррух')).toBeInTheDocument();
    expect(getStaffUsers).toHaveBeenCalledTimes(2);
    expect(listPending).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Не удалось загрузить имена сотрудников/)).toBeNull();
  });
});

it('приостановленный клуб: заявку нельзя ни одобрить, ни отклонить', async () => {
  render(<I18nProvider initialLocale="ru"><ToastProvider><ClubSuspendedContext.Provider value><ReviewWorkspace currencyCode="TJS" backend={backend} /></ClubSuspendedContext.Provider></ToastProvider></I18nProvider>);
  fireEvent.click(await screen.findByText('Ошибочный чек'));
  expect(screen.getByRole('button', { name: 'Одобрить' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Отклонить' })).toBeDisabled();
  expect(screen.getByText('Клуб приостановлен: новое недоступно.')).toBeInTheDocument();
});
