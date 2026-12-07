/**
 * Время на экране — время платформы, а не часов ПК.
 *
 * Срок аренды выдаёт сервер, а часы игрового ПК отстают или спешат на минуты: отсчёт по ним
 * показал бы игроку чужие цифры. Агент кладёт в состояние `ObservedAtUtc` — время платформы в
 * момент сборки; разница с часами ПК в момент получения и есть поправка.
 */
export function clockOffsetMs(observedAtUtc: string | null | undefined, receivedAtMs: number): number {
  if (!observedAtUtc) return 0;
  const observed = Date.parse(observedAtUtc);
  return Number.isNaN(observed) ? 0 : observed - receivedAtMs;
}

/** Сколько целых секунд осталось до момента по времени платформы; null — момента нет. */
export function secondsUntil(targetUtc: string | null | undefined, nowMs: number, offsetMs: number): number | null {
  if (!targetUtc) return null;
  const target = Date.parse(targetUtc);
  if (Number.isNaN(target)) return null;
  return Math.max(0, Math.floor((target - (nowMs + offsetMs)) / 1000));
}

/** Сколько целых секунд прошло с момента по времени платформы; null — момента нет. */
export function secondsSince(sinceUtc: string | null | undefined, nowMs: number, offsetMs: number): number | null {
  if (!sinceUtc) return null;
  const since = Date.parse(sinceUtc);
  if (Number.isNaN(since)) return null;
  return Math.max(0, Math.floor((nowMs + offsetMs - since) / 1000));
}
