import { postHostRequest as postRequest } from '@afk4/host-bridge';

/**
 * Мост оболочки оператора к её нативному хосту.
 *
 * Протокол — общий (`@afk4/host-bridge`). Здесь остаётся только то, что принадлежит ИМЕННО
 * этому хосту: таймаут.
 */
export {
  isHostBridgeAvailable,
  type HostBridgeMessageEvent
} from '@afk4/host-bridge';

/** Пятнадцать секунд: запросы оболочки к хосту короткие и локальные. */
const HOST_REQUEST_TIMEOUT_MS = 15_000;

export function postHostRequest<TPayload>(
  type: string,
  payload?: unknown,
  timeoutMs = HOST_REQUEST_TIMEOUT_MS
): Promise<TPayload> {
  return postRequest<TPayload>(type, payload, timeoutMs);
}
