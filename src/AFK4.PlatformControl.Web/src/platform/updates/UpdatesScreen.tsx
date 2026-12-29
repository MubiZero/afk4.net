import { cloneElement, useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import type { UpdatesApi } from '@/api/platformClients/updates';
import type { PlatformUpdatePackage, PlatformUpdateRollout, PlatformUpdateRolloutProgress } from '@/api/types';
import { Page } from '@/components/layout/Page';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowActions, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type RowAction, Field, Dialog, useToast } from '@afk4/ui/react';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonTable } from '@/components/ui/skeletons';
import { Textarea } from '@/components/ui/textarea';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';
import type { MessageKey } from '@/i18n/messages';
import { useLoadable } from '../useLoadable';
import { UPDATE_CHANNELS, UPDATE_COMPONENTS, channelLabelKey, componentLabelKey } from './updatesModel';

export type UpdatesClient = Pick<UpdatesApi, 'listPackages' | 'registerPackage' | 'changePackageState' | 'listRollouts' | 'createRollout' | 'changeRolloutState' | 'changeRolloutBatch' | 'getRolloutProgress'>;

/** Доли волны, которые предлагает публикация и расширение. 100 — все ПК канала сразу. */
export const ROLLOUT_BATCHES = [100, 50, 25, 10] as const;

