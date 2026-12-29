import { useUnsavedFlag } from '../../unsavedChanges';
import { useState } from 'react';
import { useI18n } from '@afk4/i18n';
import type { ClubPlanDevicesDto } from '@afk4/contracts';
import { projectOperatorError } from '../../apiErrors';
import { Button, useLoadable } from '@afk4/ui/react';

export interface FreePlanDevicesClient {
  getDevices(signal?: AbortSignal): Promise<ClubPlanDevicesDto>;
  setDevices(deviceIds: string[]): Promise<ClubPlanDevicesDto>;
}

/**
 * ПК сверх предела бесплатного тарифа (спека тарифов клуба, §5a): новые сессии идут только на
 * десяти, остальные — «вне тарифа». Какие десять — решает владелец; пока не решил, работают
 * подключённые раньше. Выбор сохраняется только после ответа сервера.
 */
export function FreePlanDevices({
  client,
  canManage,
  onChanged
}: {
  client: FreePlanDevicesClient;
  canManage: boolean;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const loaded = useLoadable((signal) => client.getDevices(signal), [client]);
  const error = saveError ?? (loaded.status === 'error' ? t('op.network.plan.outside.loadFailed') : null);
  const devices = loaded.status === 'ready' ? loaded.data : null;
  // Отмеченное, но не сохранённое: уход со страницы спросит.
  useUnsavedFlag(chosen !== null && devices !== null && (chosen.size !== devices.devices.filter((device) => device.works).length
    || devices.devices.some((device) => device.works !== chosen.has(device.deviceId))));

  if (devices === null || devices.limit === null || devices.limit === undefined) {
    return error ? <p className="ui-inline-error" role="alert">{error}</p> : null;
  }

  const limit = devices.limit;
  const works = devices.devices.filter((device) => device.works).length;
  const editing = chosen !== null;
  const start = () => setChosen(new Set(devices.devices.filter((device) => device.works).map((device) => device.deviceId)));
  const toggle = (deviceId: string) => setChosen((current) => {
    if (current === null) return current;
    const next = new Set(current);
    if (next.has(deviceId)) next.delete(deviceId);
    else if (next.size < limit) next.add(deviceId);
    return next;
  });
  const save = async () => {
    if (chosen === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      loaded.apply(await client.setDevices([...chosen]));
      setChosen(null);
      onChanged();
    } catch (failure) {
      setSaveError(projectOperatorError(failure, t).detail);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="network-plan-outside">
      <strong>{t('op.network.plan.outside.title', { works, devices: devices.devices.length })}</strong>
      <p>{t('op.network.plan.outside.lead', { limit })}</p>
      <ul className="network-plan-outside-list">
        {devices.devices.map((device) => {
          const on = editing ? chosen.has(device.deviceId) : device.works;
          return (
            <li key={device.deviceId} className={on ? 'is-on' : undefined}>
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!editing || saving || (!on && chosen !== null && chosen.size >= limit)}
                  onChange={() => toggle(device.deviceId)}
                />
                <span className="network-plan-outside-name">{device.name}</span>
                <span className="network-plan-outside-hall">{device.branchName}</span>
                {!editing && !device.works ? <span className="network-plan-outside-tag">{t('op.floor.outsidePlan')}</span> : null}
              </label>
            </li>
          );
        })}
      </ul>
      {canManage ? (
        <div className="network-plan-actions">
          {editing ? (
            <>
              <Button variant="primary" disabled={saving} onClick={() => void save()}>
                {t('op.network.plan.outside.save', { chosen: chosen.size, limit })}
              </Button>
              <Button disabled={saving} onClick={() => setChosen(null)}>{t('common.cancel')}</Button>
            </>
          ) : (
            <Button onClick={start}>{t('op.network.plan.outside.choose')}</Button>
          )}
        </div>
      ) : null}
      {error && <p className="ui-inline-error" role="alert">{error}</p>}
    </div>
  );
}
