import { ShiftErrorCodeNames } from '@afk4/contracts';
import { PlatformApiError } from '../platformApi';
import type { StaffUserDto } from '../operatorApiClients';

/**
 * Кого предложить в подписанты расхождения кассы.
 *
 * Правило «не тот, кто открыл смену, и не тот, кто её закрывает» клиенту известно точно — оно про
 * людей, а не про права, и повторить его здесь безопасно. Смысл требования в том, что «закрыть
 * поверх недостачи» в одиночку нельзя (анти-фрод §5.7), значит и выбирать надо из других.
 *
 * А вот право подписывать остаётся за сервером: соответствие ролей правам живёт в его каталоге, и
 * второй такой каталог в клиенте разошёлся бы с первым — ровно та беда, ради которой контракты
 * теперь генерируются. Поэтому список шире, чем разрешит сервер, и на неподходящем человеке он
 * ответит отказом с объяснением. Показать лишнего лучше, чем не дать закрыть смену вовсе.
 */
export function signOffCandidates(
  staff: readonly StaffUserDto[],
  openedByStaffUserId: string | null,
  closingStaffUserId: string | null
): { staffUserId: string; displayName: string }[] {
  return staff
    .filter((user) => user.isActive)
    .filter((user) => user.staffUserId !== openedByStaffUserId && user.staffUserId !== closingStaffUserId)
    .map((user) => ({ staffUserId: user.staffUserId, displayName: user.displayName }))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
}

/**
 * Сервер отказал закрыть смену, потому что расхождение больше допуска и нужна подпись старшего.
 *
 * Клиент считает необходимость подписи сам — но только когда допуск филиала успел загрузиться.
 * Если не успел, единственный, кто знает правду, — сервер, и его отказ нужно услышать, иначе
 * поле подписи не появится никогда, а смену с недостачей не закрыть.
 */
export function isSignOffRequired(error: unknown): boolean {
  if (!(error instanceof PlatformApiError)) return false;
  try {
    const parsed = JSON.parse(error.body) as { code?: unknown; error?: unknown };
    return parsed.code === ShiftErrorCodeNames.SignOffRequired || parsed.error === ShiftErrorCodeNames.SignOffRequired;
  } catch {
    return false;
  }
}
