import { NameLimits } from '@afk4/contracts';
import { formatMoneyInput } from '@afk4/money';
import { useFormErrors } from '../../../useFormErrors';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '@afk4/formatting';
import { useEffect, useState } from 'react';
import { formatDuration } from '@afk4/formatting';
import { useI18n } from '@afk4/i18n';
import { Button, Inspector, Dialog } from '@afk4/ui/react';
import { ScreenAction } from '../../ManagementScreen';
import { Archive, Pencil, Tag } from 'lucide-react';
import { MgmtTable } from '../../kit/MgmtTable';
import { SkeletonTable } from '../../../LoadingSkeleton';
import type { RowAction } from '../../kit/types';
import { CriticalActionConfirmation, Money } from '../../../operatorPrimitives';
import { projectOperatorError } from '../../../apiErrors';
import { retryKeys } from '../../../unsettledKeys';
import { hasPermission, permissionNames } from '../../../operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
  isGuid,
  parseMoneyInputMinorUnits,
  requireBackend
} from '../../../operatorHelpers';
import type { TariffOptionDto } from '../../../operatorApiClients';
import type { Feedback, OperatorBackendContext } from '../../../operatorTypes';

// Настоящий тип, а не `Record<string, unknown>`: поле, которого в ответе сервера нет, теперь заметит компилятор.
type Tariff = TariffOptionDto;

const TARIFFS_GRID = '1.3fr 0.9fr 0.8fr 0.8fr 1.1fr 0.7fr';

export function TariffsTabSkeleton({ canManageTariffs }: { canManageTariffs: boolean }) {
  return (
    <div className="mgmt-master-detail">
      <SkeletonTable gridTemplate={TARIFFS_GRID} rowActions={canManageTariffs} />
    </div>
  );
}

interface RetireTariffAction {
  tariffId: string;
  tariffVersionId: string;
  name: string;
}

// «Действует с» правят местным временем, а хранится и уходит на сервер ISO в UTC. Очищенное поле
// не должно оставлять дату пустой, поэтому вместо null берём «сейчас».
function localInputToIso(localValue: string): string {
  return fromDateTimeLocalValue(localValue) ?? new Date().toISOString();
}

import { TariffScheduleFields } from './TariffScheduleFields';
import {
  ALL_HOURS,
  DAY_LABEL_KEYS,
  describeSchedule,
  scheduleFromOption,
  toSchedulePayload,
  type TariffScheduleForm
} from './tariffSchedule';

