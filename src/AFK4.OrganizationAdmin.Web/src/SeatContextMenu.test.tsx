import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import type { SeatSummary } from './operatorData';
import { buildSeatMenu, type SeatMenuItem } from './seatMenu';
import { SeatContextMenu } from './SeatContextMenu';

afterEach(cleanup);

function seat(overrides: Partial<SeatSummary>): SeatSummary {
  return {
    id: 's', zone: 'Зал A', name: 'PC-07', tone: 'active', stateLabel: 'В сессии',
    player: 'Гость', remaining: '30 мин', device: 'Device',
    command: 'Idle', app: 'Shell', deviceId: 'dev-1', activeSessionId: 'sess-1', ...overrides
  };
}

const caps = { actionsEnabled: true, canStart: true, canExtend: true, canLockUnlock: true, canResolveAssistance: true, canPause: true, canMaintain: true };

function renderMenu(onSelect: (item: SeatMenuItem) => void, onClose: () => void) {
  const s = seat({});
  return render(
    <I18nProvider>
      <SeatContextMenu seat={s} sections={buildSeatMenu(s, caps)} x={20} y={20} onSelect={onSelect} onClose={onClose} />
    </I18nProvider>
  );
}

describe('SeatContextMenu', () => {
  it('renders an accessible menu and dispatches the picked item', () => {
    const onSelect = mock((_item: SeatMenuItem) => {});
    const { getByRole, getByText } = renderMenu(onSelect, () => {});
    expect(getByRole('menu')).not.toBeNull();
    fireEvent.click(getByText('15 мин'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe('extend-15');
  });

  it('closes on Escape so the keyboard user is never trapped', () => {
    const onClose = mock(() => {});
    const { getByRole } = renderMenu(() => {}, onClose);
    fireEvent.keyDown(getByRole('menu').querySelector('button')!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Все пункты закрыты — фокусу в меню встать не на что, но Esc всё равно закрывает его, и один раз.
  it('closes on Escape even when focus is outside the menu', () => {
    const onClose = mock(() => {});
    renderMenu(() => {}, onClose);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Пунктов «скоро» в меню больше нет: они отвечали тостом при отсутствующей команде.
  it('в меню нет отложенных пунктов — каждый что-то делает', () => {
    const { queryAllByText } = renderMenu(() => {}, () => {});
    expect(queryAllByText('скоро')).toHaveLength(0);
  });
});

describe('SeatContextMenu на свободном ПК', () => {
  it('keeps the names of closed items, says why in a few words and drops the checkout footer', () => {
    const free = seat({ tone: 'ready', activeSessionId: null, hasActiveSession: false, isDeviceOnline: true });
    const { getByRole, queryByText } = render(
      <I18nProvider>
        <SeatContextMenu seat={free} sections={buildSeatMenu(free, caps)} x={20} y={20} onSelect={() => {}} onClose={() => {}} />
      </I18nProvider>
    );
    const message = getByRole('menuitem', { name: /Сообщение игроку|Сообщение/ });
    expect(message.querySelector('.seat-menu-item-hint.is-reason')?.textContent).toBe('на ПК никого нет');
    expect(queryByText('Завершить и оплатить можно в карточке справа')).toBeNull();
  });
});
