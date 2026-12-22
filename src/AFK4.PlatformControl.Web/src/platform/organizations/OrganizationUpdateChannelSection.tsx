import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, Field, useToast } from '@afk4/ui/react';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import type { OrganizationDetail } from '@/api/types';
import { UPDATE_CHANNELS } from '@/platform/updates/updatesModel';

type Client = Pick<OrganizationsApi, 'updateUpdateChannel'>;

interface Props {
  client: Client;
  organization: OrganizationDetail;
  onUpdated: (next: OrganizationDetail) => void;
}

const FOLLOW_INSTALL = '';

export function OrganizationUpdateChannelSection({ client, organization, onUpdated }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  // Пустой канал: клуб идёт по каналу, с которым ставили его ПК. Свой канал главнее него.
  const currentChannel = organization.updateChannel ?? FOLLOW_INSTALL;
  const [channel, setChannel] = useState<string>(currentChannel);
  const [pinnedClientVersion, setPinnedClientVersion] = useState(organization.pinnedClientVersion ?? '');
  const [pending, setPending] = useState(false);

  const dirty = channel !== currentChannel || pinnedClientVersion.trim() !== (organization.pinnedClientVersion ?? '');

  async function submit() {
    setPending(true);
    try {
      const next = await client.updateUpdateChannel(organization.organizationId, {
        channel: channel === FOLLOW_INSTALL ? null : channel,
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
        <Field label={t('platform.organization.updateChannelForm.channel')}>
          <Select
            value={channel}
            onChange={setChannel}
            options={[
              { value: FOLLOW_INSTALL, label: t('platform.organization.updateChannelForm.followInstall') },
              ...UPDATE_CHANNELS.map(option => ({ value: option.name, label: t(option.labelKey) }))
            ]}
          />
        </Field>
        <Field label={t('platform.organization.updateChannelForm.pinnedVersion')}>
          <Input aria-label={t('platform.organization.updateChannelForm.pinnedVersion')} value={pinnedClientVersion} onChange={e => setPinnedClientVersion(e.target.value)} />
          <span className="mgmt-drawer-hint">{t('platform.organization.updateChannelForm.pinnedVersionHint')}</span>
        </Field>
        <div>
          <Button disabled={pending || !dirty} onClick={() => void submit()}>{t('platform.organization.updateChannelForm.apply')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
