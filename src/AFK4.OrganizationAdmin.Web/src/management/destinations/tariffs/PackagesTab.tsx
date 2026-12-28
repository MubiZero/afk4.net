import { formatMoneyInput } from '@afk4/money';
import { useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { Button, Inspector, Dialog } from '@afk4/ui/react';
import { ScreenAction } from '../../ManagementScreen';
import { Archive, Package as PackageIcon, Pencil } from 'lucide-react';
import { MgmtTable } from '../../kit/MgmtTable';
import { SkeletonTable } from '../../../LoadingSkeleton';
import type { RowAction } from '../../kit/types';
import { CriticalActionConfirmation, Money } from '../../../operatorPrimitives';
import { projectOperatorError } from '../../../apiErrors';
import { retryKeys } from '../../../unsettledKeys';
import { hasPermission, permissionNames } from '../../../operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  isGuid,
  parseMoneyInputMinorUnits,
  requireBackend
} from '../../../operatorHelpers';
import type { PackageOptionDto } from '../../../operatorApiClients';
import type { Feedback, OperatorBackendContext } from '../../../operatorTypes';
import { TariffScheduleFields } from './TariffScheduleFields';
import {
  ALL_HOURS,
  EVERY_DAY_MASK,
  describeSchedule,
  scheduleFromOption,
  toHoursPayload,
  type TariffScheduleForm
} from './tariffSchedule';

type PackageOption = PackageOptionDto;

const PACKAGES_GRID = '1.4fr 1fr 0.7fr 0.7fr 0.8fr 1fr 0.8fr';

export function PackagesTabSkeleton({ canManagePackages }: { canManagePackages: boolean }) {
  return (
    <div className="mgmt-master-detail">
      <SkeletonTable gridTemplate={PACKAGES_GRID} rowActions={canManagePackages} />
    </div>
  );
}

interface RetirePackageAction {
  packageDefinitionId: string;
  name: string;
}

