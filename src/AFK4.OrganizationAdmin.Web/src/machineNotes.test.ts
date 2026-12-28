import { describe, expect, it } from 'bun:test';
import { createTranslator } from '@afk4/i18n';
import { cashReasonLabel } from './operatorHelpers';
import { projectLedgerEntry } from './players/playersModel';

const t = createTranslator('ru');

describe('служебные пометки в истории, кассе и журнале склада', () => {
  it('чек бара называется словами, без номера', () => {
    expect(cashReasonLabel('POS sale 030559db-88c6-4d2f-8be7-a339c46833ef', t)).toBe('Продажа в баре');
    expect(cashReasonLabel('POS sale refund 030559db-88c6-4d2f-8be7-a339c46833ef', t)).toBe('Возврат чека бара');
  });

  it('заказ бара из оболочки или приложения не показывает отпечаток ключа', () => {
    expect(cashReasonLabel('shop-order-place:9f2c4a0d8e7b1c35', t)).toBe('Продажа в баре');
    expect(cashReasonLabel('shop-order-cancel:030559db-88c6-4d2f-8be7-a339c46833ef', t)).toBe('Возврат чека бара');
  });

  it('причина, повторяющая тип записи, не показывается', () => {
    const view = projectLedgerEntry({
      ledgerEntryId: 'e1', entryType: 'tip', accountType: 'wallet', description: 'tip', reason: 'tip',
      amount: { minorUnits: -500, currencyCode: 'TJS' }, quantitySeconds: 0, createdAtUtc: '2026-12-29T10:00:00Z'
    } as never, t);
    expect([view.description, view.reason]).toEqual(['', '']);
  });

  it.each(['package purchase', 'package included time grant', 'operator POS checkout', 'prepaid wallet gameplay charge',
    'cashback:top_up', 'shop_order_cancel', 'session:030559db-88c6-4d2f-8be7-a339c46833ef:early-end refund'])('%s не показывается', (note) => {
    expect(cashReasonLabel(note, t)).toBe('');
  });

  it('причина, написанная человеком, остаётся', () => {
    expect(cashReasonLabel('Возврат по запросу клиента', t)).toBe('Возврат по запросу клиента');
    expect(cashReasonLabel('refund', t)).toBe('refund');
  });
});
