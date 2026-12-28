import type { MessageKey } from '@afk4/i18n';
import type { DeviceUpdateStatusSnapshotDto, UpdateRolloutStatusDto } from '../../api/clients/updates';

// Компонент раскатки, отвечающий за само приложение администратора. Раскатки клиентских ПК сюда
// не попадают намеренно: клуб может повлиять только на обновление своего рабочего места, всё
// остальное ведёт платформа.
export const ADMIN_COMPONENT = 'organization-admin';

// Статусы, из которых перезапуск «сейчас» имеет смысл: пакет уже предложен/скачан/ждёт выхода из
// приложения. В остальных (устанавливается, установлен, провалился) кнопка только вводит в
// заблуждение.
const RESTARTABLE_STATUSES = new Set(['offered', 'downloaded', 'deferred', 'ready-to-install', 'awaiting-app-exit']);

const LIVE_STATES = new Set(['active', 'paused']);

// Сервер отдаёт раскатки в любом состоянии, от новых к старым. Брать первую попавшуюся значило бы
// показать давно законченную или отменённую раздачу: сначала ищем идущую или остановленную.
export function findAdminRollout(rollouts: readonly UpdateRolloutStatusDto[]): UpdateRolloutStatusDto | null {
  const admin = rollouts.filter((rollout) => rollout.component === ADMIN_COMPONENT);
  return admin.find((rollout) => LIVE_STATES.has(rollout.state)) ?? admin[0] ?? null;
}

// Раскатка приходит со снимком по каждому устройству; администратора интересует самый свежий.
// Пакет Панели ставится только на рабочее место, поэтому снимок другого ПК сюда не попадёт.
export function latestDeviceStatus(rollout: UpdateRolloutStatusDto | null): DeviceUpdateStatusSnapshotDto | null {
  if (rollout === null || rollout.deviceStatuses.length === 0) return null;
  const own = rollout.deviceStatuses.filter((status) => status.component === ADMIN_COMPONENT);
  const pool = own.length > 0 ? own : rollout.deviceStatuses;
  return [...pool].sort((left, right) => right.updatedAtUtc.localeCompare(left.updatedAtUtc))[0];
}

// Компоненты игровых ПК: агент и оболочка. Клуб ими не управляет, но должен видеть, где они.
const PC_COMPONENTS = new Set(['agent-service', 'player-shell']);
const INSTALLED = new Set(['installed', 'superseded']);
const FAILED = new Set(['failed', 'rolled-back', 'rollback-required']);
const WAITING_FOR_SEAT = new Set(['deferred']);

export interface PcUpdateSummary {
  version: string;
  installed: number;
  waitingForSeat: number;
  inProgress: number;
  failed: number;
  paused: boolean;
}

// Сводка по ПК филиала для идущих раздач агента и оболочки: сколько ПК уже обновились, сколько ждут,
// пока за ними освободится место, сколько качают или ставят и где сбой. ПК считается по последнему
// отчёту, один раз, даже если раздач две (агент и оболочка одной версии).
export function summarizePcUpdates(rollouts: readonly UpdateRolloutStatusDto[]): PcUpdateSummary | null {
  const live = rollouts.filter((rollout) => PC_COMPONENTS.has(rollout.component) && LIVE_STATES.has(rollout.state));
  if (live.length === 0) return null;
  const latestByDevice = new Map<string, DeviceUpdateStatusSnapshotDto>();
  for (const rollout of live) {
    for (const status of rollout.deviceStatuses) {
      const known = latestByDevice.get(status.deviceId);
      // Сбой на одном компоненте важнее успеха на другом: показываем худшее.
      if (known === undefined || FAILED.has(status.status) || (!FAILED.has(known.status) && status.updatedAtUtc > known.updatedAtUtc)) {
        latestByDevice.set(status.deviceId, status);
      }
    }
  }
  const summary: PcUpdateSummary = {
    version: [...live].sort((left, right) => right.version.localeCompare(left.version, undefined, { numeric: true }))[0].version,
    installed: 0,
    waitingForSeat: 0,
    inProgress: 0,
    failed: 0,
    paused: live.every((rollout) => rollout.state === 'paused')
  };
  for (const status of latestByDevice.values()) {
    if (INSTALLED.has(status.status)) summary.installed++;
    else if (FAILED.has(status.status)) summary.failed++;
    else if (WAITING_FOR_SEAT.has(status.status)) summary.waitingForSeat++;
    else summary.inProgress++;
  }
  return summary;
}

export function canRestartNow(status: DeviceUpdateStatusSnapshotDto | null): boolean {
  return status !== null && RESTARTABLE_STATUSES.has(status.status);
}

// Сообщение от службы обновления пишется для инженера и может нести ссылку на артефакт, хеш или
// имя пакета. Клубу это не нужно и знать не положено — такие строки заменяем нейтральной.
export function safeUpdateMessage(message: string | undefined | null): string | null {
  if (!message) return null;
  return /(https?:\/\/|sha-?256|signature|artifact|\.msi)/i.test(message) ? null : message;
}

// Обновление не встало. Служба пишет причину по-английски и для инженера: клубу показывается своя
// фраза, а её текст — только в подробностях для поддержки.
export function isUpdateFailure(status: DeviceUpdateStatusSnapshotDto | null): boolean {
  return status !== null && FAILED.has(status.status);
}

const STATUS_LABELS: Record<string, MessageKey> = {
  'not-started': 'op.network.updates.status.notStarted',
  downloading: 'op.network.updates.status.downloading',
  superseded: 'op.network.updates.status.superseded',
  'health-checking': 'op.network.updates.status.healthChecking',
  'rollback-required': 'op.network.updates.status.rollbackRequired',
  'rollback-started': 'op.network.updates.status.rollbackStarted',
  'rolled-back': 'op.network.updates.status.rolledBack',
  offered: 'op.network.updates.status.offered',
  downloaded: 'op.network.updates.status.downloaded',
  deferred: 'op.network.updates.status.deferred',
  'ready-to-install': 'op.network.updates.status.readyToInstall',
  'awaiting-app-exit': 'op.network.updates.status.awaitingAppExit',
  installing: 'op.network.updates.status.installing',
  installed: 'op.network.updates.status.installed',
  'pending-restart': 'op.network.updates.status.pendingRestart',
  failed: 'op.network.updates.status.failed'
};

export function updateStatusLabelKey(status: string): MessageKey | null {
  return STATUS_LABELS[status] ?? null;
}

export function updateStatusTone(status: string): string {
  if (FAILED.has(status)) return 'ui-chip--danger';
  if (INSTALLED.has(status)) return 'ui-chip--ok';
  return 'ui-chip--attention';
}

// Окно обслуживания хранится как время с секундами («02:00:00»), а <input type="time"> работает с
// «02:00». Пустая строка означает «поле ещё не заполнено», а не полночь.
export function toTimeInput(value: string | undefined | null): string {
  return value ? value.slice(0, 5) : '';
}

export function toTimeRequest(value: string): string {
  return `${value}:00`;
}

// Окно с совпадающими краями сервер отвергает (нулевая длительность), поэтому не даём его отправить.
export function isWindowValid(start: string, end: string): boolean {
  return start !== '' && end !== '' && start !== end;
}
