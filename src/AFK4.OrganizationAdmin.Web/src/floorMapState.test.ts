import { describe, expect, it } from 'bun:test';
import { createTranslator } from '@afk4/i18n';
import {
  applyDeviceStatusToSeats,
  createFixtureFloorMapState,
  isHeldByOnlineSession,
  isSeatReadyForGuest,
  mapFloorMapDtoToState,
  refreshFloorMapRemaining
} from './floorMapState';
import type { FloorMapDto } from './operatorApiClients';
import { seatTileLead } from './seatTilePresentation';

const branchId = 'acfc0212-967f-4d84-94be-9003387b09c2';
const organizationId = '0c04d6c0-bfa8-4e26-9263-fc0d307d0f08';
const deviceId = '11111111-1111-1111-1111-111111111111';
const t = createTranslator('ru');

describe('isHeldByOnlineSession', () => {
  const base = { activeSessionId: 's1', sessionState: 'Active', remainingSeconds: 600, remainingDeadlineMs: 1 };

  // Находка аудита 30: онлайн-сессия истекла по таймеру, а карта без связи ещё не сняла её со места. Такое место
  // не занято: офлайн-посадка должна быть доступна.
  it('сессия с вышедшим временем место не держит; идущая, пауза и счёт без конца держат', () => {
    expect(isHeldByOnlineSession(base)).toBe(true);
    expect(isHeldByOnlineSession({ ...base, remainingSeconds: 0 })).toBe(false);
    expect(isHeldByOnlineSession({ ...base, remainingSeconds: -45 })).toBe(false);
    expect(isHeldByOnlineSession({ ...base, sessionState: 'Paused', remainingSeconds: 0 })).toBe(true);
    expect(isHeldByOnlineSession({ activeSessionId: 's1', sessionState: 'Active', remainingSeconds: null, remainingDeadlineMs: null })).toBe(true);
    expect(isHeldByOnlineSession({ ...base, activeSessionId: null })).toBe(false);
  });
});

