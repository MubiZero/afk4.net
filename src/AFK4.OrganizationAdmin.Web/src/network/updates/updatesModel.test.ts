import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canRestartNow,
  findAdminRollout,
  isWindowValid,
  summarizePcUpdates,
  latestDeviceStatus,
  safeUpdateMessage,
  isUpdateFailure,
  updateStatusLabelKey,
  toTimeInput,
  toTimeRequest,
  updateStatusTone
} from './updatesModel';
import type { DeviceUpdateStatusSnapshotDto, UpdateRolloutStatusDto } from '../../api/clients/updates';

function rollout(component: string, statuses: Partial<DeviceUpdateStatusSnapshotDto>[] = []): UpdateRolloutStatusDto {
  return {
    updateRolloutId: `rollout-${component}`,
    organizationId: 'org',
    branchId: 'branch',
    updatePackageId: 'package',
    component,
    version: '1.0.0',
    channel: 'stable',
    state: 'active',
    targetKind: 'branch',
    targetDeviceIds: [],
    batchPercent: 100,
    createdAtUtc: '2026-08-01T00:00:00Z',
    completedAtUtc: null,
    startsAtUtc: '2026-08-01T00:00:00Z',
    deviceStatuses: statuses.map((status, index) => ({
      deviceId: `device-${index}`,
      updateRolloutId: `rollout-${component}`,
      updatePackageId: 'package',
      component,
      installedVersion: '0.9.0',
      targetVersion: '1.0.0',
      status: 'offered',
      message: '',
      updatedAtUtc: '2026-08-01T00:00:00Z',
      ...status
    }))
  };
}

describe('updatesModel', () => {
  it('берёт раскатку приложения администратора, а не первую попавшуюся', () => {
    const found = findAdminRollout([rollout('player-shell'), rollout('organization-admin'), rollout('agent')]);
    expect(found?.component).toBe('organization-admin');
  });

  it('без раскатки администратора возвращает null, а не чужой компонент', () => {
    expect(findAdminRollout([rollout('player-shell')])).toBeNull();
  });

  it('из снимков устройств берёт самый свежий', () => {
    const status = latestDeviceStatus(rollout('organization-admin', [
      { updatedAtUtc: '2026-08-01T00:00:00Z', installedVersion: 'старая' },
      { updatedAtUtc: '2026-08-09T00:00:00Z', installedVersion: 'свежая' }
    ]));
    expect(status?.installedVersion).toBe('свежая');
  });

  it('перезапуск предлагает только когда пакет ждёт установки', () => {
    const ready = latestDeviceStatus(rollout('organization-admin', [{ status: 'downloaded' }]));
    const installing = latestDeviceStatus(rollout('organization-admin', [{ status: 'installing' }]));
    const done = latestDeviceStatus(rollout('organization-admin', [{ status: 'installed' }]));

    expect(canRestartNow(ready)).toBe(true);
    expect(canRestartNow(installing)).toBe(false);
    expect(canRestartNow(done)).toBe(false);
    expect(canRestartNow(null)).toBe(false);
  });

  // Служебное сообщение может нести ссылку, хеш или имя пакета — клубу это показывать незачем.
  it('прячет технические сообщения и оставляет человеческие', () => {
    expect(safeUpdateMessage('Пакет загружен')).toBe('Пакет загружен');
    expect(safeUpdateMessage('download from https://cdn.example/pkg.msi')).toBeNull();
    expect(safeUpdateMessage('sha256 mismatch')).toBeNull();
    expect(safeUpdateMessage('signature check failed')).toBeNull();
    expect(safeUpdateMessage('')).toBeNull();
    expect(safeUpdateMessage(null)).toBeNull();
  });

  it('переводит время между полем и запросом', () => {
    expect(toTimeInput('03:00:00')).toBe('03:00');
    expect(toTimeInput(null)).toBe('');
    expect(toTimeRequest('03:00')).toBe('03:00:00');
  });

  it('окно нулевой длины считает недопустимым', () => {
    expect(isWindowValid('02:00', '05:00')).toBe(true);
    expect(isWindowValid('02:00', '02:00')).toBe(false);
    expect(isWindowValid('', '05:00')).toBe(false);
  });

  it('провал установки помечает тревожным тоном, успех — спокойным', () => {
    expect(updateStatusTone('failed')).toBe('ui-chip--danger');
    expect(updateStatusTone('installed')).toBe('ui-chip--ok');
    expect(updateStatusTone('downloaded')).toBe('ui-chip--attention');
  });
});

