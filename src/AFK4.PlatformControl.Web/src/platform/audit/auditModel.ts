import type { MessageKey } from '@/i18n/messages';
import { auditActionName, auditSourceName, auditTargetName } from '@afk4/i18n';

type Translate = (key: MessageKey) => string;

/**
 * Журнал платформы — инструмент разбора: по нему сверяют, кто и что сделал, когда клуб пишет
 * «у нас пропала подписка». Действия, объекты и источники названы словами из общего с Панелью
 * словаря (auditActionLabels из @afk4/i18n). Код действия остаётся мелкой строкой под словами:
 * по нему ищут в логах.
 */
export function auditActionLabel(action: string, t: Translate): string | null {
  return auditActionName(action, t);
}

export function auditTargetLabel(targetType: string, t: Translate): string {
  return auditTargetName(targetType, t) ?? targetType;
}

export function auditSourceLabel(sourceApp: string, t: Translate): string {
  return auditSourceName(sourceApp, t) ?? sourceApp;
}

/// Исход один на три состояния: разрешили и сделали, отказали в доступе, разрешили — но не вышло.
/// Последнее — не отказ, и в разборе инцидента это разные вещи.
export function auditOutcomeLabel(outcome: string, t: Translate): string {
  return translateOrKeep(`journal.outcome.${outcome.toLowerCase()}` as MessageKey, outcome, t);
}

export function auditOutcomeVariant(outcome: string): 'secondary' | 'destructive' | 'outline' {
  switch (outcome.toLowerCase()) {
    case 'denied': return 'destructive';
    case 'failed': return 'outline';
    default: return 'secondary';
  }
}

/// Значение, появившееся на сервере раньше своего перевода, показывается как есть: непереведённый
/// код неприятен, но выдумывать за сервер название события в журнале нельзя.
function translateOrKeep(key: MessageKey, fallback: string, t: Translate): string {
  const label = t(key);
  return label === key ? fallback : label;
}
