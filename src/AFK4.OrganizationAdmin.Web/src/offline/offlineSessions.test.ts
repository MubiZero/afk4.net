import { describe, expect, it } from 'bun:test';
import type { TariffOptionDto } from '@afk4/contracts';
import {
  chunkJournal, currentOfflineShift, extensionPrice, foldOfflineSessions, liveOfflineSessionsBySeat, splitJournalForUpload, tariffAppliesAt,
  type OfflineJournalRecord
} from './offlineSessions';

const tariff = {
  tariffRuleVersionId: 'tariff-v1',
  name: 'Дневной',
  pricePerHourMinorUnits: 12000,
  minimumBillableMinutes: 60,
  roundingIncrementMinutes: 15,
  appliesOnDaysMask: 0,
  appliesFromMinuteOfDay: null,
  appliesToMinuteOfDay: null
} as unknown as TariffOptionDto;

function record(partial: Partial<OfflineJournalRecord> & Pick<OfflineJournalRecord, 'id' | 'kind'>): OfflineJournalRecord {
  return { sessionId: 's1', occurredAtUtc: '2026-10-27T10:00:00Z', shiftId: 'shift', sequence: 1, leaseExpiresAtUtc: '2026-10-27T11:00:00Z', ...partial };
}

describe('журнал кассы без связи', () => {
  it('складывает посадку, продление и конец в одну сессию', () => {
    const sessions = foldOfflineSessions([
      record({ id: 'a', kind: 'session_started', seatId: 'seat', deviceId: 'pc', deviceAddress: '192.168.1.5', tariffRuleVersionId: 'tariff-v1', chargeMinorUnits: 12000 }),
      record({ id: 'b', kind: 'session_extended', sequence: 2, leaseExpiresAtUtc: '2026-10-27T11:30:00Z', chargeMinorUnits: 6000 })
    ], [tariff]);

    const session = sessions.get('s1')!;
    expect(session.endsAtUtc).toBe('2026-10-27T11:30:00Z');
    expect(session.paidMinorUnits).toBe(18000);
    expect(session.sequence).toBe(2);
    expect(liveOfflineSessionsBySeat(sessions, Date.parse('2026-10-27T11:00:00Z')).get('seat')?.sessionId).toBe('s1');
    // Время вышло — место свободно.
    expect(liveOfflineSessionsBySeat(sessions, Date.parse('2026-10-27T11:31:00Z')).size).toBe(0);

    const ended = foldOfflineSessions([
      record({ id: 'a', kind: 'session_started', seatId: 'seat', deviceId: 'pc', deviceAddress: '192.168.1.5', tariffRuleVersionId: 'tariff-v1' }),
      record({ id: 'c', kind: 'session_ended', sequence: 2 })
    ], [tariff]);
    expect(liveOfflineSessionsBySeat(ended, Date.parse('2026-10-27T10:30:00Z')).size).toBe(0);
  });

  it('продление: минимум уже оплачен на старте, остаётся шаг округления — как на сервере', () => {
    expect(extensionPrice(tariff, 15)).toBe(3000);
    expect(extensionPrice(tariff, 20)).toBe(6000);
    expect(extensionPrice(tariff, 0)).toBe(0);
  });

  it('расписание тарифа — то же правило, что у сервера: неделя с понедельника, ночь принадлежит своему дню', () => {
    // Ночной: только пятница (бит 4), 22:00–06:00.
    const night = { appliesOnDaysMask: 1 << 4, appliesFromMinuteOfDay: 22 * 60, appliesToMinuteOfDay: 6 * 60 };
    expect(tariffAppliesAt(night, new Date(2026, 9, 30, 23, 0))).toBe(true); // пятница 23:00
    expect(tariffAppliesAt(night, new Date(2026, 9, 31, 1, 0))).toBe(true); // суббота 01:00 — ночь пятницы
    expect(tariffAppliesAt(night, new Date(2026, 9, 31, 23, 0))).toBe(false); // суббота 23:00
    expect(tariffAppliesAt({ appliesOnDaysMask: 0, appliesFromMinuteOfDay: null, appliesToMinuteOfDay: null }, new Date())).toBe(true);
  });

  it('смена по журналу: закрыли — смены нет, открыли — деньги идут в новую', () => {
    const closed = record({ id: 'c', kind: 'shift_closed', shiftId: 'shift-1' });
    const opened = record({ id: 'o', kind: 'shift_opened', shiftId: 'shift-2' });

    expect(currentOfflineShift({ shiftId: 'shift-1', shiftOpenedByStaffUserId: 'me' }, [], 'me')).toEqual({ shiftId: 'shift-1', openedByMe: true });
    expect(currentOfflineShift({ shiftId: 'shift-1' }, [closed], 'me')).toEqual({ shiftId: null, openedByMe: false });
    expect(currentOfflineShift({ shiftId: 'shift-1' }, [closed, opened], 'me')).toEqual({ shiftId: 'shift-2', openedByMe: true });
  });

  // Находка аудита 16: цена продления бралась из текущего кэша тарифов по номеру версии. Тариф обновился или
  // пропал — продление считалось по нулю. Цена и шаг округления теперь пишутся в запись посадки.
  it('продление считается по цене из записи посадки, а не по тарифам из кэша', () => {
    const sessions = foldOfflineSessions([
      record({
        id: 'a', kind: 'session_started', seatId: 'seat', deviceId: 'pc', deviceAddress: '192.168.1.5',
        tariffRuleVersionId: 'tariff-v1', pricePerHourMinorUnits: 9000, roundingIncrementMinutes: 30
      })
    ], []);

    const session = sessions.get('s1')!;
    expect(session.pricePerHourMinorUnits).toBe(9000);
    expect(session.priceUnknown).toBe(false);
    expect(extensionPrice(session, 30)).toBe(4500);
  });

  it('старая запись без цены и без тарифа в кэше помечает цену неизвестной', () => {
    const session = foldOfflineSessions([
      record({ id: 'a', kind: 'session_started', seatId: 'seat', deviceId: 'pc', deviceAddress: '192.168.1.5', tariffRuleVersionId: 'gone' })
    ], []).get('s1')!;

    expect(session.priceUnknown).toBe(true);
  });

  // Находка аудита 32: на сервер за раз не больше 500 записей, иначе вечный 400.
  it('журнал уходит порциями не больше 500 записей, по порядку', () => {
    const records = Array.from({ length: 1201 }, (_, index) => record({ id: `r${index}`, kind: 'sale' }));

    const chunks = chunkJournal(records, 500);

    expect(chunks.map((chunk) => chunk.length)).toEqual([500, 500, 201]);
    expect(chunks.flat().map((row) => row.id)).toEqual(records.map((row) => row.id));
  });

  // Находка аудита 34: записи, которые этому сотруднику слать нельзя, остаются в журнале для менеджера, а
  // всё, что от них зависит (смена, сессия), остаётся с ними, чтобы сервер не отказал им как «неизвестной цели».
  it('что нельзя слать этому сотруднику, остаётся в журнале вместе с зависимым', () => {
    const records = [
      record({ id: 'sale-1', kind: 'sale', shiftId: 'shift-1' }),
      record({ id: 'open-2', kind: 'shift_opened', shiftId: 'shift-2' }),
      record({ id: 'sale-2', kind: 'sale', shiftId: 'shift-2' }),
      record({ id: 'start', kind: 'session_started', sessionId: 's-a', shiftId: 'shift-2' }),
      record({ id: 'close-2', kind: 'shift_closed', shiftId: 'shift-2' })
    ];

    const open = splitJournalForUpload(records, { sell: true, openShift: false, closeShift: true, closeOwnShift: true }, new Set());
    // Смену открыть нельзя: всё после неё ждёт менеджера, раньше записанное уходит.
    expect(open.send.map((row) => row.id)).toEqual(['sale-1']);
    expect(open.held.map((row) => row.id)).toEqual(['open-2', 'sale-2', 'start', 'close-2']);

    const noSales = splitJournalForUpload(records, { sell: false, openShift: true, closeShift: true, closeOwnShift: true }, new Set());
    expect(noSales.held.map((row) => row.id)).toEqual(['sale-1', 'sale-2']);

    const refusedByServer = splitJournalForUpload(
      [record({ id: 'start', kind: 'session_started', sessionId: 's-a' }), record({ id: 'ext', kind: 'session_extended', sessionId: 's-a' }), record({ id: 'other', kind: 'session_started', sessionId: 's-b' })],
      { sell: true, openShift: true, closeShift: true, closeOwnShift: true },
      new Set(['start'])
    );
    expect(refusedByServer.send.map((row) => row.id)).toEqual(['other']);
    expect(refusedByServer.held.map((row) => row.id)).toEqual(['start', 'ext']);
  });
});
