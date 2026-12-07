import { cloneElement, useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import type { UpdatesApi } from '@/api/platformClients/updates';
import type { PlatformUpdatePackage, PlatformUpdateRollout } from '@/api/types';
import { Page } from '@/components/layout/Page';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowActions, Select, type RowAction } from '@afk4/ui/react';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonTable } from '@/components/ui/skeletons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';
import type { MessageKey } from '@/i18n/messages';
import { useLoadable } from '../useLoadable';
import { UPDATE_CHANNELS, UPDATE_COMPONENTS, channelLabelKey, componentLabelKey } from './updatesModel';

export type UpdatesClient = Pick<UpdatesApi, 'listPackages' | 'registerPackage' | 'changePackageState' | 'listRollouts' | 'createRollout' | 'changeRolloutState'>;
type OrganizationsClient = Pick<OrganizationsApi, 'listOrganizations'>;

// Раздел «Обновления»: сборка публикуется — и её получают ВСЕ клубы.
//
// Поэтапные выкатки с процентом партии и ручным выбором целей убраны из интерфейса сознательно:
// на нынешнем масштабе церемония дороже пользы, а разные версии у разных клубов — это лишний
// источник расхождений в поддержке. Механизм выкаток при этом жив: публикация создаёт выкатку
// на все организации сразу (100%), поэтому тревога «обновление не установилось» продолжает
// считаться по реальным отчётам устройств. Точечный рычаг остался один — закрепить версию
// конкретному клиенту в его карточке, когда у него что-то сломалось.
export function UpdatesScreen({ client, organizationsClient, canManagePackages, canManageRollouts }: {
  client: UpdatesClient;
  organizationsClient: OrganizationsClient;
  /// Раздел открыт по праву на просмотр, а регистрацию сервер спрашивает по праву на пакеты. Без
  /// него кнопки нет: единственным ответом на неё был бы отказ.
  /// Зарегистрировать, проверить и отозвать пакет сервер даёт по праву на пакеты.
  canManagePackages: boolean;
  /// Опубликовать (создать раскатку), приостановить, возобновить и откатить — по праву на раскатки.
  /// Раньше эти кнопки видел каждый, кто открыл раздел, и ответом на нажатие был отказ.
  canManageRollouts: boolean;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  // Каталог пакетов и раскатки грузятся порознь: отказ раскаток не стирает каталог, а повтор
  // перезапрашивает только то, что не пришло.
  const packagesState = useLoadable(() => client.listPackages());
  const rolloutsState = useLoadable(() => client.listRollouts());
  const [packageFormOpen, setPackageFormOpen] = useState(false);
  const [stateTarget, setStateTarget] = useState<{ id: string; state: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<PlatformUpdatePackage | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [rolloutAction, setRolloutAction] = useState<RolloutAction | null>(null);
  const [changingRollout, setChangingRollout] = useState(false);

  // После собственного действия перечитываем оба списка: публикация и смена состояния трогают
  // и пакет, и его раскатку.
  function reload() {
    packagesState.retry();
    rolloutsState.retry();
  }
  // Скелетон на весь экран — только пока раскатки не ответили ни разу. Повтор после их отказа
  // идёт поверх уже показанного каталога и не должен его стирать.
  const rolloutsAnswered = useRef(false);
  if (rolloutsState.status !== 'loading') rolloutsAnswered.current = true;

  async function publish(target: PlatformUpdatePackage) {
    setPublishing(true);
    try {
      const organizations = await organizationsClient.listOrganizations();
      if (organizations.length === 0) {
        toast.error(t('platform.updates.publish.noOrganizations'));
        return;
      }
      await client.createRollout({
        updatePackageId: target.updatePackageId,
        channel: target.channel,
        targetKind: 'organization',
        organizationIds: organizations.map(organization => organization.organizationId),
        branchIds: [],
        deviceIds: [],
        batchPercent: 100,
        startsAtUtc: new Date().toISOString(),
        reason: t('platform.updates.publish.reason', { version: target.version })
      });
      setPublishTarget(null);
      reload();
      toast.success(t('platform.updates.publish.done'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setPublishing(false);
    }
  }

  async function changeRolloutState(action: RolloutAction, reason: string) {
    setChangingRollout(true);
    try {
      await client.changeRolloutState(action.rollout.updateRolloutId, action.next, reason);
      setRolloutAction(null);
      reload();
      toast.success(t('platform.updates.rollout.changed'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setChangingRollout(false);
    }
  }

  if (packagesState.status === 'error') {
    return (
      <Page title={t('nav.platform.updates')}>
        <ErrorState
          message={packagesState.message}
          retryLabel={packagesState.canRetry ? t('common.retry') : undefined}
          onRetry={packagesState.canRetry ? packagesState.retry : undefined}
        />
      </Page>
    );
  }
  // Шапка экрана — описание и кнопка по праву — известна до ответа и стоит так же, как встанет.
  const pageHead = {
    title: t('nav.platform.updates'),
    actions: canManagePackages ? <Button onClick={() => setPackageFormOpen(true)}>{t('platform.updates.packages.register')}</Button> : undefined
  };
  if (packagesState.status === 'loading' || (rolloutsState.status === 'loading' && !rolloutsAnswered.current)) {
    return <Page {...pageHead}><DeferredSkeleton><SkeletonTable columns={6} /></DeferredSkeleton></Page>;
  }
  const packages = packagesState.data;
  // Без раскаток экран не знает, опубликована ли сборка: «Опубликовать» и рычаги раскатки
  // прячутся, пока они не загрузятся, — иначе он предложил бы выложить сборку второй раз.
  const rolloutsKnown = rolloutsState.status === 'ready';

  // Список выкаток приходит от новых к старым, поэтому первая найденная для пакета — последняя.
  const rolloutByPackageId = new Map<string, PlatformUpdateRollout>();
  for (const rollout of rolloutsKnown ? rolloutsState.data : []) {
    if (!rolloutByPackageId.has(rollout.updatePackageId)) rolloutByPackageId.set(rollout.updatePackageId, rollout);
  }

  return (
    <Page {...pageHead}>
      {rolloutsState.status === 'error' ? (
        <ErrorState
          title={t('platform.updates.rollouts.error.load')}
          message={rolloutsState.message}
          retryLabel={rolloutsState.canRetry ? t('common.retry') : undefined}
          onRetry={rolloutsState.canRetry ? rolloutsState.retry : undefined}
        />
      ) : null}
      {/* Повторная загрузка раскаток после отказа ничего не рисует над таблицей: готовые раскатки
          сами тоже ничего здесь не рисуют (они — значки в строках), и заглушка на месте пустоты
          только сдвинула бы таблицу вниз и обратно. */}
      {packages.length === 0 ? (
        <EmptyState
          message={t('platform.updates.packages.empty')}
          next={canManagePackages
            ? { label: t('platform.updates.packages.registerFirst'), onClick: () => setPackageFormOpen(true) }
            : { noPermission: t('state.empty.noPermission', { permission: t('platform.permission.updates.packages.manage') }) }}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('platform.updates.col.component')}</TableHead>
              <TableHead>{t('platform.updates.col.version')}</TableHead>
              <TableHead>{t('platform.updates.col.channel')}</TableHead>
              <TableHead>{t('platform.updates.col.state')}</TableHead>
              <TableHead>{t('platform.updates.col.created')}</TableHead>
              <TableHead>{t('platform.updates.col.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {packages.map(row => (
              <TableRow key={row.updatePackageId}>
                <TableCell>{t(componentLabelKey(row.component))}</TableCell>
                <TableCell className="ui-num">{row.version}</TableCell>
                <TableCell>{t(channelLabelKey(row.channel))}</TableCell>
                <TableCell>
                  <StateBadge state={row.state} />
                  <RolloutBadge rollout={rolloutByPackageId.get(row.updatePackageId)} />
                </TableCell>
                <TableCell>{formatDate(row.createdAtUtc)}</TableCell>
                <TableCell>
                  <PackageRowActions
                    row={row}
                    rollout={rolloutByPackageId.get(row.updatePackageId)}
                    rolloutsKnown={rolloutsKnown}
                    canManagePackages={canManagePackages}
                    canManageRollouts={canManageRollouts}
                    onValidate={() => setStateTarget({ id: row.updatePackageId, state: 'validated' })}
                    onRetire={() => setStateTarget({ id: row.updatePackageId, state: 'retired' })}
                    onPublish={() => setPublishTarget(row)}
                    onRollout={setRolloutAction}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <PackageDialog open={packageFormOpen} onOpenChange={setPackageFormOpen} client={client} onSaved={reload} />
      <StateDialog target={stateTarget} onOpenChange={open => { if (!open) setStateTarget(null); }} client={client} onSaved={reload} />

      <Dialog
        open={publishTarget !== null}
        title={t('platform.updates.publish.title')}
        description={publishTarget !== null ? t('platform.updates.publish.description', { component: t(componentLabelKey(publishTarget.component)), version: publishTarget.version }) : undefined}
        onClose={() => setPublishTarget(null)}
        footer={
          <>
            <Button variant="outline" disabled={publishing} onClick={() => setPublishTarget(null)}>{t('common.cancel')}</Button>
            <Button disabled={publishing} onClick={() => { if (publishTarget !== null) void publish(publishTarget); }}>
              {publishing ? t('common.saving') : t('platform.updates.publish.action')}
            </Button>
          </>
        }
      />

      <ConfirmDialog
        open={rolloutAction !== null}
        title={rolloutAction === null ? '' : t(ROLLOUT_ACTION_COPY[rolloutAction.next].title)}
        description={rolloutAction === null ? undefined : t(ROLLOUT_ACTION_COPY[rolloutAction.next].body)}
        confirmLabel={rolloutAction === null ? '' : t(ROLLOUT_ACTION_COPY[rolloutAction.next].confirm)}
        cancelLabel={t('common.cancel')}
        reasonLabel={t('platform.updates.rollout.reasonLabel')}
        destructive={rolloutAction?.next !== 'active'}
        pending={changingRollout}
        onConfirm={reason => { if (rolloutAction !== null) void changeRolloutState(rolloutAction, reason); }}
        onOpenChange={open => { if (!open) setRolloutAction(null); }}
      />
    </Page>
  );
}

// Три состояния, в которые раскатку переводит человек. Остальные значения сервера — итоговые
// (раскатана, откачена, отменена) и меняются не отсюда.
type RolloutNextState = 'paused' | 'active' | 'rollback-requested';

interface RolloutAction {
  rollout: PlatformUpdateRollout;
  next: RolloutNextState;
}

const ROLLOUT_ACTION_COPY: Record<RolloutNextState, { title: MessageKey; body: MessageKey; confirm: MessageKey }> = {
  paused: {
    title: 'platform.updates.rollout.pause.title',
    body: 'platform.updates.rollout.pause.body',
    confirm: 'platform.updates.rollout.pause.confirm'
  },
  active: {
    title: 'platform.updates.rollout.resume.title',
    body: 'platform.updates.rollout.resume.body',
    confirm: 'platform.updates.rollout.resume.confirm'
  },
  'rollback-requested': {
    title: 'platform.updates.rollout.rollback.title',
    body: 'platform.updates.rollout.rollback.body',
    confirm: 'platform.updates.rollout.rollback.confirm'
  }
};

const ROLLOUT_STATE_LABEL: Record<string, MessageKey> = {
  active: 'platform.updates.rollout.state.active',
  paused: 'platform.updates.rollout.state.paused',
  'rollback-requested': 'platform.updates.rollout.state.rollbackRequested',
  'rolled-back': 'platform.updates.rollout.state.rolledBack',
  completed: 'platform.updates.rollout.state.completed',
  cancelled: 'platform.updates.rollout.state.cancelled'
};

function RolloutBadge({ rollout }: { rollout: PlatformUpdateRollout | undefined }) {
  const { t } = useI18n();
  if (rollout === undefined) return null;
  const label = ROLLOUT_STATE_LABEL[rollout.state];
  // Незнакомое состояние показывается как есть: выдумать ему подпись нельзя, а промолчать —
  // значит спрятать выкатку, которая существует.
  if (label === undefined) return <Badge variant="outline">{rollout.state}</Badge>;
  const variant: BadgeVariant = rollout.state === 'active' ? 'success'
    : rollout.state === 'completed' ? 'success'
    : rollout.state === 'paused' || rollout.state === 'rollback-requested' ? 'warning'
    : 'outline';
  return <Badge variant={variant}>{t(label)}</Badge>;
}

// Строка пакета — одна кнопка следующего шага по жизни сборки (проверить → опубликовать →
// остановить или возобновить раздачу) и «⋯» для необратимого: откат и снятие пакета. Раньше их
// было до четырёх в ряд, откат — красной кнопкой рядом с «Остановить».
function PackageRowActions({ row, rollout, rolloutsKnown, canManagePackages, canManageRollouts, onValidate, onRetire, onPublish, onRollout }: {
  row: PlatformUpdatePackage;
  rollout: PlatformUpdateRollout | undefined;
  rolloutsKnown: boolean;
  canManagePackages: boolean;
  canManageRollouts: boolean;
  onValidate: () => void;
  onRetire: () => void;
  onPublish: () => void;
  onRollout: (action: RolloutAction) => void;
}) {
  const { t } = useI18n();
  // Раздана, откачена, отменена — итог; сервер их менять не даст, и кнопка обещала бы неправду.
  const liveRollout = canManageRollouts && rollout !== undefined && (rollout.state === 'active' || rollout.state === 'paused') ? rollout : undefined;
  const primary = canManagePackages && row.state === 'registered'
    ? <Button size="sm" variant="outline" onClick={onValidate}>{t('platform.updates.package.validate')}</Button>
    : canManageRollouts && rolloutsKnown && row.state === 'validated' && rollout === undefined
      ? <Button size="sm" variant="outline" onClick={onPublish}>{t('platform.updates.publish.action')}</Button>
      : liveRollout !== undefined
        ? liveRollout.state === 'active'
          ? <Button size="sm" variant="outline" onClick={() => onRollout({ rollout: liveRollout, next: 'paused' })}>{t('platform.updates.rollout.pause')}</Button>
          : <Button size="sm" variant="outline" onClick={() => onRollout({ rollout: liveRollout, next: 'active' })}>{t('platform.updates.rollout.resume')}</Button>
        : null;
  const menu: RowAction[] = [
    ...(liveRollout !== undefined ? [{ id: 'rollback', label: t('platform.updates.rollout.rollback'), danger: true, onSelect: () => onRollout({ rollout: liveRollout, next: 'rollback-requested' }) }] : []),
    ...(canManagePackages && row.state === 'validated' ? [{ id: 'retire', label: t('platform.updates.package.retire'), danger: true, onSelect: onRetire }] : [])
  ];
  return (
    <span className="pc-cell-actions">
      {primary}
      <RowActions label={t('platform.row.more', { name: `${t(componentLabelKey(row.component))} ${row.version}` })} actions={menu} />
    </span>
  );
}

function PackageDialog({ open, onOpenChange, client, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: UpdatesClient;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [component, setComponent] = useState<string>(UPDATE_COMPONENTS[0]!.name);
  const [channel, setChannel] = useState<string>(UPDATE_CHANNELS[0]!.name);

  // Форма каждый раз открывается с первых значений списков, как открывалась с defaultValue.
  useEffect(() => {
    if (!open) return;
    setComponent(UPDATE_COMPONENTS[0]!.name);
    setChannel(UPDATE_CHANNELS[0]!.name);
  }, [open]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await client.registerPackage({
        component,
        version: value(data, 'version'),
        channel,
        artifactUri: value(data, 'artifactUri'),
        sha256: value(data, 'sha256'),
        signature: value(data, 'signature'),
        signatureAlgorithm: 'ecdsa-p256-sha256-ieee-p1363',
        sizeBytes: Number(value(data, 'sizeBytes')),
        releaseNotes: value(data, 'releaseNotes')
      });
      onOpenChange(false);
      onSaved();
      toast.success(t('platform.updates.package.registered'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={t('platform.updates.packages.register')} description={t('platform.updates.packages.formHint')} onClose={() => onOpenChange(false)}>
      <form className="mgmt-form" onSubmit={submit}>
        <div className="mgmt-form-grid">
          <NativeField label={t('platform.updates.field.component')} name="component">
            <Select
              value={component}
              onChange={setComponent}
              options={UPDATE_COMPONENTS.map(option => ({ value: option.name, label: t(option.labelKey) }))}
            />
          </NativeField>
          <NativeField label={t('platform.updates.field.channel')} name="channel">
            <Select
              value={channel}
              onChange={setChannel}
              options={UPDATE_CHANNELS.map(option => ({ value: option.name, label: t(option.labelKey) }))}
            />
          </NativeField>
          <NativeField label={t('platform.updates.field.version')} name="version"><Input name="version" required /></NativeField>
          <NativeField label={t('platform.updates.field.size')} name="sizeBytes"><Input name="sizeBytes" type="number" min="1" required /></NativeField>
        </div>
        <NativeField label={t('platform.updates.field.artifact')} name="artifactUri"><Input name="artifactUri" type="url" required /></NativeField>
        <NativeField label={t('platform.updates.field.sha256')} name="sha256"><Input name="sha256" minLength={64} maxLength={64} required /></NativeField>
        <NativeField label={t('platform.updates.field.signature')} name="signature"><Textarea name="signature" required /></NativeField>
        <NativeField label={t('platform.updates.field.notes')} name="releaseNotes"><Textarea name="releaseNotes" required /></NativeField>
        <div className="mgmt-form-actions">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={busy}>{busy ? t('common.saving') : t('platform.updates.packages.register')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function StateDialog({ target, onOpenChange, client, onSaved }: {
  target: { id: string; state: string } | null;
  onOpenChange: (open: boolean) => void;
  client: UpdatesClient;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (target === null) return;
    setBusy(true);
    try {
      await client.changePackageState(target.id, target.state, reason);
      onOpenChange(false);
      setReason('');
      onSaved();
      toast.success(t('platform.updates.state.changed'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={target !== null}
      title={target?.state === 'validated' ? t('platform.updates.package.validate') : t('platform.updates.state.change')}
      description={t('platform.updates.state.reasonHint')}
      onClose={() => onOpenChange(false)}
    >
      <form className="mgmt-form" onSubmit={submit}>
        <NativeField label={t('platform.updates.field.reason')} name="reason">
          <Textarea aria-label={t('platform.updates.field.reason')} value={reason} onChange={event => setReason(event.target.value)} required />
        </NativeField>
        <div className="mgmt-form-actions">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={busy}>
            {target?.state === 'validated' ? t('platform.updates.package.confirmValidation') : t('platform.updates.state.confirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function NativeField({ label, name, children }: { label: string; name: string; children: ReactElement<{ id?: string }> }) {
  return (
    <label className="ui-field" htmlFor={name}>
      <span>{label}</span>
      {cloneElement(children, { id: name })}
    </label>
  );
}

function value(data: FormData, key: string): string {
  return String(data.get(key) ?? '').trim();
}



// Состояние приходит с сервера машинным словом. Печатать его как есть значило показывать
// «registered» посреди русского экрана — это не термин и не бренд, а непереведённая строка.
const STATE_LABELS: Record<string, MessageKey> = {
  registered: 'platform.updates.state.registered',
  validated: 'platform.updates.state.validated',
  rejected: 'platform.updates.state.rejected',
  retired: 'platform.updates.state.retired'
};

function StateBadge({ state }: { state: string }) {
  const { t } = useI18n();
  const variant: BadgeVariant = state === 'validated' ? 'success' : state === 'rejected' || state === 'retired' ? 'destructive' : 'outline';
  const label = STATE_LABELS[state];
  // Незнакомое состояние показываем как есть: молча спрятать его хуже, чем показать сырым.
  return <Badge variant={variant}>{label ? t(label) : state}</Badge>;
}
