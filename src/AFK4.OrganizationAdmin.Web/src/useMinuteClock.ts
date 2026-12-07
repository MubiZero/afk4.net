import { useCallback } from 'react';
import { formatDateParts } from '@afk4/formatting';
import { useClock } from '@afk4/ui/react';

const systemNow = () => new Date();

/** Часы в строке состояния: «21:40» по границе минуты. Через общий форматтер: у таджикского Intl браузер выдал бы «09:40 PM». */
export function useMinuteClock(locale: string, nowProvider: () => Date = systemNow): string {
  const read = useCallback(() => nowProvider().getTime(), [nowProvider]);
  return formatDateParts(new Date(useClock('minute', { now: read })), locale, { hour: '2-digit', minute: '2-digit' });
}
