import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@afk4/ui/react';
import { useToast } from '@/components/ui/toast';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import { UpdateChannelNames } from '@afk4/contracts';
import type { OrganizationDetail } from '@/api/types';
import { UPDATE_CHANNELS } from '@/platform/updates/updatesModel';

type Client = Pick<OrganizationsApi, 'updateUpdateChannel'>;

interface Props {
  client: Client;
  organization: OrganizationDetail;
  onUpdated: (next: OrganizationDetail) => void;
}

export function OrganizationUpdateChannelSection({ client, organization, onUpdated }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  // Сервер всегда присылает канал; необязательным его делает только генератор контрактов (у поля есть значение по умолчанию).
  const currentChannel = organization.updateChannel ?? UpdateChannelNames.Stable;
  const [channel, setChannel] = useState<string>(currentChannel);
  const [pinnedClientVersion, setPinnedClientVersion] = useState(organization.pinnedClientVersion ?? '');
  const [pending, setPending] = useState(false);

  const dirty = channel !== currentChannel || pinnedClientVersion.trim() !== (organization.pinnedClientVersion ?? '');

  async function submit() {
    setPending(true);
    try {
      const next = await client.updateUpdateChannel(organization.organizationId, {
        channel,
        pinnedClientVersion: pinnedClientVersion.trim() === '' ? null : pinnedClientVersion.trim()
      });
      onUpdated(next);
      toast.success(t('platform.organization.updateChannelForm.updated'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>{t('platform.organization.updateChannelForm.title')}</CardTitle></CardHeader>
      <CardContent>
        <label className="ui-field">
          <span>{t('platform.organization.updateChannelForm.channel')}</span>
          <Select
            value={channel}
            onChange={setChannel}
            options={UPDATE_CHANNELS.map(option => ({ value: option.name, label: t(option.labelKey) }))}
          />
        </label>
        <label className="ui-field">
          <span>{t('platform.organization.updateChannelForm.pinnedVersion')}</span>
          <Input aria-label={t('platform.organization.updateChannelForm.pinnedVersion')} value={pinnedClientVersion} onChange={e => setPinnedClientVersion(e.target.value)} />
          <span className="mgmt-drawer-hint">{t('platform.organization.updateChannelForm.pinnedVersionHint')}</span>
        </label>
        <div>
          <Button disabled={pending || !dirty} onClick={() => void submit()}>{t('platform.organization.updateChannelForm.apply')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
