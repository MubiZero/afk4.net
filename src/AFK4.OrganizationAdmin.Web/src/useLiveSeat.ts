import { useClock } from '@afk4/ui/react';
import { useMemo } from 'react';
import { useI18n } from '@afk4/i18n';
import { refreshSeatRemaining } from './floorMapState';
import type { SeatSummary } from './operatorData';

/**
 * Место с остатком времени «на сейчас».
 *
 * Раньше остаток всем местам пересчитывался раз в секунду на уровне всего приложения, и каждую
 * секунду перерисовывалась вся Панель — на слабом кассовом ПК весь вечер. Теперь секундные часы
 * заводит только то место, у которого идёт отсчёт или висит вызов администратора.
 */
export function useLiveSeat(seat: SeatSummary): SeatSummary {
  const { t } = useI18n();
  const counting = seat.hasActiveSession === true && seat.sessionState !== 'Paused' && seat.remainingDeadlineMs != null;
  const nowMs = useClock('second', { active: counting || Boolean(seat.assistanceRequestedAtUtc) });
  // Часы говорят только, когда пересчитать; время берётся настоящее. Тик часов бывает старше только
  // что перечитанной карты, и вышедшая сессия на секунду показывала «осталось 1 с».
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => refreshSeatRemaining(seat, t, Date.now()), [seat, t, nowMs]);
}
