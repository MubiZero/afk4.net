import { NameLimits } from '@afk4/contracts';
import { useEffect, useState } from 'react';
import { useFormErrors } from '../../../useFormErrors';
import { useI18n } from '@afk4/i18n';
import { Button, Dialog } from '@afk4/ui/react';
import { ScreenAction } from '../../ManagementScreen';
import { Layers, Pencil, Trash2 } from 'lucide-react';
import { MgmtTable } from '../../kit/MgmtTable';
import { SkeletonControl, SkeletonLine, SkeletonTable } from '../../../LoadingSkeleton';
import { MgmtDrawer } from '../../kit/MgmtDrawer';
import type { RowAction } from '../../kit/types';
import { CriticalActionConfirmation, EmptyState, type EmptyStateNext } from '../../../operatorPrimitives';
import { projectOperatorError } from '../../../apiErrors';
import { hasPermission, permissionNames } from '../../../operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
  requireBackend
} from '../../../operatorHelpers';
import type { SeatDto, ZoneDto } from '../../../operatorApiClients';
import type { Feedback, OperatorBackendContext } from '../../../operatorTypes';

// Настоящий тип, а не `Record<string, unknown>`: поле, которого в ответе сервера нет, теперь заметит компилятор.
type Zone = ZoneDto;

const ZONES_GRID = '1fr';

const SEATS_GRID = '1fr';

// Форма вкладки, пока залы грузятся: список залов слева и карточка первого из них справа — вкладка
// сама выбирает первый зал, так что справа почти всегда будет карточка с местами.
export function ZonesTabSkeleton({ canManageLayout }: { canManageLayout: boolean }) {
  return (
    <div className="mgmt-master-detail mgmt-master-detail--nav">
      <SkeletonTable gridTemplate={ZONES_GRID} rowActions={canManageLayout} />
      <aside className="mgmt-drawer" aria-hidden="true">
        <div className="mgmt-drawer-head">
          <div className="mgmt-drawer-id">
            <div className="mgmt-drawer-title"><SkeletonLine width="8em" /></div>
            <div className="mgmt-drawer-subtitle"><SkeletonLine width="5em" /></div>
          </div>
          {canManageLayout && <SkeletonControl width="var(--control-md)" />}
        </div>
        <div className="mgmt-drawer-body">
          <div className="mgmt-drawer-section">
            <SkeletonTable gridTemplate={SEATS_GRID} rowActions={canManageLayout} toolbar={{ action: canManageLayout }} rows={4} />
          </div>
        </div>
      </aside>
    </div>
  );
}
type Seat = SeatDto;

type ZoneModalState =
  | { mode: 'create-zone' }
  | { mode: 'edit-zone'; zoneId: string };

type SeatModalState =
  | { mode: 'create-seat'; zoneId: string }
  | { mode: 'edit-seat'; zoneId: string; seatId: string };

type CriticalAction =
  | { kind: 'delete-zone'; zoneId: string; zoneName: string; seatCount: number }
  | { kind: 'delete-seat'; zoneId: string; seatId: string; seatName: string };