// Вкладка «Пакеты» раздела «Тарифы и пакеты»: список пакетов времени + drawer-редактор выбранного
// пакета. Портировано из прежней формы настроек, удалённой вместе с разделом Settings:
// createPackageDefinition/
// updatePackageDefinition 1:1 (те же вызовы/аргументы/идемпотентные ключи, гейт managePackages) —
// см. TariffsTab.tsx для парного домена «Тарифы». Минуты хранятся в СЕКУНДАХ (×60/÷60 на границе
// UI). Создание — Dialog, редактирование — прямо в drawer, «Снять с продажи» — через
// CriticalActionConfirmation (в оригинале подтверждения не было).
export function PackagesTab({
  packageOptions,
  currencyCode,
  backend,
  canManagePackages,
  onReload,
  onFeedback
}: {
  packageOptions: PackageOptionDto[];
  currencyCode: string;
  backend: OperatorBackendContext | null;
  canManagePackages: boolean;
  onReload: (nextBackend: OperatorBackendContext) => Promise<void>;
  onFeedback: (feedback: Feedback) => void;
}) {
  const { t } = useI18n();
  const [selectedPackageDefinitionId, setSelectedPackageDefinitionId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [retireAction, setRetireAction] = useState<RetirePackageAction | null>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [minutes, setMinutes] = useState('');
  const [bonusMinutes, setBonusMinutes] = useState('0');
  const [tried, setTried] = useState(false);
  const [expiresDays, setExpiresDays] = useState('30');
  // Часы действия: пустые — круглые сутки. Дни недели у пакета не задаются.
  const [hours, setHours] = useState<TariffScheduleForm>(ALL_HOURS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelectedPackageDefinitionId((current) => (current && packageOptions.some((option) => option.packageDefinitionId === current) ? current : null));
  }, [packageOptions]);

  const selectedPackage = packageOptions.find((option) => option.packageDefinitionId === selectedPackageDefinitionId) ?? null;

  useEffect(() => {
    if (!selectedPackage) return;
    setName(selectedPackage.name);
    setPrice(formatMoneyInput(selectedPackage.priceMinorUnits));
    setMinutes(String(Math.round(selectedPackage.includedSeconds / 60)));
    setBonusMinutes(String(Math.round(selectedPackage.bonusSeconds / 60)));
    setExpiresDays(String(selectedPackage.expiresAfterDays));
    setHours(scheduleFromOption(
      EVERY_DAY_MASK,
      selectedPackage.appliesFromMinuteOfDay ?? null,
      selectedPackage.appliesToMinuteOfDay ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPackageDefinitionId]);

  const openCreate = () => {
    setName('');
    setPrice('');
    setMinutes('');
    setBonusMinutes('0');
    setTried(false);
    setExpiresDays('30');
    setHours(ALL_HOURS);
    setCreateOpen(true);
  };

  const nameMissing = !name.trim();
  const priceMissing = parseMoneyInputMinorUnits(price) === null;
  const minutesMissing = !(Number(minutes) > 0);

  const submitCreate = async () => {
    if (nameMissing || priceMissing || minutesMissing) {
      setTried(true);
      return;
    }
    const label = t('op.settings.action.createPackage');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.managePackages)) {
        throw new Error(t('op.settings.packages.error.noPerm'));
      }

      const trimmedName = name.trim();
      const priceMinorUnits = parseMoneyInputMinorUnits(price);
      const includedMinutes = Number(minutes);
      const bonusMinutesValue = Number(bonusMinutes);
      const expiresDaysValue = Number(expiresDays);
      if (!trimmedName || priceMinorUnits === null || !Number.isInteger(includedMinutes) || includedMinutes <= 0
        || !Number.isInteger(bonusMinutesValue) || bonusMinutesValue < 0
        || !Number.isInteger(expiresDaysValue) || expiresDaysValue <= 0) {
        throw new Error(t('op.settings.packages.error.fillCreate'));
      }
      const hoursPayload = toHoursPayload(hours);
      if (!hoursPayload) {
        throw new Error(t('op.settings.tariffs.error.schedule'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const definition = {
        organizationId: nextBackend.session.organizationId,
        name: trimmedName,
        price: { currencyCode, minorUnits: priceMinorUnits },
        includedSeconds: includedMinutes * 60,
        bonusSeconds: bonusMinutesValue * 60,
        expiresAfterDays: expiresDaysValue,
        hours: hoursPayload
      };
      await retryKeys.send('package-definition-create', [nextBackend.branchId, definition], (idempotencyKey) =>
        apiClients.settings.createPackageDefinition(nextBackend.branchId, { ...definition, idempotencyKey }));
      setCreateOpen(false);
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.packageCreated', { name: trimmedName }) });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async () => {
    if (!selectedPackage) return;
    const label = t('op.settings.action.updatePackage');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.managePackages)) {
        throw new Error(t('op.settings.packages.error.noPerm'));
      }

      const packageDefinitionId = selectedPackage.packageDefinitionId;
      const trimmedName = name.trim();
      const priceMinorUnits = parseMoneyInputMinorUnits(price);
      const includedMinutes = Number(minutes);
      const bonusMinutesValue = Number(bonusMinutes);
      const expiresDaysValue = Number(expiresDays);
      if (!isGuid(packageDefinitionId) || !trimmedName || priceMinorUnits === null || !Number.isInteger(includedMinutes) || includedMinutes <= 0
        || !Number.isInteger(bonusMinutesValue) || bonusMinutesValue < 0
        || !Number.isInteger(expiresDaysValue) || expiresDaysValue <= 0) {
        throw new Error(t('op.settings.packages.error.fillUpdate'));
      }
      const hoursPayload = toHoursPayload(hours);
      if (!hoursPayload) {
        throw new Error(t('op.settings.tariffs.error.schedule'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.settings.updatePackageDefinition(nextBackend.branchId, packageDefinitionId, {
        organizationId: nextBackend.session.organizationId,
        name: trimmedName,
        price: { currencyCode, minorUnits: priceMinorUnits },
        includedSeconds: includedMinutes * 60,
        bonusSeconds: bonusMinutesValue * 60,
        expiresAfterDays: expiresDaysValue,
        isActive: true,
        hours: hoursPayload
      });
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.packageSaved') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const confirmRetire = async () => {
    if (!retireAction) return;
    const label = t('op.settings.action.retirePackage');
    const { packageDefinitionId } = retireAction;
    setRetireAction(null);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.managePackages)) {
        throw new Error(t('op.settings.packages.error.noPerm'));
      }

      const packageOption = packageOptions.find((option) => option.packageDefinitionId === packageDefinitionId);
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.settings.updatePackageDefinition(nextBackend.branchId, packageDefinitionId, {
        organizationId: nextBackend.session.organizationId,
        name: packageOption?.name ?? name,
        price: { currencyCode: packageOption?.currencyCode ?? currencyCode, minorUnits: packageOption?.priceMinorUnits ?? 0 },
        includedSeconds: packageOption?.includedSeconds ?? 0,
        bonusSeconds: packageOption?.bonusSeconds ?? 0,
        expiresAfterDays: packageOption?.expiresAfterDays ?? 1,
        isActive: false
      });
      setSelectedPackageDefinitionId((current) => (current === packageDefinitionId ? null : current));
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: t('op.result.packageRetired') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const rowActions = canManagePackages
    ? (option: PackageOption): RowAction[] => [
      {
        id: 'edit',
        label: t('op.settings.action.updatePackage'),
        icon: <Pencil size={14} aria-hidden="true" />,
        onSelect: () => setSelectedPackageDefinitionId(option.packageDefinitionId)
      },
      {
        id: 'retire',
        label: t('op.settings.action.retirePackage'),
        icon: <Archive size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setRetireAction({
          packageDefinitionId: option.packageDefinitionId,
          name: option.name || t('op.settings.packages.packageFallback')
        })
      }
    ]
    : undefined;

  const drawerActions: RowAction[] = selectedPackage && canManagePackages
    ? [
      {
        id: 'retire',
        label: t('op.settings.action.retirePackage'),
        icon: <Archive size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setRetireAction({
          packageDefinitionId: selectedPackage.packageDefinitionId,
          name: selectedPackage.name || t('op.settings.packages.packageFallback')
        })
      }
    ]
    : [];

  return (
    <>
      <div className="mgmt-master-detail">
        <MgmtTable<PackageOption>
          columns={[
            { key: 'name', header: t('common.title'), render: (option) => option.name || t('op.settings.packages.packageFallback') },
            {
              key: 'price',
              header: t('common.price'),
              align: 'end',
              render: (option) => <Money minorUnits={option.priceMinorUnits} currencyCode={option.currencyCode} />
            },
            { key: 'minutes', header: t('op.management.tariffs.col.minutes'), align: 'end', render: (option) => String(Math.round(option.includedSeconds / 60)) },
            { key: 'bonus', header: t('op.management.tariffs.col.bonus'), align: 'end', render: (option) => String(Math.round(option.bonusSeconds / 60)) },
            { key: 'expires', header: t('op.management.tariffs.col.expiresDays'), align: 'end', render: (option) => String(option.expiresAfterDays) },
            {
              key: 'hours',
              header: t('op.management.tariffs.col.schedule'),
              // Как у тарифов: «Ночной» и «Дневной» пакеты различают по часам, а не по имени.
              render: (option) => describeSchedule(
                EVERY_DAY_MASK,
                option.appliesFromMinuteOfDay ?? null,
                option.appliesToMinuteOfDay ?? null,
                { dayNames: [], always: t('op.management.tariffs.schedule.always') })
            },
            {
              key: 'status',
              header: t('common.status'),
              render: () => t('op.settings.tariffs.active')
            }
          ]}
          rows={packageOptions}
          rowKey={(option) => option.packageDefinitionId}
          gridTemplate={PACKAGES_GRID}
          selectedKey={selectedPackageDefinitionId}
          onSelectRow={(option) => setSelectedPackageDefinitionId(option.packageDefinitionId)}
          rowActions={rowActions}
          empty={{
            icon: <PackageIcon size={22} aria-hidden="true" />,
            title: t('op.management.tariffs.packagesEmpty.title'),
            description: t('op.management.tariffs.packagesEmpty.description'),
            next: canManagePackages ? { kind: 'formAbove' } : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') }
          }}
        />
        {canManagePackages && (
          <ScreenAction>
            <Button variant="primary" onClick={openCreate}>{t('op.management.tariffs.addPackageCta')}</Button>
          </ScreenAction>
        )}

        {selectedPackage && (
          <Inspector
            title={selectedPackage.name || t('op.settings.packages.packageFallback')}
            subtitle={t('op.settings.tariffs.active')}
            menu={drawerActions.length > 0 ? { label: t('common.actions'), actions: drawerActions } : undefined}
            close={{ onClose: () => setSelectedPackageDefinitionId(null) }}
            footer={
              canManagePackages ? (
                <div className="mgmt-form-actions">
                  <Button variant="primary" disabled={busy} onClick={() => void submitEdit()}>
                    {t('common.save')}
                  </Button>
                </div>
              ) : undefined
            }
          >
            <form className="mgmt-form" onSubmit={(event) => { event.preventDefault(); void submitEdit(); }}>
              <div className="mgmt-form-grid">
                <label>{t('op.settings.packages.name')}
                  <input value={name} disabled={!canManagePackages || busy} onChange={(event) => setName(event.currentTarget.value)} />
                </label>
                <label>{t('common.price')}
                  <input inputMode="decimal" value={price} disabled={!canManagePackages || busy} onChange={(event) => setPrice(event.currentTarget.value)} />
                </label>
                <label>{t('op.settings.packages.minutes')}
                  <input inputMode="numeric" value={minutes} disabled={!canManagePackages || busy} onChange={(event) => setMinutes(event.currentTarget.value)} />
                </label>
                <label>{t('op.settings.packages.bonusMinutes')}
                  <input inputMode="numeric" value={bonusMinutes} disabled={!canManagePackages || busy} onChange={(event) => setBonusMinutes(event.currentTarget.value)} />
                </label>
                <label>{t('op.settings.packages.expiresDays')}
                  <input inputMode="numeric" value={expiresDays} disabled={!canManagePackages || busy} onChange={(event) => setExpiresDays(event.currentTarget.value)} />
                </label>
                <TariffScheduleFields kind="package" value={hours} disabled={!canManagePackages || busy} onChange={setHours} />
              </div>
            </form>
          </Inspector>
        )}
      </div>

      {createOpen && (
        <Dialog title={t('op.management.tariffs.packageModal.createTitle')} onClose={() => setCreateOpen(false)} closeDisabled={busy}>
          <form className="mgmt-form" onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}>
            <div className="mgmt-form-grid">
              <label>{t('op.settings.packages.name')}
                <input value={name} onChange={(event) => setName(event.currentTarget.value)} autoFocus placeholder={t('op.settings.placeholder.packageName')} aria-invalid={tried && nameMissing} />
                {tried && nameMissing && <span className="ui-field-error">{t('op.form.nameRequired')}</span>}
              </label>
              <label>{t('common.price')}
                <input inputMode="decimal" value={price} onChange={(event) => setPrice(event.currentTarget.value)} placeholder={t('op.settings.placeholder.packagePrice')} aria-invalid={tried && priceMissing} />
                {tried && priceMissing && <span className="ui-field-error">{t('op.form.priceRequired')}</span>}
              </label>
              <label>{t('op.settings.packages.minutes')}
                <input inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.currentTarget.value)} placeholder={t('op.settings.placeholder.packageMinutes')} aria-invalid={tried && minutesMissing} />
                {tried && minutesMissing && <span className="ui-field-error">{t('op.form.minutesRequired')}</span>}
              </label>
              <label>{t('op.settings.packages.bonusMinutes')}
                <input inputMode="numeric" value={bonusMinutes} onChange={(event) => setBonusMinutes(event.currentTarget.value)} />
              </label>
              <label>{t('op.settings.packages.expiresDays')}
                <input inputMode="numeric" value={expiresDays} onChange={(event) => setExpiresDays(event.currentTarget.value)} />
              </label>
              <TariffScheduleFields kind="package" value={hours} disabled={busy} onChange={setHours} />
            </div>
            <div className="mgmt-form-actions">
              <Button onClick={() => setCreateOpen(false)} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy}>{t('op.settings.action.createPackage')}</Button>
            </div>
          </form>
        </Dialog>
      )}

      {retireAction && (
        <CriticalActionConfirmation
          title={t('op.management.tariffs.confirmRetirePackage.title')}
          detail={retireAction.name}
          impact={t('op.management.tariffs.confirmRetirePackage.impact')}
          confirmLabel={t('op.settings.action.retirePackage')}
          onCancel={() => setRetireAction(null)}
          onConfirm={() => void confirmRetire()}
        />
      )}
    </>
  );
}
