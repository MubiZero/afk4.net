import { describe, expect, it } from 'bun:test';
import en from '../../../../locales/en.json';
import ru from '../../../../locales/ru.json';
import tg from '../../../../locales/tg.json';

const catalogs: Record<string, Record<string, string>> = { ru, en, tg };

describe('подписи денег по трём языкам', () => {
  // Все значения LedgerAccountTypeNames: без ключа в истории клиента стоял «ledger.account.debt».
  it('у каждого счёта журнала есть название', () => {
    for (const messages of Object.values(catalogs)) {
      for (const account of ['wallet', 'debt', 'package_time', 'bonus_time', 'cash']) {
        expect(messages[`ledger.account.${account}`]).toBeTruthy();
      }
    }
  });

  it('путь к одобрению назван теми же словами, что и вкладки', () => {
    for (const messages of Object.values(catalogs)) {
      for (const key of ['op.shell.navGroup.cashier', 'op.cash.group.receipts', 'op.cash.journal.segReview']) {
        expect(messages['op.players.approval.selfOwner']).toContain(messages[key]);
      }
    }
  });
});