describe('summarizePcUpdates', () => {
  const pcRollout = (component: string, state: string, statuses: Array<[string, string, string]>) => ({
    updateRolloutId: `r-${component}`, organizationId: 'org-1', branchId: 'branch-1', updatePackageId: `p-${component}`,
    component, version: '0.1.400', channel: 'internal', state, targetKind: 'all', targetDeviceIds: [], batchPercent: 100,
    createdAtUtc: '2026-12-20T00:00:00Z', completedAtUtc: null, startsAtUtc: '2026-12-20T00:00:00Z',
    deviceStatuses: statuses.map(([deviceId, status, updatedAtUtc]) => ({
      deviceId, updateRolloutId: `r-${component}`, updatePackageId: `p-${component}`, component,
      installedVersion: '0.1.399', targetVersion: '0.1.400', status, message: '', updatedAtUtc
    }))
  });

  // ПК считается один раз, по худшему: сбой оболочки важнее успешного агента.
  it('counts each PC once and lets a failure win over another component\'s success', () => {
    const summary = summarizePcUpdates([
      pcRollout('agent-service', 'active', [['pc-1', 'installed', '2026-12-20T10:00:00Z'], ['pc-2', 'deferred', '2026-12-20T10:00:00Z']]),
      pcRollout('player-shell', 'active', [['pc-1', 'failed', '2026-12-20T09:00:00Z'], ['pc-3', 'installed', '2026-12-20T10:00:00Z']])
    ] as never);

    expect(summary).toEqual({ version: '0.1.400', installed: 1, waitingForSeat: 1, inProgress: 0, failed: 1, paused: false });
  });

  it('ignores finished deliveries', () => {
    expect(summarizePcUpdates([pcRollout('agent-service', 'completed', [['pc-1', 'installed', '2026-12-20T10:00:00Z']])] as never)).toBeNull();
  });
});

describe('findAdminRollout', () => {
  // Старая законченная раздача не должна заслонять идущую.
  it('prefers a live delivery over a newer finished one', () => {
    const finished = { component: 'organization-admin', state: 'cancelled', updateRolloutId: 'old' };
    const live = { component: 'organization-admin', state: 'active', updateRolloutId: 'live' };
    expect(findAdminRollout([finished, live] as never)?.updateRolloutId).toBe('live');
  });
});

// Служба присылает статус кодом: без подписи клуб увидел бы «rollback-required».
describe('update statuses', () => {
  it('names every status of the contract in words', () => {
    const contract = readFileSync(join(import.meta.dir, '../../../../AFK4.Shared.Contracts/Updates/UpdateStatusNames.cs'), 'utf8');
    const statuses = [...contract.matchAll(/const string \w+\s*=\s*"([^"]+)"/g)].map((match) => match[1]);
    expect(statuses.length).toBeGreaterThan(10);
    expect(statuses.filter((status) => updateStatusLabelKey(status) === null)).toEqual([]);
  });

  it('treats a rollback as a failed update', () => {
    for (const status of ['failed', 'rolled-back', 'rollback-required']) {
      expect(isUpdateFailure({ status } as DeviceUpdateStatusSnapshotDto)).toBe(true);
    }
    expect(isUpdateFailure({ status: 'installed' } as DeviceUpdateStatusSnapshotDto)).toBe(false);
  });
});
