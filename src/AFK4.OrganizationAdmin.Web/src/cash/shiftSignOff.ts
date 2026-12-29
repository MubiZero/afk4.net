import { ShiftErrorCodeNames } from '@afk4/contracts';
import { PlatformApiError } from '../platformApi';

/**
 * Сервер отказал закрыть смену, потому что расхождение больше допуска и нужна подпись старшего.
 *
 * Клиент считает необходимость подписи сам — но только когда допуск филиала успел загрузиться.
 * Если не успел, единственный, кто знает правду, — сервер, и его отказ нужно услышать, иначе
 * поле подписи не появится никогда, а смену с недостачей не закрыть.
 */
export function isSignOffRequired(error: unknown): boolean {
  return error instanceof PlatformApiError
    && (error.code === ShiftErrorCodeNames.SignOffRequired || error.error === ShiftErrorCodeNames.SignOffRequired);
}
