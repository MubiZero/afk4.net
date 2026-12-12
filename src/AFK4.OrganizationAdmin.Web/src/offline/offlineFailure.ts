import { HostBridgeRequestError } from '@afk4/host-bridge';
import { OfflineSeatRefusalCodes, type OfflineSeatRefusalCode } from '@afk4/contracts';
import type { MessageKey } from '@afk4/i18n';

/** ПК в зале отказал офлайн-аренде; причина — код из ответа агента. */
export class OfflineSeatRefusedError extends Error {
  constructor(readonly reasonCode: string | null) {
    super(reasonCode ?? 'refused');
    this.name = 'OfflineSeatRefusedError';
  }
}

const REFUSAL_KEYS: Record<OfflineSeatRefusalCode, MessageKey> = {
  [OfflineSeatRefusalCodes.PcOnline]: 'op.offline.refused.pcOnline',
  [OfflineSeatRefusalCodes.NeverOnline]: 'op.offline.refused.neverOnline',
  [OfflineSeatRefusalCodes.LeaseInvalid]: 'op.offline.refused.leaseInvalid',
  [OfflineSeatRefusalCodes.OtherSession]: 'op.offline.refused.otherSession',
  [OfflineSeatRefusalCodes.StaleLease]: 'op.offline.refused.staleLease',
  [OfflineSeatRefusalCodes.NoSession]: 'op.offline.refused.noSession',
  [OfflineSeatRefusalCodes.NotOfflineLease]: 'op.offline.failedUnknown',
  [OfflineSeatRefusalCodes.PcRefused]: 'op.offline.refused.pcRefused'
};

/**
 * Что сказать кассиру, когда действие без связи не вышло. Английские строки агента и хоста остаются
 * в журналах: кассиру нужна причина на его языке и что делать дальше.
 */
export function offlineFailureKey(failure: unknown): MessageKey {
  if (failure instanceof OfflineSeatRefusedError) {
    return REFUSAL_KEYS[failure.reasonCode as OfflineSeatRefusalCode] ?? 'op.offline.failedUnknown';
  }
  if (failure instanceof HostBridgeRequestError && failure.code === 'offline_pc_unreachable') {
    return 'op.offline.refused.unreachable';
  }
  // Хост не дождался ответа: ПК мог выполнить команду. Это не «не вышло, повторите».
  if (failure instanceof HostBridgeRequestError && failure.code === 'offline_pc_timeout') {
    return 'op.offline.refused.timeout';
  }
  if (failure instanceof Error && failure.message === 'price-unknown') {
    return 'op.offline.refused.priceUnknown';
  }
  return 'op.offline.failedUnknown';
}
