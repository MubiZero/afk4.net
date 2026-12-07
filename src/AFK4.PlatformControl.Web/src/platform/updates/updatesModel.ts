import { UpdateChannelNames, UpdateComponentNames, type UpdateChannelName, type UpdateComponentName } from '@afk4/contracts';
import type { MessageKey } from '@/i18n/messages';

/**
 * Из чего состоит парк, который платформа обновляет.
 *
 * Имена приходят с сервера и уходят на сервер как есть: он принимает ровно эти три и отвечает
 * отказом на любое другое. Форма регистрации пакета когда-то предлагала свои собственные
 * («organization_admin», «operator_app») — сервер отвергал каждую попытку, а список пакетов
 * печатал сырое «organization-admin» вместо названия. Теперь список — сгенерированный словарь
 * сервера, а подпись к каждому имени требует тип: новое имя без подписи не соберётся.
 */
const COMPONENT_LABELS: Record<UpdateComponentName, MessageKey> = {
  [UpdateComponentNames.OrganizationAdmin]: 'op.helper.update.component.organizationAdmin',
  [UpdateComponentNames.AgentService]: 'op.helper.update.component.agentService',
  [UpdateComponentNames.PlayerShell]: 'op.helper.update.component.playerShell'
};

export const UPDATE_COMPONENTS: readonly { readonly name: UpdateComponentName; readonly labelKey: MessageKey }[] =
  Object.values(UpdateComponentNames).map(name => ({ name, labelKey: COMPONENT_LABELS[name] }));

export function componentLabelKey(name: string): MessageKey {
  return UPDATE_COMPONENTS.find(component => component.name === name)?.labelKey
    ?? 'op.helper.update.component.fallback';
}

/**
 * Каналы, по которым сборка доходит до клубов.
 *
 * Тот же перечень сервер проверяет и при регистрации пакета, и при закреплении канала за
 * клиентом. Карточка клиента предлагала «canary» — сервер такого канала не знает и отвечал
 * отказом; «internal», который он знает, не предлагалась нигде.
 */
const CHANNEL_LABELS: Record<UpdateChannelName, MessageKey> = {
  [UpdateChannelNames.Stable]: 'op.helper.update.channel.stable',
  [UpdateChannelNames.Beta]: 'op.helper.update.channel.beta',
  [UpdateChannelNames.Internal]: 'op.helper.update.channel.internal'
};

export const UPDATE_CHANNELS: readonly { readonly name: UpdateChannelName; readonly labelKey: MessageKey }[] =
  Object.values(UpdateChannelNames).map(name => ({ name, labelKey: CHANNEL_LABELS[name] }));

export function channelLabelKey(name: string): MessageKey {
  return UPDATE_CHANNELS.find(channel => channel.name === name)?.labelKey
    ?? 'op.helper.update.channel.fallback';
}