// Домен A раздела «Залы и ПК»: узкий список залов слева + ПОСТОЯННАЯ панель деталей выбранного
// зала справа (см. task-B2-halls-rework-brief.md — визуальная приёмка потребовала эффективный
// two-pane лейаут вместо список+закрываемый drawer: правая панель не закрывается и всегда
// показывает актуальный зал, первый зал автовыбирается на маунте и при инвалидации выбора, чтобы
// панель не пустовала). Все 6 операций (A1-A6) портированы 1:1 из
// прежней формы настроек (удалена вместе с разделом Settings) — те же клиентские вызовы,
// тот же двойной
// permission-гейт (canManageLayout проп + серверный hasPermission(nextBackend.session, ...) на
// каждый вызов), та же валидация и onFeedback pending→confirmed/failed. create/edit — в
// Dialog, удаление — через CriticalActionConfirmation, без предварительного «pending»-тоста
// на клик (современный паттерн, см. MapSidePanel: тост только вокруг реального вызова).
export function ZonesTab({
  zones,
  backend,
  canManageLayout,
  onReload,
  onFeedback
}: {
  zones: ZoneDto[];
  backend: OperatorBackendContext | null;
  canManageLayout: boolean;
  onReload: (nextBackend: OperatorBackendContext) => Promise<void>;
  onFeedback: (feedback: Feedback) => void;
}) {
  const { t } = useI18n();
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [zoneModal, setZoneModal] = useState<ZoneModalState | null>(null);
  const [seatModal, setSeatModal] = useState<SeatModalState | null>(null);
  const [criticalAction, setCriticalAction] = useState<CriticalAction | null>(null);
  const [zoneName, setZoneName] = useState('');
  const [zoneSortOrder, setZoneSortOrder] = useState('10');
  const [zoneHardware, setZoneHardware] = useState('');
  const [seatName, setSeatName] = useState('');
  const [seatSortOrder, setSeatSortOrder] = useState('10');
  const [busy, setBusy] = useState(false);
  const zoneForm = useFormErrors<'name' | 'order'>();
  const seatForm = useFormErrors<'name' | 'order'>();

  // Правая панель ПОСТОЯННАЯ (не закрывается), поэтому ей всегда нужен валидный зал: автовыбор
  // первого зала на маунте и всякий раз, когда текущий выбор пропал из выборки (удаление/reload) —
  // иначе панель пустовала бы до ручного клика.
  useEffect(() => {
    setSelectedZoneId((current) => {
      if (current && zones.some((zone) => zone.zoneId === current)) {
        return current;
      }
      return zones[0] ? zones[0].zoneId : null;
    });
  }, [zones]);

  const selectedZone = zones.find((zone) => zone.zoneId === selectedZoneId) ?? null;
  const selectedZoneSeats = selectedZone ? selectedZone.seats : [];

  const openCreateZone = () => {
    zoneForm.reset();
    setZoneName('');
    setZoneSortOrder(String((zones.length + 1) * 10));
    setZoneHardware('');
    setZoneModal({ mode: 'create-zone' });
  };
  const openEditZone = (zone: Zone) => {
    zoneForm.reset();
    setZoneName(zone.name);
    setZoneSortOrder(String(zone.sortOrder));
    setZoneHardware(zone.hardwareSummary ?? '');
    setZoneModal({ mode: 'edit-zone', zoneId: zone.zoneId });
  };
  const openCreateSeat = (zoneId: string) => {
    seatForm.reset();
    const seatCountAcrossZones = zones.reduce((sum, zone) => sum + zone.seats.length, 0);
    setSeatName(`PC-${String(seatCountAcrossZones + 1).padStart(2, '0')}`);
    setSeatSortOrder('10');
    setSeatModal({ mode: 'create-seat', zoneId });
  };
  const openEditSeat = (zoneId: string, seat: Seat) => {
    seatForm.reset();
    setSeatName(seat.name);
    setSeatSortOrder(String(seat.sortOrder));
    setSeatModal({ mode: 'edit-seat', zoneId, seatId: seat.seatId });
  };

  const submitZone = async () => {
    if (!zoneModal) return;
    const label = zoneModal.mode === 'edit-zone' ? t('op.settings.action.updateZone') : t('op.settings.action.createZone');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageLayout)) {
        throw new Error(t('op.settings.layout.error.noPermLayout'));
      }

      const name = zoneName.trim();
      const sortOrder = Number(zoneSortOrder);
      // Пустая строка — это «железо не указано», а не пустая строка в витрине клуба.
      const hardware = zoneHardware.trim() === '' ? null : zoneHardware.trim();
      if (!zoneForm.check({
        name: !name && t('op.form.nameRequired'),
        order: !Number.isInteger(sortOrder) && t('op.form.wholeNumber')
      })) {
        onFeedback(emptyFeedback);
        return;
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const zone = zoneModal.mode === 'edit-zone'
        ? await apiClients.settings.updateZone(nextBackend.branchId, zoneModal.zoneId, {
          organizationId: nextBackend.session.organizationId,
          name,
          sortOrder,
          hardwareSummary: hardware
        })
        : await apiClients.settings.createZone(nextBackend.branchId, {
          organizationId: nextBackend.session.organizationId,
          name,
          sortOrder,
          hardwareSummary: hardware
        });
      setSelectedZoneId(zone.zoneId || (zoneModal.mode === 'edit-zone' ? zoneModal.zoneId : ''));
      setZoneModal(null);
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: zoneModal.mode === 'edit-zone' ? t('op.result.zoneSaved') : t('op.result.zoneCreated', { name }) });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const submitSeat = async () => {
    if (!seatModal) return;
    const label = seatModal.mode === 'edit-seat' ? t('op.settings.action.updateSeat') : t('op.settings.action.addSeat');
    setBusy(true);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageLayout)) {
        throw new Error(t('op.settings.layout.error.noPermLayout'));
      }

      const zoneId = seatModal.zoneId.trim();
      if (!zoneId) {
        throw new Error(t('op.settings.layout.error.noZoneForSeat'));
      }

      const name = seatName.trim();
      const sortOrder = Number(seatSortOrder);
      if (!seatForm.check({
        name: !name && t('op.form.nameRequired'),
        order: !Number.isInteger(sortOrder) && t('op.form.wholeNumber')
      })) {
        onFeedback(emptyFeedback);
        return;
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      if (seatModal.mode === 'edit-seat') {
        await apiClients.settings.updateSeat(nextBackend.branchId, seatModal.seatId, {
          organizationId: nextBackend.session.organizationId,
          zoneId,
          name,
          sortOrder
        });
      } else {
        await apiClients.settings.createSeat(nextBackend.branchId, {
          organizationId: nextBackend.session.organizationId,
          zoneId,
          name,
          sortOrder
        });
      }
      setSeatModal(null);
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: seatModal.mode === 'edit-seat' ? t('op.result.seatSaved') : t('op.result.seatCreated', { name }) });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!criticalAction) return;
    const label = criticalAction.kind === 'delete-zone' ? t('op.settings.action.deleteZone') : t('op.settings.action.deleteSeat');
    setCriticalAction(null);
    onFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      if (!hasPermission(nextBackend.session, permissionNames.manageLayout)) {
        throw new Error(t('op.settings.layout.error.noPermLayout'));
      }

      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      if (criticalAction.kind === 'delete-zone') {
        await apiClients.settings.deleteZone(nextBackend.branchId, criticalAction.zoneId, nextBackend.session.organizationId);
      } else {
        await apiClients.settings.deleteSeat(nextBackend.branchId, criticalAction.seatId, nextBackend.session.organizationId);
      }
      await onReload(nextBackend);
      onFeedback({ label, state: 'confirmed', result: criticalAction.kind === 'delete-zone' ? t('op.result.zoneDeleted') : t('op.result.seatDeleted') });
    } catch (error) {
      onFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    }
  };

  const zoneRowActions = canManageLayout
    ? (zone: Zone): RowAction[] => [
      {
        id: 'rename',
        label: t('op.settings.action.updateZone'),
        icon: <Pencil size={14} aria-hidden="true" />,
        onSelect: () => openEditZone(zone)
      },
      {
        id: 'delete',
        label: t('op.settings.action.deleteZone'),
        icon: <Trash2 size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setCriticalAction({
          kind: 'delete-zone',
          zoneId: zone.zoneId,
          zoneName: zone.name || t('op.settings.layout.zoneFallback'),
          seatCount: zone.seats.length
        })
      }
    ]
    : undefined;

  const seatRowActions = (zoneId: string) => canManageLayout
    ? (seat: Seat): RowAction[] => [
      {
        id: 'rename',
        label: t('op.settings.action.updateSeat'),
        icon: <Pencil size={14} aria-hidden="true" />,
        onSelect: () => openEditSeat(zoneId, seat)
      },
      {
        id: 'delete',
        label: t('op.settings.action.deleteSeat'),
        icon: <Trash2 size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setCriticalAction({
          kind: 'delete-seat',
          zoneId,
          seatId: seat.seatId,
          seatName: seat.name || t('op.settings.layout.seatFallback')
        })
      }
    ]
    : undefined;

  // Залы и места заводит тот, у кого право на планировку; раздел открыт и технику (ради устройств),
  // и ему пустой список говорит, у кого это право, а не показывает кнопку.
  const layoutNext = (label: string, onClick: () => void): EmptyStateNext => canManageLayout
    ? { kind: 'action', label, onClick }
    : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') };

  const drawerActions: RowAction[] = selectedZone && canManageLayout
    ? [
      {
        id: 'rename',
        label: t('op.settings.action.updateZone'),
        icon: <Pencil size={14} aria-hidden="true" />,
        onSelect: () => openEditZone(selectedZone)
      },
      {
        id: 'delete',
        label: t('op.settings.action.deleteZone'),
        icon: <Trash2 size={14} aria-hidden="true" />,
        danger: true,
        onSelect: () => setCriticalAction({
          kind: 'delete-zone',
          zoneId: selectedZone.zoneId,
          zoneName: selectedZone.name || t('op.settings.layout.zoneFallback'),
          seatCount: selectedZone.seats.length
        })
      }
    ]
    : [];

  return (
    <>
      <div className="mgmt-master-detail mgmt-master-detail--nav">
        <MgmtTable<Zone>
          columns={[
            {
              key: 'zone',
              header: '',
              render: (zone) => (
                <span className="mgmt-zone-row">
                  <span>{zone.name || t('op.settings.layout.zoneFallback')}</span>
                  <span className="mgmt-count-badge">{t('op.settings.layout.seatCount', { count: zone.seats.length })}</span>
                </span>
              )
            }
          ]}
          rows={zones}
          rowKey={(zone) => zone.zoneId}
          gridTemplate={ZONES_GRID}
          selectedKey={selectedZoneId}
          onSelectRow={(zone) => setSelectedZoneId(zone.zoneId)}
          rowActions={zoneRowActions}
          toolbar={{ title: t('op.management.halls.zonesTable.title') }}
          empty={{
            icon: <Layers size={22} aria-hidden="true" />,
            title: t('op.management.halls.zonesEmpty.title'),
            description: t('op.management.halls.zonesEmpty.description'),
            next: canManageLayout ? { kind: 'formAbove' } : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') }
          }}
        />
        {/* «+ Зал» — главная кнопка вкладки, в шапке раздела; «+ ПК» остаётся у списка мест зала. */}
        {canManageLayout && (
          <ScreenAction>
            <Button variant="primary" onClick={openCreateZone}>{t('op.management.halls.addZoneCta')}</Button>
          </ScreenAction>
        )}

        {selectedZone ? (
          <MgmtDrawer
            title={selectedZone.name || t('op.settings.layout.zoneFallback')}
            subtitle={t('op.settings.layout.seatCount', { count: selectedZoneSeats.length })}
            actions={drawerActions}
          >
            <div className="mgmt-drawer-section">
              {/* Список мест — часть карточки зала, а не карточка в карточке: без своей рамки, а
                  подпись секции и «+ ПК» — одной строкой. Колонки «Порядок 10/20/30» нет: порядок
                  и так виден по порядку строк, а число сортировки человеку ничего не говорит. */}
              <MgmtTable<Seat>
                bare
                columns={[
                  { key: 'name', header: '', render: (seat) => seat.name || t('op.settings.layout.seatFallback') }
                ]}
                rows={selectedZoneSeats}
                rowKey={(seat) => seat.seatId}
                gridTemplate={SEATS_GRID}
                rowActions={seatRowActions(selectedZone.zoneId)}
                toolbar={{
                  title: t('op.management.halls.seatsSection.title'),
                  primary: canManageLayout
                    ? { label: t('op.management.halls.addSeatCta'), onClick: () => openCreateSeat(selectedZone.zoneId) }
                    : undefined
                }}
                empty={{
                  title: t('op.management.halls.seatsEmpty.title'),
                  description: t('op.management.halls.seatsEmpty.description'),
                  next: layoutNext(t('op.management.halls.addSeatCta'), () => openCreateSeat(selectedZone.zoneId))
                }}
              />
            </div>
          </MgmtDrawer>
        ) : (
          <div className="mgmt-detail-empty">
            {/* «Создайте первый зал» — просьба к тому, кто может; технику, которому раздел открыт ради
                устройств, говорим, что залов нет и кто их заводит. */}
            <EmptyState
              icon={<Layers size={22} aria-hidden="true" />}
              title={canManageLayout ? t('op.management.halls.noZones.title') : t('op.management.halls.zonesEmpty.title')}
              description={canManageLayout ? t('op.management.halls.noZones.description') : t('op.management.halls.zonesEmpty.description')}
              next={layoutNext(t('op.management.halls.addZoneCta'), openCreateZone)}
            />
          </div>
        )}
      </div>

      {zoneModal && (
        <Dialog
          title={zoneModal.mode === 'edit-zone' ? t('op.management.halls.zoneModal.editTitle') : t('op.management.halls.zoneModal.createTitle')}
          onClose={() => setZoneModal(null)}
          closeDisabled={busy}
        >
          <form className="mgmt-form" {...zoneForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitZone(); }}>
            <div className="mgmt-form-grid">
              <label>{t('op.settings.layout.zoneName')}
                <input {...zoneForm.fieldProps('name')} value={zoneName} placeholder={t('op.settings.placeholder.zoneName')} maxLength={NameLimits.ZoneNameMax} onChange={(event) => setZoneName(event.currentTarget.value)} autoFocus />{zoneForm.note('name')}
              </label>
              <label>{t('op.settings.layout.zoneOrder')}
                <input {...zoneForm.fieldProps('order')} inputMode="numeric" value={zoneSortOrder} onChange={(event) => setZoneSortOrder(event.currentTarget.value)} />{zoneForm.note('order')}
              </label>
              <label className="mgmt-form-wide">{t('op.settings.layout.zoneHardware')}
                <input
                  value={zoneHardware}
                  maxLength={200}
                  placeholder={t('op.settings.layout.zoneHardwarePlaceholder')}
                  onChange={(event) => setZoneHardware(event.currentTarget.value)}
                />
                <span className="club-field-hint">{t('op.settings.layout.zoneHardwareHint')}</span>
              </label>
            </div>
            <div className="mgmt-form-actions">
              <Button onClick={() => setZoneModal(null)} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {zoneModal.mode === 'edit-zone' ? t('op.settings.action.updateZone') : t('op.settings.layout.createZoneBtn')}
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {seatModal && (
        <Dialog
          title={seatModal.mode === 'edit-seat' ? t('op.management.halls.seatModal.editTitle') : t('op.management.halls.seatModal.createTitle')}
          onClose={() => setSeatModal(null)}
          closeDisabled={busy}
        >
          <form className="mgmt-form" {...seatForm.formProps} onSubmit={(event) => { event.preventDefault(); void submitSeat(); }}>
            <div className="mgmt-form-grid">
              <label>{t('op.settings.layout.seatName')}
                <input {...seatForm.fieldProps('name')} value={seatName} maxLength={NameLimits.SeatNameMax} onChange={(event) => setSeatName(event.currentTarget.value)} autoFocus />{seatForm.note('name')}
              </label>
              <label>{t('op.settings.layout.seatOrder')}
                <input {...seatForm.fieldProps('order')} inputMode="numeric" value={seatSortOrder} onChange={(event) => setSeatSortOrder(event.currentTarget.value)} />{seatForm.note('order')}
              </label>
            </div>
            <div className="mgmt-form-actions">
              <Button onClick={() => setSeatModal(null)} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {seatModal.mode === 'edit-seat' ? t('op.settings.action.updateSeat') : t('op.settings.layout.addSeatBtn')}
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {criticalAction?.kind === 'delete-zone' && (
        <CriticalActionConfirmation
          title={t('op.settings.layout.confirmDeleteZone.title')}
          detail={`${criticalAction.zoneName} · ${t('op.settings.layout.seatCount', { count: criticalAction.seatCount })}`}
          impact={t('op.settings.layout.confirmDeleteZone.impact')}
          confirmLabel={t('op.settings.layout.confirmDeleteZone.confirm')}
          onCancel={() => setCriticalAction(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {criticalAction?.kind === 'delete-seat' && (
        <CriticalActionConfirmation
          title={t('op.settings.layout.confirmDeleteSeat.title')}
          detail={criticalAction.seatName}
          impact={t('op.settings.layout.confirmDeleteSeat.impact')}
          confirmLabel={t('op.settings.layout.confirmDeleteSeat.confirm')}
          onCancel={() => setCriticalAction(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </>
  );
}
