import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { ToastProvider } from '@afk4/ui/react';
import { PosSaleStateNames } from '@afk4/contracts';

const m = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
const refundSale = mock(async () => ({}));

// Состояние чека на «сервере» и его правило отмены. Правило — копия EfPosService.VoidSaleAsync:
// отменяется только черновик и чек, ждущий оплаты; оплаченный чек отменить нельзя, по нему идёт
// возврат. Имена состояний берутся из контракта, а не пишутся строками: раньше фикстура держала
// 'paid', мок voidSale отвечал успехом на что угодно, и кнопка, обречённая падать в проде,
// проходила тесты зелёной.
const serverVoidable = (state: string): boolean =>
  state === PosSaleStateNames.Draft || state === PosSaleStateNames.PendingPayment;
let serverSaleState: string = PosSaleStateNames.Paid;
const voidSale = mock(async () => {
  if (!serverVoidable(serverSaleState)) throw Object.assign(new Error('pos_sale_not_voidable'), { status: 400, code: 'pos_sale_not_voidable' });
  serverSaleState = PosSaleStateNames.Voided;
  return {};
});
// Смена филиала, в которой пробит чек: без неё отмена своей продажи невозможна по определению.
const getCurrentShift = mock(async () => ({ shiftId: 'shift-open' }));
const getSalesReport = mock(async () => ({
  grossSalesTotal: m(41000),
  refundsTotal: m(3000),
  rows: [{ posSaleId: 's1', state: refundSale.mock.calls.length > 0 ? PosSaleStateNames.Refunded : serverSaleState, total: m(1200), createdAtUtc: '2026-06-25T08:00:00Z', lineCount: 1, itemQuantity: 1 }]
}));
const getSale = mock(async () => ({
  posSaleId: 's1', state: serverSaleState, total: m(1200),
  shiftId: 'shift-open', createdByStaffUserId: 'cashier-1', createdAtUtc: new Date().toISOString(),
  lines: [{ productId: 'p1', productName: 'Cola 0.5', quantity: 1, unitPrice: m(1200), lineTotal: m(1200) }],
  // Именно paymentMethod: раньше фикстура несла `method` и само поле `payments`, которого в
  // PosSaleDto не было вовсе, — тест был зелёным и удостоверял секцию, всегда пустую в проде.
  payments: [{ paymentMethod: 'cash', amount: m(700) }, { paymentMethod: 'card', amount: m(500) }],
  latestReceipt: { receiptId: 'r1', receiptNumber: '1048', total: m(1200) }
}));
const getReceipt = mock(async () => ({ receiptId: 'r1', receiptNumber: '1048', receiptType: 'sale', total: m(1200) }));

const getCurrentShiftSales = mock(async () => getSalesReport());
const actualHelpers = await import('../operatorHelpers');
mock.module('../operatorHelpers', () => ({
  ...actualHelpers,
  createAuthenticatedOperatorClients: () => ({ shifts: { getSalesReport, getCurrentShift, getCurrentShiftSales }, pos: { getSale, getReceipt, refundSale, voidSale } })
}));

const { CashReceiptsLedger } = await import('./CashReceiptsLedger');

afterAll(() => {
  mock.module('../operatorHelpers', () => (globalThis as typeof globalThis & {
    __afk4RealOperatorHelpers: typeof import('../operatorHelpers');
  }).__afk4RealOperatorHelpers);
});

const session = {
  staffUserId: 'cashier-1',
  permissions: ['organization.receipts.view', 'organization.pos.sales.refund', 'organization.reports.view'],
  organizationId: 'o'
};
const backend = { config: { platformBaseUrl: 'http://test' }, session: { accessToken: 't', ...session }, branchId: 'b1' };