describe('floor-map state', () => {
  // Сессию уже завершают: плитка не должна показывать «осталось 59 мин», будто гость играет.
  it('заканчивающаяся сессия называется «Завершаем», а не остатком времени', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Ending', activeSessionId: '33333333-3333-3333-3333-333333333333', remainingSeconds: 3540 })]
    }, t);
    const ticked = refreshFloorMapRemaining(state, t, Date.now() + 5000).seats[0]!;

    expect(ticked.remaining).toBe('Завершаем');
    expect(ticked.stateLabel).toBe('Завершаем');
    expect(ticked.remainingSeconds).toBeNull();
    expect(seatTileLead(ticked).kind).toBe('plain');
  });

  it('starts from an empty seat set so the map shows a skeleton, not placeholder PCs', () => {
    const state = createFixtureFloorMapState();

    expect(state.source).toBe('fixture');
    expect(state.loadStatus).toBe('idle');
    expect(state.seats).toEqual([]);
  });

  it('maps backend floor-map DTOs to sorted operator seat summaries', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ seatName: 'PC-02', sortOrder: 20, state: 'Locked' }),
        createSeat({
          seatId: '22222222-2222-2222-2222-222222222222',
          seatName: 'PC-01',
          sortOrder: 10,
          state: 'Active',
          isDeviceOnline: false,
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 3660
        })
      ]
    }, t);

    expect(state.source).toBe('backend');
    expect(state.branchName).toBe('Demo Branch');
    expect(state.seats.map((seat) => seat.name)).toEqual(['PC-01', 'PC-02']);
    // Сессия идёт, но ПК без связи → серый «нет связи» (бывший красный blocking), а время сессии
    // на плитке сохраняется (без потери активной сессии).
    expect(state.seats[0]).toMatchObject({
      tone: 'offline',
      command: 'No route',
      remaining: 'осталось 1 ч 1 мин'
    });
    expect(state.seats[1]).toMatchObject({
      tone: 'ready',
      stateLabel: 'Свободно',
      command: 'Idle'
    });
  });

  it('безымянный игрок со счётом — «Игрок», а не гость; гость без счёта остаётся гостем', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ state: 'Active', activeSessionId: '33333333-3333-3333-3333-333333333333', hasPlayerAccount: true }),
        createSeat({ state: 'Active', activeSessionId: '44444444-4444-4444-4444-444444444444', seatId: '99999999-9999-9999-9999-999999999999' })
      ]
    }, t);

    expect(state.seats[0]).toMatchObject({ player: 'Игрок', playerDisplayName: 'Игрок' });
    expect(state.seats[1]).toMatchObject({ player: 'Гость', playerDisplayName: null });
  });

  it('shows live accrued cost for an open-tab session instead of a countdown', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: null,
          accruedCostMinorUnits: 2250,
          currencyCode: 'TJS'
        })
      ]
    }, t);

    expect(state.seats[0]).toMatchObject({
      tone: 'active',
      remaining: '≈ 22,5 с.',
      accruedCostMinorUnits: 2250,
      currencyCode: 'TJS'
    });
  });

  // У консоли нет агента: сердцебиения нет никогда, и место не должно гореть «нет связи».
  it('maps a console seat to «free», never to «нет связи»', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Free', isDeviceOnline: null, isConsole: true, lastHeartbeatAtUtc: null })]
    }, t);

    expect(state.seats[0]).toMatchObject({ tone: 'ready', isConsole: true });
  });

  // ПК сверх бесплатного тарифа: свободный — серый «Вне тарифа», а не «готов»; идущая сессия
  // остаётся в своём цвете, пока не кончится.
  it('greys out a free PC outside the free plan and keeps a running session as it is', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ state: 'Free', isOutsidePlan: true }),
        createSeat({ seatId: 'seat-2', state: 'Active', activeSessionId: 'session-2', isOutsidePlan: true })
      ]
    }, t);

    expect(state.seats[0]).toMatchObject({ tone: 'service', stateLabel: 'Вне плана', remaining: 'Вне плана', isOutsidePlan: true });
    expect(state.seats[1]).toMatchObject({ tone: 'active', isOutsidePlan: true });
    expect(isSeatReadyForGuest(createSeat({ state: 'Free', isOutsidePlan: true }))).toBe(false);
  });

  // «Снять киоск» = ПК выходит из зала: место серое «Не игровое место», посадить гостя нельзя; сессия,
  // если она каким-то образом идёт, остаётся в своём цвете.
  it('greys out a PC whose kiosk is removed and does not offer it to a guest', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ state: 'Free', isKioskAbsent: true }),
        createSeat({ seatId: 'seat-2', state: 'Active', activeSessionId: 'session-2', isKioskAbsent: true })
      ]
    }, t);

    expect(state.seats[0]).toMatchObject({ tone: 'service', stateLabel: 'Не игровое место', remaining: 'Не игровое место', isKioskAbsent: true });
    expect(state.seats[1]).toMatchObject({ tone: 'active', isKioskAbsent: true });
    expect(isSeatReadyForGuest(createSeat({ state: 'Free', isKioskAbsent: true }))).toBe(false);
    expect(isSeatReadyForGuest(createSeat({ state: 'Free' }))).toBe(true);
  });

  // Аудит #4: сбой последней команды на ПК, который на связи, — своё состояние, не «нет связи».
  // Раньше оба сводились к тону offline, и посадка гостя гасла с ложной причиной «нет сети».
  // Сервер состояния «Failed» у места не присылает (SeatStateNames его не знает): упавшую команду
  // он называет в lastFailedCommandType, и фикстуры говорят так же, а не придуманным состоянием.
  it('maps a failed command on an online PC to its own "failed" tone, distinct from «нет связи»', () => {
    const failedFree: Partial<FloorMapDto['seats'][number]> = { state: 'Free', isDeviceOnline: true, lastFailedCommandType: 'reboot' };
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat(failedFree)]
    }, t);

    expect(state.seats[0]).toMatchObject({
      tone: 'failed',
      stateLabel: 'Сбой команды',
      remaining: 'Сбой команды',
      // Подпись команды для оператора говорит про сбой, а не «Проверка оплаты».
      command: 'Command failed'
    });
    expect(isSeatReadyForGuest(createSeat(failedFree))).toBe(true);
  });

  // Сервер состояние «Failed» места не присылает — он называет упавшую команду. Свободный ПК на
  // связи с упавшей командой — «Сбой команды», и сердцебиение этот сбой не снимает; с сессией тон
  // остаётся «в сессии» (сбой панель покажет строкой), без связи — «нет связи».
  it('turns a free online PC with a failed command into «Сбой команды», and a heartbeat keeps it', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ state: 'Free', isDeviceOnline: true, lastFailedCommandType: 'reboot' }),
        createSeat({ seatId: 'seat-2', state: 'Active', activeSessionId: 'session-2', lastFailedCommandType: 'unlock' }),
        createSeat({ seatId: 'seat-3', state: 'Offline', isDeviceOnline: false, lastFailedCommandType: 'reboot' })
      ]
    }, t);

    expect(state.seats.map((seat) => seat.tone)).toEqual(['failed', 'active', 'offline']);
    expect(state.seats[0]).toMatchObject({ stateLabel: 'Сбой команды', lastFailedCommandType: 'reboot' });

    const afterHeartbeat = applyDeviceStatusToSeats([state.seats[0]], {
      organizationId, branchId, deviceId, machineName: 'ignored', isOnline: true, isLocked: true, observedAtUtc: '2026-05-21T10:00:00Z'
    }, t);
    expect(afterHeartbeat[0].tone).toBe('failed');
  });

  it('a failed command on an OFFLINE PC still counts as «нет связи», not "failed"', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Free', isDeviceOnline: false, lastFailedCommandType: 'reboot' })]
    }, t);

    expect(state.seats[0].tone).toBe('offline');
  });

  it('maps a maintenance PC to the calm "service" tone, separate from the «нет связи» bucket', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Maintenance', isDeviceOnline: false })]
    }, t);

    // Обслуживание побеждает офлайн-устройство: спокойный серый «service», тело «Обслуживание».
    expect(state.seats[0]).toMatchObject({
      tone: 'service',
      stateLabel: 'Обслуживание',
      remaining: 'Обслуживание'
    });
  });

  it('surfaces the real player name, tariff and session start from the backend DTO', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 3600,
          playerDisplayName: 'Иван Петров',
          tariffName: 'VIP час',
          sessionStartedAtUtc: '2026-05-21T08:48:00Z'
        })
      ]
    }, t);

    expect(state.seats[0]).toMatchObject({
      player: 'Иван Петров',
      playerDisplayName: 'Иван Петров',
      tariffName: 'VIP час',
      sessionStartedAtUtc: '2026-05-21T08:48:00Z'
    });
  });

  it('calls a session with no account name a guest, not an "active client" (acceptance 30.09.2026)', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 3600,
          playerDisplayName: null,
          tariffName: null
        })
      ]
    }, t);

    expect(state.seats[0].player).toBe(t('op.floor.player.guest'));
    expect(state.seats[0].playerDisplayName ?? null).toBeNull();
    expect(state.seats[0].tariffName ?? null).toBeNull();
  });

  // Панели нужно знать, как оплачена сессия: у гостя, заплатившего наличными, «+15 мин» — новая оплата.
  it('carries how the session was paid from the floor map', () => {
    const state = mapFloorMapDtoToState({
      branchId, branchName: 'Demo Branch', zones: [],
      seats: [createSeat({ state: 'Active', activeSessionId: '33333333-3333-3333-3333-333333333333', remainingSeconds: 600, sessionBillingMode: 'prepaid_cash' })]
    }, t);

    expect(state.seats[0].sessionBillingMode).toBe('prepaid_cash');
  });

  it('applies SignalR device status by device id and updates free seats', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Locked', isDeviceLocked: true })]
    }, t);

    const nextSeats = applyDeviceStatusToSeats(state.seats, {
      organizationId,
      branchId,
      deviceId,
      machineName: 'ignored',
      isOnline: true,
      isLocked: false,
      observedAtUtc: '2026-05-21T10:00:00Z'
    }, t);

    expect(nextSeats).not.toBe(state.seats);
    expect(nextSeats[0]).toMatchObject({
      tone: 'ready',
      rawState: 'Free',
      device: 'PC-01 · Online · unlocked',
      command: 'Idle'
    });
  });

  // Статус ПК приходит с каждым сердцебиением и знает только «на связи / заблокирован»: он не
  // должен превращать место на обслуживании или сверх тарифа в «Свободен».
  it('keeps maintenance and outside-plan seats closed through live device status', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({ state: 'Maintenance', maintenanceSinceUtc: '2026-09-27T08:00:00Z' }),
        createSeat({ seatId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', seatName: 'PC-02', deviceId: '22222222-2222-2222-2222-222222222222', isOutsidePlan: true }),
        createSeat({ seatId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', seatName: 'PC-03', deviceId: '33333333-3333-3333-3333-333333333333', isKioskAbsent: true })
      ]
    }, t);
    const before = state.seats.map((seat) => ({ tone: seat.tone, stateLabel: seat.stateLabel }));

    let seats = state.seats;
    for (const id of [deviceId, '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333']) {
      seats = applyDeviceStatusToSeats(seats, {
        organizationId, branchId, deviceId: id, machineName: 'PC', isOnline: true, isLocked: true,
        observedAtUtc: '2026-09-27T10:00:00Z'
      }, t);
    }

    expect(seats.map((seat) => ({ tone: seat.tone, stateLabel: seat.stateLabel }))).toEqual(before);
    expect(seats.every((seat) => seat.isDeviceOnline)).toBe(true);
  });

  it('keeps active sessions visible when their device heartbeat goes offline', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 900
        })
      ]
    }, t);

    const nextSeats = applyDeviceStatusToSeats(state.seats, {
      organizationId,
      branchId,
      deviceId,
      machineName: 'PC-01',
      isOnline: false,
      isLocked: false,
      observedAtUtc: '2026-05-21T10:00:00Z'
    }, t);

    // ПК без связи → серый «нет связи» (бывший красный blocking), но время сессии сохраняется.
    expect(nextSeats[0]).toMatchObject({
      tone: 'offline',
      stateLabel: 'Нет связи',
      remaining: 'осталось 15 мин',
      command: 'No route'
    });
  });

  it('ignores manager workstation realtime status even when the machine name matches a seat', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ state: 'Locked', isDeviceLocked: true })]
    }, t);

    const nextSeats = applyDeviceStatusToSeats(state.seats, {
      organizationId,
      branchId,
      deviceId: '22222222-2222-2222-2222-222222222222',
      machineName: 'PC-01',
      isOnline: true,
      isLocked: false,
      observedAtUtc: '2026-05-21T10:00:00Z',
      role: 'manager_workstation'
    }, t);

    expect(nextSeats).toBe(state.seats);
  });

  it('ticks active session remaining time from the backend snapshot deadline', () => {
    const loadedAtMs = 1000;
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 3600
        })
      ]
    }, t, loadedAtMs);

    const nextState = refreshFloorMapRemaining(state, t, loadedAtMs + 121_000);

    expect(nextState.seats[0]).toMatchObject({
      remainingSeconds: 3479,
      remaining: 'осталось 58 мин'
    });
  });

  it('lets remaining time go negative past the deadline and reads it as "time up"', () => {
    const loadedAtMs = 1000;
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [
        createSeat({
          state: 'Active',
          activeSessionId: '33333333-3333-3333-3333-333333333333',
          remainingSeconds: 60
        })
      ]
    }, t, loadedAtMs);

    // 121s later the paid minute is long gone — overtime, not "0 left".
    const nextState = refreshFloorMapRemaining(state, t, loadedAtMs + 121_000);

    expect(nextState.seats[0].remainingSeconds).toBeLessThan(0);
    expect(nextState.seats[0].remaining).toBe('Время вышло');
  });

  it('defaults zones to an empty array for fixtures', () => {
    const state = createFixtureFloorMapState();
    expect(state.zones).toEqual([]);
  });

  // Зона у места приходит идентификатором, а не только именем: два зала могут называться
  // одинаково, а карта группирует места по залам.
  it('carries zoneId on each seat', () => {
    const state = mapFloorMapDtoToState({
      branchId,
      branchName: 'Demo Branch',
      zones: [],
      seats: [createSeat({ seatName: 'PC-01', sortOrder: 10, state: 'Locked' })]
    }, t, 0);

    expect(state.seats[0].zoneId).toBe('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  });
});

describe('место без ПК и пустые сердцебиения', () => {
  const load = (overrides: Partial<FloorMapDto['seats'][number]>) => mapFloorMapDtoToState({
    branchId, branchName: 'Demo Branch', zones: [], seats: [createSeat(overrides)]
  }, t, 0);

  // Сервер зовёт место без ПК «Maintenance», но обслуживание никто не включал.
  it('calls a seat without a PC by its name, not maintenance', () => {
    const seat = load({ state: 'Maintenance', deviceId: null, deviceName: null }).seats[0];
    expect(seat.isPcMissing).toBe(true);
    expect(seat.stateLabel).toBe('Нет ПК');
    expect(seat.remaining).toBe('Нет ПК');
  });

  it('returns the same array when a heartbeat brings no news', () => {
    const seats = load({}).seats;
    const status = { organizationId, branchId, deviceId, machineName: 'PC-01', isOnline: true, isLocked: true, observedAtUtc: '2026-05-21T10:00:00Z' };
    const first = applyDeviceStatusToSeats(seats, status as never, t);
    expect(applyDeviceStatusToSeats(first, status as never, t)).toBe(first);
    expect(applyDeviceStatusToSeats(first, { ...status, isOnline: false } as never, t)).not.toBe(first);
  });
});

function createSeat(overrides: Partial<FloorMapDto['seats'][number]> = {}): FloorMapDto['seats'][number] {
  return {
    seatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    seatName: 'PC-01',
    zoneId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    zoneName: 'Main Hall',
    sortOrder: 10,
    state: 'Locked',
    deviceId,
    deviceName: 'PC-01',
    isDeviceOnline: true,
    isDeviceLocked: true,
    lastHeartbeatAtUtc: '2026-05-21T09:55:00Z',
    agentVersion: null,
    shellVersion: null,
    activeSessionId: null,
    remainingSeconds: null,
    ...overrides
  };
}
