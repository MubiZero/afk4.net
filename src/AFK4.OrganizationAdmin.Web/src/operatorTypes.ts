import type { OperatorAuthSession } from './authClient';
import type { getOperatorConfig } from './operatorConfig';
import type { PaymentPartDto } from './operatorApiClients';
import type { SeatSummary } from './operatorData';

export type WorkspaceId = 'map' | 'dashboard' | 'booking' | 'cash' | 'players' | 'management' | 'stock' | 'network';
export type AuthStatus = 'checking' | 'signed-out' | 'signed-in';
export type FeedbackState = 'idle' | 'pending' | 'confirmed' | 'failed';
// `result` — что получилось, словами («Тариф создан»): заменяет общее «{label}: подтверждено».
export type Feedback = { label: string; state: FeedbackState; detail?: string; result?: string };
export type CriticalConfirmationTone = 'warning' | 'danger';
export type LoadStatus = 'fixture' | 'loading' | 'backend' | 'failed';
// Фильтры карты: всё / свободно / сессии / нет связи. Один серый бакет «нет связи» вместо
// прежнего зоопарка (проблемы/сбой/обслуживание) — см. SeatTone.
export type MapFilterId = 'all' | 'ready' | 'active' | 'endingSoon' | 'offline' | 'commandFailed';
export type OperatorConfig = ReturnType<typeof getOperatorConfig>;
export type OperatorBackendContext = {
  config: OperatorConfig;
  session: OperatorAuthSession;
  branchId: string;
};
export type SessionBillingModeId = 'guest' | 'prepaid_wallet' | 'package' | 'postpaid_debt';
export type SessionBillingSelection = {
  mode: SessionBillingModeId;
  playerAccountId?: string | null;
  tariffRuleVersionId: string;
  tariffVersionId?: string | null;
  playerPackageId?: string | null;
};
export type SeatActionResult = {
  detail?: string;
};
export type SessionStartDurationMode = 'fixed' | 'open';
export type SeatActionRequest =
  | { type: 'start'; seat: SeatSummary; billing: SessionBillingSelection; durationMode: SessionStartDurationMode; durationMinutes?: number | null; isComp?: boolean; compReason?: string | null; expectedChargeMinorUnits?: number | null }
  | { type: 'extend'; seat: SeatSummary; minutes: number; billing: SessionBillingSelection; expectedChargeMinorUnits?: number | null }
  | { type: 'transfer'; seat: SeatSummary; targetSeatId: string }
  | { type: 'pause'; seat: SeatSummary }
  | { type: 'resume'; seat: SeatSummary }
  // unpaidReason — только когда гостя отпускают с долгом.
  | { type: 'end'; seat: SeatSummary; unpaidReason?: string }
  | { type: 'checkout'; seat: SeatSummary; payments: PaymentPartDto[] };
export type PcControlActionId =
  | 'status'
  | 'lock'
  | 'unlock'
  | 'reboot'
  | 'shutdown'
  | 'wake'
  | 'maintenance-on'
  | 'maintenance-off'
  | 'sign-out'
  | 'message'
  | 'admin';
/** Тело команды, которое выбирает администратор: пока только текст сообщения игроку. */
export type PcControlActionOptions = {
  text?: string;
};
export type PcControlActionResult = {
  detail: string;
};