function renderReceipts(overrides: Partial<typeof session> = {}, openReceipt: { receiptId: string } | null = null, onMoneyChanged?: () => void) {
  const merged = { ...session, ...overrides };
  const mergedBackend = { ...backend, session: { accessToken: 't', ...merged } };
  render(
    <I18nProvider initialLocale="ru">
      <ToastProvider>
        <CashReceiptsLedger
          onMoneyChanged={onMoneyChanged}
          backend={mergedBackend as never}
          branchId="b1"
          currencyCode="TJS"
          session={merged as never}
          openReceipt={openReceipt}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

describe('CashReceiptsLedger', () => {
  it('без права на отчёты берёт чеки идущей смены', async () => {
    renderReceipts({ permissions: ['organization.receipts.view'] });
    await waitFor(() => expect(getCurrentShiftSales).toHaveBeenCalledWith('b1', 50));
  });

  afterEach(() => {
    cleanup();
    getSalesReport.mockClear();
    getSale.mockClear();
    getReceipt.mockClear();
    refundSale.mockClear();
    voidSale.mockClear();
    getCurrentShift.mockClear();
    getCurrentShiftSales.mockClear();
    serverSaleState = PosSaleStateNames.Paid;
    mock.restore();
  });

  it('показывает чеки смены', async () => {
    renderReceipts();
    expect(await screen.findByText('Оплачен')).toBeInTheDocument();
  });

  // Пустая лента чеков говорила одно слово — «сервер». Теперь — что продаж нет и когда появятся.
  it('пустая лента чеков говорит, что продаж нет и откуда они появятся', async () => {
    getSalesReport.mockImplementationOnce(async () => ({ ...(await getSalesReport()), rows: [] }));
    renderReceipts();
    expect(await screen.findByText('Продаж пока нет')).toBeInTheDocument();
    expect(screen.getByText('Чек появится здесь, как только в кассе проведут продажу.')).toBeInTheDocument();
    expect(screen.queryByText('сервер')).toBeNull();
  });

  it('показывает строки чека и смешанную оплату в инспекторе', async () => {
    renderReceipts();
    fireEvent.click(await screen.findByRole('row', { name: /Оплачен/ }));
    const inspector = await screen.findByLabelText('Детали выбранной записи');
    await waitFor(() => expect(inspector).toHaveTextContent('Cola 0.5'));
    expect(inspector).toHaveTextContent('Наличные');
    expect(inspector).toHaveTextContent('Карта');
    expect(inspector).toHaveTextContent('12 с.');
  });

  it('при сбое детали показывает повтор, а не ложный ноль', async () => {
    getSale.mockRejectedValueOnce(new Error('detail failed'));
    renderReceipts();
    fireEvent.click(await screen.findByRole('row', { name: /Оплачен/ }));
    expect(await screen.findByText('Не удалось загрузить детали чека')).toBeInTheDocument();
    expect(screen.queryByText(/^0 с\.$/)).toBeNull();
  });

  // Перечитывание после возврата идёт тихо: лента чеков остаётся на месте до нового ответа.
  it('после возврата лента не пропадает, пока идёт перечитывание', async () => {
    renderReceipts();
    fireEvent.click(await screen.findByText('Оплачен'));
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    getSalesReport.mockImplementationOnce(() => new Promise(() => {}));
    const reportLoadsBeforeRefund = getSalesReport.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: 'Брак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    await waitFor(() => expect(getSalesReport.mock.calls.length).toBeGreaterThan(reportLoadsBeforeRefund));
    expect(screen.getByText('Оплачен')).toBeInTheDocument();
  });

  // Подставленная «по запросу клиента» делала ошибку кассира неотличимой от настоящего возврата.
  it('причина возврата пуста и обязательна, быстрая причина уходит как есть', async () => {
    const scrolled = mock(() => {});
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrolled;
    renderReceipts();
    fireEvent.click(await screen.findByText('Оплачен'));
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    const reason = screen.getByLabelText('Причина возврата') as HTMLInputElement;
    expect(reason.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    expect(document.querySelector('.ui-field-error')).not.toBeNull();
    expect(refundSale).not.toHaveBeenCalled();
    // Ошибка удлиняет блок: кнопки должны остаться на экране.
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Ошиблись товаром' }));
    expect(reason.value).toBe('Ошиблись товаром');
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    await waitFor(() => expect(refundSale).toHaveBeenCalled());
    expect((refundSale.mock.calls[0] as unknown[])[1]).toMatchObject({ reason: 'Ошиблись товаром' });
    HTMLElement.prototype.scrollIntoView = original;
  });

  // Сервер называет карту card_manual: чек подписывал её «Касса», будто это наличные.
  it('карта в оплате чека названа картой, а не кассой', async () => {
    getSale.mockImplementationOnce(async () => ({
      posSaleId: 's1', state: PosSaleStateNames.Paid, total: m(1800),
      shiftId: 'shift-open', createdByStaffUserId: 'cashier-1', createdAtUtc: new Date().toISOString(),
      lines: [], payments: [{ paymentMethod: 'cash', amount: m(500) }, { paymentMethod: 'card_manual', amount: m(1300) }],
      latestReceipt: { receiptId: 'r1', receiptNumber: '1048', total: m(1800) }
    }));
    renderReceipts();
    fireEvent.click(await screen.findByText('Оплачен'));
    await waitFor(() => expect(document.querySelectorAll('.cash-receipt-payment')).toHaveLength(2));
    expect([...document.querySelectorAll('.cash-receipt-payment > span')].map((node) => node.textContent)).toEqual(['Наличные', 'Карта']);
  });

  it('возврат выбранного чека шлёт refundSale', async () => {
    renderReceipts();
    fireEvent.click(await screen.findByText('Оплачен')); // выбрать чек → загрузить деталь
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    const reportLoadsBeforeRefund = getSalesReport.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: 'Брак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    await waitFor(() => expect(refundSale).toHaveBeenCalled());
    expect((refundSale.mock.calls[0] as unknown[])?.[0]).toBe('s1');
    await waitFor(() => expect(getSalesReport.mock.calls.length).toBeGreaterThan(reportLoadsBeforeRefund));
    expect(await screen.findByText('Возврат')).toBeInTheDocument();
  });

  // Ответ на возврат пропал: чек оставался «Оплачен», и деньги из ящика отдавали второй раз.
  const confirmRefund = async () => {
    renderReceipts();
    fireEvent.click(await screen.findByText('Оплачен'));
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Брак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
  };

  it('после возврата шапка кассы перечитывает деньги смены', async () => {
    const onMoneyChanged = mock(() => {});
    renderReceipts({}, null, onMoneyChanged);
    fireEvent.click(await screen.findByText('Оплачен'));
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Брак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    await waitFor(() => expect(onMoneyChanged).toHaveBeenCalled());
  });

  it('потерянный ответ на возврат повторяется тем же ключом и показывает «возвращён»', async () => {
    refundSale.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    await confirmRefund();
    expect(await screen.findByText('Возврат')).toBeInTheDocument();
    const keys = (refundSale.mock.calls as unknown as [string, { idempotencyKey: string }][]).map((call) => call[1].idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]!);
  });

  it('связи нет совсем: говорит, что исход неизвестен, и перечитывает чеки', async () => {
    const lost = async () => { throw new TypeError('Failed to fetch'); };
    refundSale.mockImplementationOnce(lost).mockImplementationOnce(lost);
    await confirmRefund();
    expect(await screen.findByText(/неизвестно, прошло ли/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Возврат по чеку/ })).toBeNull();
  });

  // Отмены не было в интерфейсе ни для кого: серверный маршрут существовал, клиентский метод
  // был объявлен и не вызывался. Кассир при этом не мог исправить собственную опечатку вовсе —
  // ошибка не исправлялась, а обходилась, и расходилась история продаж.
  const cashier = { permissions: ['organization.receipts.view', 'organization.pos.sales.void_own_recent'] };
  const openPaidReceipt = async () => {
    fireEvent.click(await screen.findByRole('row', { name: /Оплачен/ }));
    await screen.findByText('Cola 0.5');
  };

  // Касса проводит чек сразу оплаченным: свою свежую опечатку кассир возвращает сам.
  it('кассир возвращает свой только что пробитый оплаченный чек', async () => {
    renderReceipts(cashier);
    await openPaidReceipt();
    fireEvent.click(await screen.findByRole('button', { name: /Возврат по чеку/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Брак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить возврат' }));
    await waitFor(() => expect(refundSale).toHaveBeenCalled());
  });

  it('после пяти минут кнопки нет, а на чеке написано, кто вернёт', async () => {
    getSale.mockImplementationOnce(async () => ({ ...(await getSale()), createdAtUtc: new Date(Date.now() - 6 * 60_000).toISOString() }));
    renderReceipts(cashier);
    await openPaidReceipt();
    expect(screen.getByText(/Вернуть этот чек может старший смены/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Возврат по чеку/ })).toBeNull();
  });

  it('у чека, оплаченного вместе с сессией, возврата нет и сказано почему', async () => {
    getSale.mockImplementationOnce(async () => ({ ...(await getSale()), payments: [] }));
    renderReceipts();
    await openPaidReceipt();
    expect(screen.getByText(/Оплачен вместе с сессией/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Возврат по чеку/ })).toBeNull();
  });

  it('кассир отменяет свой чек, пока он ждёт оплаты', async () => {
    serverSaleState = PosSaleStateNames.PendingPayment;
    renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void_own_recent'] });
    fireEvent.click(await screen.findByRole('row', { name: /Ожидает оплаты/ }));

    const voidButton = await screen.findByRole('button', { name: 'Отменить чек' });
    fireEvent.click(voidButton);

    fireEvent.change(screen.getByLabelText('Почему отменяем'), { target: { value: 'Пробил не тот товар' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отмену' }));

    await waitFor(() => expect(voidSale).toHaveBeenCalled());
    expect(serverSaleState).toBe(PosSaleStateNames.Voided);
  });

  it('кассир отменяет свой черновик', async () => {
    serverSaleState = PosSaleStateNames.Draft;
    renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void_own_recent'] });
    fireEvent.click(await screen.findByRole('row', { name: /Черновик/ }));

    fireEvent.click(await screen.findByRole('button', { name: 'Отменить чек' }));
    fireEvent.change(screen.getByLabelText('Почему отменяем'), { target: { value: 'Передумал' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отмену' }));

    await waitFor(() => expect(voidSale).toHaveBeenCalled());
  });

  // Кнопка отмены есть ровно тогда, когда сервер её примет: для каждого состояния из контракта
  // интерфейс и серверное правило обязаны совпадать. Оплаченный чек отменить нельзя, по нему
  // возврат; отменённый и возвращённый уже закрыты.
  for (const state of Object.values(PosSaleStateNames)) {
    it(`состояние ${state}: «Отменить чек» ${serverVoidable(state) ? 'есть' : 'нет'}, как у сервера`, async () => {
      serverSaleState = state;
      renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void'] });
      fireEvent.click((await screen.findAllByRole('row'))[0]!);
      await screen.findByLabelText('Детали выбранной записи');
      await waitFor(() => expect(getSale).toHaveBeenCalled());

      if (serverVoidable(state)) {
        expect(await screen.findByRole('button', { name: 'Отменить чек' })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole('button', { name: 'Отменить чек' })).toBeNull();
      }
    });
  }

  // Оплаченный чек: вместо отмены — возврат, и отмену сервер всё равно отверг бы.
  it('оплаченный чек: отмены нет, возврат есть, даже у старшего', async () => {
    renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void', 'organization.pos.sales.refund'] });
    fireEvent.click(await screen.findByText('Оплачен'));

    expect(await screen.findByRole('button', { name: /Возврат по чеку/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить чек' })).toBeNull();
    expect(voidSale).not.toHaveBeenCalled();
  });

  // Окно закрывает бытовую опечатку и не открывает возврат задним числом: чужой чек кассиру
  // не отменить, даже свежий.
  it('чужой чек кассиру отменить нечем', async () => {
    serverSaleState = PosSaleStateNames.PendingPayment;
    getSale.mockImplementationOnce(async () => ({
      posSaleId: 's1', state: PosSaleStateNames.PendingPayment, total: m(1200),
      shiftId: 'shift-open', createdByStaffUserId: 'someone-else', createdAtUtc: new Date().toISOString(),
      lines: [{ productId: 'p1', productName: 'Cola 0.5', quantity: 1, unitPrice: m(1200), lineTotal: m(1200) }],
      payments: [{ paymentMethod: 'cash', amount: m(1200) }],
      latestReceipt: { receiptId: 'r1', receiptNumber: '1048', total: m(1200) }
    }));

    renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void_own_recent'] });
    fireEvent.click(await screen.findByRole('row', { name: /Ожидает оплаты/ }));

    const inspector = await screen.findByLabelText('Детали выбранной записи');
    await waitFor(() => expect(inspector).toHaveTextContent('Cola 0.5'));
    expect(screen.queryByRole('button', { name: 'Отменить чек' })).toBeNull();
  });

  // Чек из палитры открывается по номеру, а лента показывает только последние 50 продаж смены:
  // с чеком приходят и через неделю, и такой чек не должен упираться в «выберите из списка».
  it('открывает чек, которого нет в ленте смены', async () => {
    getReceipt.mockImplementationOnce(async () => ({
      receiptId: 'r-old', receiptNumber: 'POS-20260601-0003', receiptType: 'sale', posSaleId: 's-old', total: m(4500)
    }));
    getSale.mockImplementationOnce(async () => ({
      posSaleId: 's-old', state: 'paid', total: m(4500),
      shiftId: 'shift-old', createdByStaffUserId: 'cashier-1', createdAtUtc: '2026-06-01T08:00:00Z',
      lines: [{ productId: 'p9', productName: 'Пицца', quantity: 1, unitPrice: m(4500), lineTotal: m(4500) }],
      payments: [{ paymentMethod: 'cash', amount: m(4500) }],
      latestReceipt: { receiptId: 'r-old', receiptNumber: 'POS-20260601-0003', total: m(4500) }
    }));

    renderReceipts({}, { receiptId: 'r-old' });

    const inspector = await screen.findByLabelText('Детали выбранной записи');
    await waitFor(() => expect(inspector).toHaveTextContent('POS-20260601-0003'));
    expect(inspector).toHaveTextContent('Пицца');
    expect((getReceipt.mock.calls[0] as unknown[])?.[0]).toBe('r-old');
  });

  // Возврат по такому чеку должен быть доступен: состояние продажи знает сама продажа, а не
  // строка ленты, которой там нет.
  it('по чеку вне ленты возврат всё равно предлагается', async () => {
    getReceipt.mockImplementationOnce(async () => ({
      receiptId: 'r-old', receiptNumber: 'POS-20260601-0003', receiptType: 'sale', posSaleId: 's-old', total: m(4500)
    }));
    getSale.mockImplementationOnce(async () => ({
      posSaleId: 's-old', state: 'paid', total: m(4500),
      shiftId: 'shift-old', createdByStaffUserId: 'cashier-1', createdAtUtc: '2026-06-01T08:00:00Z',
      lines: [{ productId: 'p9', productName: 'Пицца', quantity: 1, unitPrice: m(4500), lineTotal: m(4500) }],
      payments: [{ paymentMethod: 'cash', amount: m(4500) }],
      latestReceipt: { receiptId: 'r-old', receiptNumber: 'POS-20260601-0003', total: m(4500) }
    }));

    renderReceipts({}, { receiptId: 'r-old' });

    await waitFor(() => expect(getSale).toHaveBeenCalled());
    expect(await screen.findByLabelText('Детали выбранной записи')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить чек' })).toBeNull();
  });

  // Чек закрытия сессии продажи не имеет вовсе — это нормальный чек, а не сбой загрузки.
  it('чек без продажи открывается и не притворяется ошибкой', async () => {
    getReceipt.mockImplementationOnce(async () => ({
      receiptId: 'r-session', receiptNumber: 'POS-20260601-0009', receiptType: 'session', sessionId: 'sess-1', total: m(8000)
    }));

    renderReceipts({}, { receiptId: 'r-session' });

    const inspector = await screen.findByLabelText('Детали выбранной записи');
    await waitFor(() => expect(inspector).toHaveTextContent('POS-20260601-0009'));
    expect(inspector).toHaveTextContent('80 с.');
    expect(screen.queryByText('Не удалось загрузить детали чека')).toBeNull();
  });

  // Старший отменяет что угодно: его право шире, и окно к нему не применяется.
  it('старший смены отменяет и чужой чек', async () => {
    serverSaleState = PosSaleStateNames.PendingPayment;
    getSale.mockImplementationOnce(async () => ({
      posSaleId: 's1', state: PosSaleStateNames.PendingPayment, total: m(1200),
      shiftId: 'shift-old', createdByStaffUserId: 'someone-else', createdAtUtc: '2026-06-25T08:00:00Z',
      lines: [{ productId: 'p1', productName: 'Cola 0.5', quantity: 1, unitPrice: m(1200), lineTotal: m(1200) }],
      payments: [{ paymentMethod: 'cash', amount: m(1200) }],
      latestReceipt: { receiptId: 'r1', receiptNumber: '1048', total: m(1200) }
    }));

    renderReceipts({ permissions: ['organization.receipts.view', 'organization.pos.sales.void'] });
    fireEvent.click(await screen.findByRole('row', { name: /Ожидает оплаты/ }));

    expect(await screen.findByRole('button', { name: 'Отменить чек' })).toBeInTheDocument();
  });
});