// Вкладка «Тарифы» раздела «Тарифы и пакеты»: список версий тарифов + drawer-редактор выбранной
// версии (портировано из прежней формы настроек, удалённой вместе с разделом Settings:
// createTariff/updateTariff/
// updateTariffVersion 1:1 — те же клиентские вызовы, идемпотентные ключи и двойной permission-гейт,
// canManageTariffs проп + серверный hasPermission на каждый вызов). Создание — в Dialog
// (createTariff → createTariffVersion одним потоком); редактирование — прямо в открытом drawer
// (поля версии + «Сохранить» в footer), «Снять с продажи» — через CriticalActionConfirmation,
// которого в оригинальной форме не было (сознательное усиление, см. task-C1-tariffs-brief.md).
export function TariffsTab({
  tariffs,
  currencyCode,
  backend,
  canManageTariffs,
  onReload,
  onFeedback
}: {
  tariffs: TariffOptionDto[];
  currencyCode: string;
  backend: OperatorBackendContext | null;
  canManageTariffs: boolean;
  onReload: (nextBackend: OperatorBackendContext) => Promise<void>;
  onFeedback: (feedback: Feedback) => void;
}) {
  const { t } = useI18n();
  const [selectedTariffVersionId, setSelectedTariffVersionId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const createForm = useFormErrors<'name' | 'price' | 'minimum' | 'rounding' | 'schedule'>();
  const editForm = useFormErrors<'name' | 'price' | 'minimum' | 'rounding' | 'schedule'>(selectedTariffVersionId);
  const [retireAction, setRetireAction] = useState<RetireTariffAction | null>(null);
  const [name, setName] = useState('');
  const [pricePerHour, setPricePerHour] = useState('');
  const [minimumMinutes, setMinimumMinutes] = useState('15');
  const [roundingMinutes, setRoundingMinutes] = useState('5');
  const [effectiveFromUtc, setEffectiveFromUtc] = useState(() => new Date().toISOString());
  const [schedule, setSchedule] = useState<TariffScheduleForm>(ALL_HOURS);
  const [featuredOnPcs, setFeaturedOnPcs] = useState(false);
  // У окна создания свои поля: общие с панелью записали бы набранное в окне в открытую запись.
  const [draftName, setDraftName] = useState('');
  const [draftPricePerHour, setDraftPricePerHour] = useState('');
  const [draftMinimumMinutes, setDraftMinimumMinutes] = useState('15');
  const [draftRoundingMinutes, setDraftRoundingMinutes] = useState('5');
  const [draftSchedule, setDraftSchedule] = useState<TariffScheduleForm>(ALL_HOURS);
  const [busy, setBusy] = useState(false);

  // Если выбранная версия пропала из выборки (снята с продажи/reload) — закрыть drawer, а не
  // показывать устаревшую запись.
  useEffect(() => {
    setSelectedTariffVersionId((current) => (current && tariffs.some((tariff) => tariff.tariffVersionId === current) ? current : null));
  }, [tariffs]);

  const scheduleLabels = {
    dayNames: DAY_LABEL_KEYS.map((key) => t(key)),
    always: t('op.management.tariffs.schedule.always')
  };

  const selectedTariff = tariffs.find((tariff) => tariff.tariffVersionId === selectedTariffVersionId) ?? null;

  // Засев формы drawer'а из выбранной версии — цена и показывается, и хранится за ЧАС.
  useEffect(() => {
    if (!selectedTariff) return;
    setName(selectedTariff.name);
    setPricePerHour(formatMoneyInput(selectedTariff.pricePerHourMinorUnits));
    setMinimumMinutes(String(selectedTariff.minimumBillableMinutes));
    setRoundingMinutes(String(selectedTariff.roundingIncrementMinutes));
    setEffectiveFromUtc(selectedTariff.effectiveFromUtc);
    setSchedule(scheduleFromOption(
      selectedTariff.appliesOnDaysMask ?? 0,
      selectedTariff.appliesFromMinuteOfDay ?? null,
      selectedTariff.appliesToMinuteOfDay ?? null));
    setFeaturedOnPcs(selectedTariff.featuredOnPcs ?? false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTariffVersionId]);

  const openCreate = () => {
    setDraftName('');
    setDraftPricePerHour('');
    setDraftMinimumMinutes('15');
    setDraftRoundingMinutes('5');
    setDraftSchedule(ALL_HOURS);
    createForm.reset();
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    const label = t('op.settings.action.createTariff');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageTariffs)) {
        throw new Error(t('op.settings.tariffs.error.noPerm'));
      }

      const trimmedName = draftName.trim();
      const pricePerHourMinorUnits = parseMoneyInputMinorUnits(draftPricePerHour);
      const minimumBillableMinutes = Number(draftMinimumMinutes);
      const roundingIncrementMinutes = Number(draftRoundingMinutes);
      const schedulePayload = toSchedulePayload(draftSchedule);
      if (!createForm.check({
        name: !trimmedName && t('op.form.nameRequired'),
        price: (pricePerHourMinorUnits === null || pricePerHourMinorUnits <= 0) && t('op.form.pricePositive'),
        minimum: (!Number.isInteger(minimumBillableMinutes) || minimumBillableMinutes <= 0) && t('op.form.positiveInt'),
        rounding: (!Number.isInteger(roundingIncrementMinutes) || roundingIncrementMinutes <= 0) && t('op.form.positiveInt'),
        schedule: !schedulePayload && t('op.settings.tariffs.error.schedule')
      }) || pricePerHourMinorUnits === null || !schedulePayload) {
        onFeedback(emptyFeedback);
        return;
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const newTariff = { organizationId: nextBackend.session.organizationId, name: trimmedName, schedule: schedulePayload };
      // Повтор после обрыва вернёт уже заведённый тариф, а не второй с тем же именем.
      const tariff = await retryKeys.send('tariff-create', [nextBackend.branchId, newTariff], (idempotencyKey) =>
        apiClients.settings.createTariff(nextBackend.branchId, { ...newTariff, idempotencyKey }));
      const tariffId = tariff.tariffId;
      if (tariffId) {
        const price = {
          organizationId: nextBackend.session.organizationId,
          tariffId,
          currencyCode,
          pricePerHourMinorUnits: pricePerHourMinorUnits,
          minimumBillableMinutes,
          roundingIncrementMinutes
        };
        // Цена действует с первого нажатия: повтор после обрыва пришлёт ту же дату и тот же ключ,
        // а не вторую версию цены на минуту позже.
        await retryKeys.send('tariff-version-create', [nextBackend.branchId, price], (idempotencyKey, firstAttemptAt) =>
          apiClients.settings.createTariffVersion(nextBackend.branchId, tariffId, {
            ...price,
            effectiveFromUtc: firstAttemptAt.toISOString(),
            idempotencyKey
          }));
      }
      setCreateOpen(false);
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.tariffCreated', { name: trimmedName }) });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async () => {
    if (!selectedTariff) return;
    const label = t('op.settings.action.updateTariff');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageTariffs)) {
        throw new Error(t('op.settings.tariffs.error.noPerm'));
      }

      const { tariffId, tariffVersionId } = selectedTariff;
      const trimmedName = name.trim();
      const pricePerHourMinorUnits = parseMoneyInputMinorUnits(pricePerHour);
      const minimumBillableMinutes = Number(minimumMinutes);
      const roundingIncrementMinutes = Number(roundingMinutes);
      const schedulePayload = toSchedulePayload(schedule);
      if (!editForm.check({
        name: !trimmedName && t('op.form.nameRequired'),
        price: (pricePerHourMinorUnits === null || pricePerHourMinorUnits <= 0) && t('op.form.pricePositive'),
        minimum: (!Number.isInteger(minimumBillableMinutes) || minimumBillableMinutes <= 0) && t('op.form.positiveInt'),
        rounding: (!Number.isInteger(roundingIncrementMinutes) || roundingIncrementMinutes <= 0) && t('op.form.positiveInt'),
        schedule: !schedulePayload && t('op.settings.tariffs.error.schedule')
      }) || pricePerHourMinorUnits === null || !schedulePayload) {
        onFeedback(emptyFeedback);
        return;
      }
      if (!isGuid(tariffId)) {
        throw new Error(t('op.settings.tariffs.error.fillUpdate'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.settings.updateTariff(nextBackend.branchId, tariffId, {
        organizationId: nextBackend.session.organizationId,
        name: trimmedName,
        isActive: true,
        schedule: schedulePayload,
        featuredOnPcs
      });
      await apiClients.settings.updateTariffVersion(nextBackend.branchId, tariffId, tariffVersionId, {
        organizationId: nextBackend.session.organizationId,
        currencyCode,
        pricePerHourMinorUnits: pricePerHourMinorUnits,
        minimumBillableMinutes,
        roundingIncrementMinutes,
        effectiveFromUtc,
        isActive: true
      });
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.tariffSaved') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const confirmRetire = async () => {
    if (!retireAction) return;
    const label = t('op.settings.action.retireTariff');
    const { tariffId, tariffVersionId } = retireAction;
    setRetireAction(null);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageTariffs)) {
        throw new Error(t('op.settings.tariffs.error.noPerm'));
      }

      const tariffOption = tariffs.find((tariff) => tariff.tariffVersionId === tariffVersionId);
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.settings.updateTariff(nextBackend.branchId, tariffId, {
        organizationId: nextBackend.session.organizationId,
        name: tariffOption?.name ?? name,
        isActive: false
        // Расписание не передаётся вовсе: снятие с продажи — про доступность, а не про часы, и
        // сервер оставляет их как есть.
      });
      await apiClients.settings.updateTariffVersion(nextBackend.branchId, tariffId, tariffVersionId, {
        organizationId: nextBackend.session.organizationId,
        currencyCode: tariffOption?.currencyCode ?? currencyCode,
        pricePerHourMinorUnits: tariffOption?.pricePerHourMinorUnits ?? 0,
        minimumBillableMinutes: tariffOption?.minimumBillableMinutes ?? 1,
        roundingIncrementMinutes: tariffOption?.roundingIncrementMinutes ?? 1,
        effectiveFromUtc: tariffOption?.effectiveFromUtc ?? new Date().toISOString(),
        isActive: false
      });
      setSelectedTariffVersionId((current) => (current === tariffVersionId ? null : current));
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.tariffRetired') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const rowActions = canManageTariffs
    ? (tariff: Tariff): RowAction[] => [
      {
        id: 'edit',
        label: t('op.settings.action.updateTariff'),
        icon: <Pencil size={14} aria-hidden="true" />,
        onSelect: () => setSelectedTariffVersionId(tariff.tariffVersionId)
      },
      {
        id: 'retire',
        label: t('op.settings.action.retireTariff'),
        icon: <Archive size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setRetireAction({
          tariffId: tariff.tariffId,
          tariffVersionId: tariff.tariffVersionId,
          name: tariff.name || t('op.settings.tariffs.tariffFallback')
        })
      }
    ]
    : undefined;

  const drawerActions: RowAction[] = selectedTariff && canManageTariffs
    ? [
      {
        id: 'retire',
        label: t('op.settings.action.retireTariff'),
        icon: <Archive size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setRetireAction({
          tariffId: selectedTariff.tariffId,
          tariffVersionId: selectedTariff.tariffVersionId,
          name: selectedTariff.name || t('op.settings.tariffs.tariffFallback')
        })
      }
    ]
    : [];

  return (
    <>
      <div className="mgmt-master-detail">
        <MgmtTable<Tariff>
          columns={[
            {
              key: 'name',
              header: t('common.title'),
              render: (tariff) => (
                <span className="mgmt-inline-tags">
                  {tariff.name || t('op.settings.tariffs.tariffFallback')}
                  {tariff.featuredOnPcs
                    ? <span className="ui-chip ui-chip--xs is-neutral">{t('op.news.onPcsTag')}</span>
                    : null}
                </span>
              )
            },
            {
              key: 'price',
              header: t('op.management.tariffs.col.pricePerHour'),
              align: 'end',
              render: (tariff) => <Money minorUnits={tariff.pricePerHourMinorUnits} currencyCode={tariff.currencyCode} />
            },
            // «Мин. минуты 15» и «Округление 5» — голые числа без единиц: «минимум 15 мин» и
            // «по 5 мин» читаются без расшифровки.
            { key: 'min', header: t('op.management.tariffs.col.minMinutes'), align: 'end', render: (tariff) => formatDuration(tariff.minimumBillableMinutes, t) },
            { key: 'rounding', header: t('op.management.tariffs.col.rounding'), align: 'end', render: (tariff) => t('op.management.tariffs.roundingValue', { duration: formatDuration(tariff.roundingIncrementMinutes, t) }) },
            {
              key: 'schedule',
              header: t('op.management.tariffs.col.schedule'),
              // Часы стоят в таблице, а не только в карточке: владелец, у которого утренний и
              // вечерний тарифы называются похоже, различает их по времени, а не по имени.
              render: (tariff) => describeSchedule(
                tariff.appliesOnDaysMask ?? 0,
                tariff.appliesFromMinuteOfDay ?? null,
                tariff.appliesToMinuteOfDay ?? null,
                scheduleLabels)
            },
            {
              key: 'status',
              header: t('common.status'),
              render: () => t('op.settings.tariffs.active')
            }
          ]}
          rows={tariffs}
          rowKey={(tariff) => tariff.tariffVersionId}
          gridTemplate={TARIFFS_GRID}
          selectedKey={selectedTariffVersionId}
          onSelectRow={(tariff) => setSelectedTariffVersionId(tariff.tariffVersionId)}
          rowActions={rowActions}
          empty={{
            icon: <Tag size={22} aria-hidden="true" />,
            title: t('op.management.tariffs.tariffsEmpty.title'),
            description: t('op.management.tariffs.tariffsEmpty.description'),
            next: canManageTariffs ? { kind: 'formAbove' } : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') }
          }}
        />
        {canManageTariffs && (
          <ScreenAction>
            <Button variant="primary" onClick={openCreate}>{t('op.management.tariffs.addTariffCta')}</Button>
          </ScreenAction>
        )}

        {selectedTariff && (
          <Inspector
            title={selectedTariff.name || t('op.settings.tariffs.tariffFallback')}
            subtitle={t('op.settings.tariffs.active')}
            menu={drawerActions.length > 0 ? { label: t('common.actions'), actions: drawerActions } : undefined}
            close={{ onClose: () => setSelectedTariffVersionId(null) }}
            footer={
              canManageTariffs ? (
                <div className="mgmt-form-actions">
                  <Button variant="primary" disabled={busy} onClick={() => void submitEdit()}>
                    {t('common.save')}
                  </Button>
                </div>
              ) : undefined
            }
          >
            <form className="mgmt-form" {...editForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitEdit(); }}>
              <div className="mgmt-form-grid">
                <label>{t('op.settings.tariffs.name')}
                  <input {...editForm.fieldProps('name')} value={name} maxLength={NameLimits.NameMax} disabled={!canManageTariffs || busy} onChange={(event) => setName(event.currentTarget.value)} />{editForm.note('name')}
                </label>
                <label>{t('op.settings.tariffs.pricePerHour')}
                  <input {...editForm.fieldProps('price')} inputMode="decimal" value={pricePerHour} disabled={!canManageTariffs || busy} onChange={(event) => setPricePerHour(event.currentTarget.value)} />{editForm.note('price')}
                </label>
                <label>{t('op.settings.tariffs.minMinutes')}
                  <input {...editForm.fieldProps('minimum')} inputMode="numeric" value={minimumMinutes} disabled={!canManageTariffs || busy} onChange={(event) => setMinimumMinutes(event.currentTarget.value)} />{editForm.note('minimum')}
                </label>
                <label>{t('op.settings.tariffs.rounding')}
                  <input {...editForm.fieldProps('rounding')} inputMode="numeric" value={roundingMinutes} disabled={!canManageTariffs || busy} onChange={(event) => setRoundingMinutes(event.currentTarget.value)} />{editForm.note('rounding')}
                </label>
                <label className="mgmt-form-wide">{t('op.management.tariffs.effectiveFrom')}
                  <input
                    type="datetime-local"
                    value={toDateTimeLocalValue(effectiveFromUtc)}
                    disabled={!canManageTariffs || busy}
                    onChange={(event) => setEffectiveFromUtc(localInputToIso(event.currentTarget.value))}
                  />
                </label>
                <TariffScheduleFields
                  value={schedule}
                  disabled={!canManageTariffs || busy}
                  onChange={setSchedule}
                />
              {editForm.note('schedule')}
                <label className="mgmt-check mgmt-form-wide">
                  <input
                    type="checkbox"
                    checked={featuredOnPcs}
                    disabled={!canManageTariffs || busy}
                    onChange={(event) => setFeaturedOnPcs(event.currentTarget.checked)}
                  />
                  {t('op.management.tariffs.featuredOnPcs')}
                </label>
                <p className="mgmt-drawer-hint mgmt-form-wide">{t('op.management.tariffs.featuredOnPcsHint')}</p>
              </div>
            </form>
          </Inspector>
        )}
      </div>

      {createOpen && (
        <Dialog title={t('op.management.tariffs.tariffModal.createTitle')} onClose={() => setCreateOpen(false)} closeDisabled={busy}>
          <form className="mgmt-form" {...createForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}>
            <div className="mgmt-form-grid">
              <label>{t('op.settings.tariffs.name')}
                <input {...createForm.fieldProps('name')} value={draftName} placeholder={t('op.settings.placeholder.tariffName')} maxLength={NameLimits.NameMax} onChange={(event) => setDraftName(event.currentTarget.value)} autoFocus />{createForm.note('name')}
              </label>
              <label>{t('op.settings.tariffs.pricePerHour')}
                <input {...createForm.fieldProps('price')} inputMode="decimal" value={draftPricePerHour} placeholder={t('op.settings.placeholder.tariffPrice')} onChange={(event) => setDraftPricePerHour(event.currentTarget.value)} />{createForm.note('price')}
              </label>
              <label>{t('op.settings.tariffs.minMinutes')}
                <input {...createForm.fieldProps('minimum')} inputMode="numeric" value={draftMinimumMinutes} onChange={(event) => setDraftMinimumMinutes(event.currentTarget.value)} />{createForm.note('minimum')}
              </label>
              <label>{t('op.settings.tariffs.rounding')}
                <input {...createForm.fieldProps('rounding')} inputMode="numeric" value={draftRoundingMinutes} onChange={(event) => setDraftRoundingMinutes(event.currentTarget.value)} />{createForm.note('rounding')}
              </label>
              <TariffScheduleFields value={draftSchedule} disabled={busy} onChange={setDraftSchedule} />
              {createForm.note('schedule')}
            </div>
            <div className="mgmt-form-actions">
              <Button onClick={() => setCreateOpen(false)} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy}>{t('op.settings.action.createTariff')}</Button>
            </div>
          </form>
        </Dialog>
      )}

      {retireAction && (
        <CriticalActionConfirmation
          title={t('op.management.tariffs.confirmRetireTariff.title')}
          detail={retireAction.name}
          impact={t('op.management.tariffs.confirmRetireTariff.impact')}
          confirmLabel={t('op.settings.action.retireTariff')}
          onCancel={() => setRetireAction(null)}
          onConfirm={() => void confirmRetire()}
        />
      )}
    </>
  );
}