// Раздел «Обновления»: сборка публикуется на все клубы канала, включая заведённые позже.
//
// По умолчанию сборка уходит всем ПК сразу, как и раньше. Волна (часть ПК) выбирается явно при
// публикации, и рядом с раздачей виден её ход: сколько ПК обновилось, сколько со сбоем, сколько не
// на связи. Так волна, которую забыли расширить, видна, а не молча оставляет часть парка позади.
// Раздачу с массовыми сбоями сервер останавливает сам. Точечные рычаги: канал и закреплённая
// версия клуба в его карточке.
export function UpdatesScreen({ client, canManagePackages, canManageRollouts }: {
  client: UpdatesClient;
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
  const [publishBatch, setPublishBatch] = useState<number>(100);
  const [widenTarget, setWidenTarget] = useState<PlatformUpdateRollout | null>(null);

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
      // «Все клубы» без списка: клуб, заведённый после публикации, тоже получит сборку.
      await client.createRollout({
        updatePackageId: target.updatePackageId,
        channel: target.channel,
        targetKind: 'all',
        organizationIds: [],
        branchIds: [],
        deviceIds: [],
        batchPercent: publishBatch,
        startsAtUtc: new Date().toISOString(),
        reason: publishBatch >= 100
          ? t('platform.updates.publish.reason', { version: target.version })
          : t('platform.updates.publish.reasonBatch', { version: target.version, percent: publishBatch })
      });
      setPublishTarget(null);
      setPublishBatch(100);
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

  async function widenRollout(rollout: PlatformUpdateRollout, batchPercent: number, reason: string) {
    setChangingRollout(true);
    try {
      await client.changeRolloutBatch(rollout.updateRolloutId, batchPercent, reason);
      setWidenTarget(null);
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
              <TableHead>{t('common.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {packages.map(row => (
              <TableRow key={row.updatePackageId}>
                <TableCell>{t(componentLabelKey(row.component))}</TableCell>
                <TableCell className="ui-num">{row.version}</TableCell>
                <TableCell>{t(channelLabelKey(row.channel))}</TableCell>
                <TableCell>
                  <span className="pc-status-cell">
                    <span className="pc-badged">
                      <StateBadge state={row.state} />
                      <RolloutBadge rollout={rolloutByPackageId.get(row.updatePackageId)} />
                    </span>
                    <RolloutProgressLine client={client} rollout={rolloutByPackageId.get(row.updatePackageId)} />
                  </span>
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
                    onWiden={setWidenTarget}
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
        subtitle={publishTarget !== null ? t('platform.updates.publish.description', { component: t(componentLabelKey(publishTarget.component)), version: publishTarget.version }) : undefined}
        onClose={() => setPublishTarget(null)}
        footer={
          <>
            <Button variant="outline" disabled={publishing} onClick={() => setPublishTarget(null)}>{t('common.cancel')}</Button>
            <Button disabled={publishing} onClick={() => { if (publishTarget !== null) void publish(publishTarget); }}>
              {publishing ? t('common.saving') : t('common.publish')}
            </Button>
          </>
        }
      >
        <Field label={t('platform.updates.publish.batch')} htmlFor="publish-batch" hint={t('platform.updates.publish.batchHint')}>
          <Select
            id="publish-batch"
            value={String(publishBatch)}
            onChange={next => setPublishBatch(Number(next))}
            options={ROLLOUT_BATCHES.map(percent => ({ value: String(percent), label: batchLabel(percent, t) }))}
          />
        </Field>
      </Dialog>

      <WidenDialog
        rollout={widenTarget}
        pending={changingRollout}
        onClose={() => setWidenTarget(null)}
        onConfirm={(rollout, percent, reason) => void widenRollout(rollout, percent, reason)}
      />

      <ConfirmDialog
        open={rolloutAction !== null}
        title={rolloutAction === null ? '' : t(ROLLOUT_ACTION_COPY[rolloutAction.next].title)}
        description={rolloutAction === null ? undefined : t(ROLLOUT_ACTION_COPY[rolloutAction.next].body)}
        confirmLabel={rolloutAction === null ? '' : t(ROLLOUT_ACTION_COPY[rolloutAction.next].confirm)}
        cancelLabel={t('common.cancel')}
        reasonLabel={t('common.reason')}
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
type RolloutNextState = 'paused' | 'active' | 'rollback-requested' | 'rolled-back' | 'cancelled';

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
  },
  'rolled-back': {
    title: 'platform.updates.rollout.rolledBack.title',
    body: 'platform.updates.rollout.rolledBack.body',
    confirm: 'platform.updates.rollout.rolledBack'
  },
  cancelled: {
    title: 'platform.updates.rollout.cancelRollout.title',
    body: 'platform.updates.rollout.cancelRollout.body',
    confirm: 'platform.updates.rollout.cancelRollout'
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
function PackageRowActions({ row, rollout, rolloutsKnown, canManagePackages, canManageRollouts, onValidate, onRetire, onPublish, onRollout, onWiden }: {
  row: PlatformUpdatePackage;
  rollout: PlatformUpdateRollout | undefined;
  rolloutsKnown: boolean;
  canManagePackages: boolean;
  canManageRollouts: boolean;
  onValidate: () => void;
  onRetire: () => void;
  onPublish: () => void;
  onRollout: (action: RolloutAction) => void;
  onWiden: (rollout: PlatformUpdateRollout) => void;
}) {
  const { t } = useI18n();
  // Раздана, откачена, отменена — итог; сервер их менять не даст, и кнопка обещала бы неправду.
  const liveRollout = canManageRollouts && rollout !== undefined && (rollout.state === 'active' || rollout.state === 'paused') ? rollout : undefined;
  // Помеченная к откату раздача держит тревогу у клубов, пока человек не закроет её одним из двух.
  const rollingBack = canManageRollouts && rollout?.state === 'rollback-requested' ? rollout : undefined;
  const primary = canManagePackages && row.state === 'registered'
    ? <Button size="sm" variant="outline" onClick={onValidate}>{t('platform.updates.package.validate')}</Button>
    : canManageRollouts && rolloutsKnown && row.state === 'validated' && rollout === undefined
      ? <Button size="sm" variant="outline" onClick={onPublish}>{t('common.publish')}</Button>
      : liveRollout !== undefined
        ? liveRollout.state === 'active'
          ? <Button size="sm" variant="outline" onClick={() => onRollout({ rollout: liveRollout, next: 'paused' })}>{t('platform.updates.rollout.pause')}</Button>
          : <Button size="sm" variant="outline" onClick={() => onRollout({ rollout: liveRollout, next: 'active' })}>{t('platform.updates.rollout.resume')}</Button>
        : rollingBack !== undefined
          ? <Button size="sm" variant="outline" onClick={() => onRollout({ rollout: rollingBack, next: 'rolled-back' })}>{t('platform.updates.rollout.rolledBack')}</Button>
          : null;
  const menu: RowAction[] = [
    ...(rollingBack !== undefined ? [{ id: 'cancel', label: t('platform.updates.rollout.cancelRollout'), danger: true, onSelect: () => onRollout({ rollout: rollingBack, next: 'cancelled' }) }] : []),
    ...(liveRollout !== undefined && liveRollout.batchPercent < 100 ? [{ id: 'widen', label: t('platform.updates.rollout.widen'), onSelect: () => onWiden(liveRollout) }] : []),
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

function batchLabel(percent: number, t: ReturnType<typeof useI18n>['t']): string {
  return percent >= 100 ? t('platform.updates.batch.all') : t('platform.updates.batch.part', { percent });
}

// Ход раздачи под её значком. Читается только для идущей или остановленной раздачи: у итоговых
// он уже ничего не решает. Ошибка чтения не мешает экрану, строка просто не появляется.
function RolloutProgressLine({ client, rollout }: { client: UpdatesClient; rollout: PlatformUpdateRollout | undefined }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<PlatformUpdateRolloutProgress | null>(null);
  const live = rollout !== undefined && (rollout.state === 'active' || rollout.state === 'paused');
  const rolloutId = live ? rollout.updateRolloutId : null;
  const batchPercent = rollout?.batchPercent;
  useEffect(() => {
    setProgress(null);
    if (rolloutId === null) return;
    let cancelled = false;
    client.getRolloutProgress(rolloutId)
      .then(next => { if (!cancelled) setProgress(next); })
      .catch(() => { /* строка хода необязательна */ });
    return () => { cancelled = true; };
  }, [client, rolloutId, batchPercent]);
  if (progress === null) return null;
  const count = (status: string) => progress.statuses.find(entry => entry.status === status)?.deviceCount ?? 0;
  const installed = count('installed') + count('superseded');
  const failed = count('failed') + count('rolled-back') + count('rollback-required');
  return (
    <span className="ui-muted" data-testid="rollout-progress">
      {t('platform.updates.rollout.progress', { installed, total: progress.inBatchDeviceCount })}
      {progress.batchPercent < 100 ? ` · ${batchLabel(progress.batchPercent, t)}` : ''}
      {failed > 0 ? ` · ${t('platform.updates.rollout.progressFailed', { count: failed })}` : ''}
      {progress.notReportedDeviceCount > 0 ? ` · ${t('platform.updates.rollout.progressSilent', { count: progress.notReportedDeviceCount })}` : ''}
    </span>
  );
}

// Волна только растёт: сервер не даст её сузить, поэтому предлагаются лишь доли больше текущей.
function WidenDialog({ rollout, pending, onClose, onConfirm }: {
  rollout: PlatformUpdateRollout | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (rollout: PlatformUpdateRollout, percent: number, reason: string) => void;
}) {
  const { t } = useI18n();
  const choices = rollout === null ? [] : ROLLOUT_BATCHES.filter(percent => percent > rollout.batchPercent);
  const [percent, setPercent] = useState<number>(100);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (rollout === null) return;
    setPercent(100);
    setReason('');
  }, [rollout]);
  return (
    <Dialog
      open={rollout !== null}
      title={t('platform.updates.rollout.widen.title')}
      subtitle={rollout === null ? undefined : t('platform.updates.rollout.widen.body', { percent: rollout.batchPercent })}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            disabled={pending || reason.trim() === ''}
            onClick={() => { if (rollout !== null) onConfirm(rollout, percent, reason.trim()); }}
          >
            {t('platform.updates.rollout.widen.confirm')}
          </Button>
        </>
      }
    >
      <Field label={t('platform.updates.publish.batch')} htmlFor="widen-batch">
        <Select
          id="widen-batch"
          value={String(percent)}
          onChange={next => setPercent(Number(next))}
          options={choices.map(choice => ({ value: String(choice), label: batchLabel(choice, t) }))}
        />
      </Field>
      <Field label={t('common.reason')} htmlFor="widen-reason">
        <Textarea id="widen-reason" value={reason} onChange={event => setReason(event.target.value)} />
      </Field>
    </Dialog>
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
    <Dialog open={open} title={t('platform.updates.packages.register')} subtitle={t('platform.updates.packages.formHint')} onClose={() => onOpenChange(false)}>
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
      subtitle={t('platform.updates.state.reasonHint')}
      onClose={() => onOpenChange(false)}
    >
      <form className="mgmt-form" onSubmit={submit}>
        <NativeField label={t('common.reason')} name="reason">
          <Textarea aria-label={t('common.reason')} value={reason} onChange={event => setReason(event.target.value)} required />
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
    <Field label={label} htmlFor={name}>
      {cloneElement(children, { id: name })}
    </Field>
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
