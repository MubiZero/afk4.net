import type { MessageKey } from '@afk4/i18n';
import type { NavigationIntent } from '../navigationIntent';

/**
 * Список «Запуск клуба»: что нужно сделать новому клубу, чтобы принять первого гостя. Галочка
 * ставится по данным, а не по нажатию: владелец видит, что сделано на самом деле.
 * Порядок повторяет docs/operations/pilot-branch-setup.md.
 */
export interface LaunchFacts {
  seats: number | null;
  /** ПК, привязанные к месту: непривязанный гостя не примет. */
  connectedPcs: number | null;
  /** ПК подключены, а места им не назначены. */
  waitingPcs: number | null;
  tariffs: number | null;
  products: number | null;
  /** Сотрудники кроме самого владельца. */
  otherStaff: number | null;
  telegramLinked: boolean | null;
  tariffsOnIdlePc: number | null;
}

export interface LaunchStep {
  id: string;
  labelKey: MessageKey;
  hintKey: MessageKey;
  /** null — не удалось проверить: шаг не считается ни сделанным, ни несделанным. */
  done: boolean | null;
  /** Шаг не мешает принять первого гостя, но без него клуб работает хуже. */
  optional: boolean;
  intent: NavigationIntent;
  actionKey: MessageKey;
  /** Чего шаг ждёт прямо сейчас — строкой вместо общей подсказки. */
  note?: { key: MessageKey; count: number };
}

const known = (value: number | null) => (value === null ? null : value > 0);

export function launchSteps(facts: LaunchFacts): LaunchStep[] {
  return [
    { id: 'seats', labelKey: 'op.launch.seats', hintKey: 'op.launch.seats.hint', done: known(facts.seats), optional: false,
      intent: { workspace: 'management', destination: 'halls' }, actionKey: 'op.nav.goto.halls' },
    { id: 'pcs', labelKey: 'op.launch.pcs', hintKey: 'op.launch.pcs.hint', done: known(facts.connectedPcs), optional: false,
      ...(facts.waitingPcs
        ? { intent: { workspace: 'management', destination: 'halls' }, actionKey: 'op.launch.pcs.link', note: { key: 'op.launch.pcs.waiting', count: facts.waitingPcs } }
        : { intent: { workspace: 'network', destination: 'install' }, actionKey: 'op.launch.pcs.action' }) },
    { id: 'tariffs', labelKey: 'op.launch.tariffs', hintKey: 'op.launch.tariffs.hint', done: known(facts.tariffs), optional: false,
      intent: { workspace: 'management', destination: 'tariffs' }, actionKey: 'op.nav.goto.tariffs' },
    { id: 'staff', labelKey: 'op.launch.staff', hintKey: 'op.launch.staff.hint', done: known(facts.otherStaff), optional: false,
      intent: { workspace: 'management', destination: 'staff' }, actionKey: 'op.launch.staff.action' },
    { id: 'goods', labelKey: 'op.launch.goods', hintKey: 'op.launch.goods.hint', done: known(facts.products), optional: true,
      intent: { workspace: 'management', destination: 'goods' }, actionKey: 'op.nav.goto.goods' },
    { id: 'idlePc', labelKey: 'op.launch.idlePc', hintKey: 'op.launch.idlePc.hint', done: known(facts.tariffsOnIdlePc), optional: true,
      intent: { workspace: 'management', destination: 'tariffs' }, actionKey: 'op.nav.goto.tariffs' },
    { id: 'telegram', labelKey: 'op.launch.telegram', hintKey: 'op.launch.telegram.hint', done: facts.telegramLinked, optional: true,
      intent: { workspace: 'dashboard', destination: 'schedules' }, actionKey: 'op.launch.telegram.action' }
  ];
}

/** Список прячется, когда сделаны все обязательные шаги и все необязательные: клуб запущен. */
export function launchComplete(steps: readonly LaunchStep[]): boolean {
  return steps.every((step) => step.done === true);
}
