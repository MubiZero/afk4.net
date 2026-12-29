import { Suspense, type ComponentProps } from 'react';
import { useI18n } from '@afk4/i18n';
import type { OperatorAuthSession } from './authClient';
import type { OperatorFloorMapState } from './floorMapState';
import type { MapFilterId, OperatorBackendContext, WorkspaceId } from './operatorTypes';
import { MapWorkspace } from './MapWorkspace';
import { lazyWorkspace } from './lazyWorkspace';
import { WorkspaceLoading } from './WorkspaceLoading';
import { ErrorBoundary } from '@afk4/ui/react';

// Карта открывается первой и грузится сразу; остальные разделы подгружаются при первом заходе.
const BackendBookingWorkspace = lazyWorkspace(() => import('./BackendBookingWorkspace').then((m) => ({ default: m.BackendBookingWorkspace })));
const CashWorkspace = lazyWorkspace(() => import('./cash/CashWorkspace').then((m) => ({ default: m.CashWorkspace })));
const BackendPlayersWorkspace = lazyWorkspace(() => import('./BackendPlayersWorkspace').then((m) => ({ default: m.BackendPlayersWorkspace })));
const StockWorkspace = lazyWorkspace(() => import('./stock/StockWorkspace').then((m) => ({ default: m.StockWorkspace })));
const ManagementWorkspace = lazyWorkspace(() => import('./management/ManagementWorkspace').then((m) => ({ default: m.ManagementWorkspace })));
const NetworkWorkspace = lazyWorkspace(() => import('./network/NetworkWorkspace').then((m) => ({ default: m.NetworkWorkspace })));
const ReportsWorkspace = lazyWorkspace(() => import('./reports/ReportsWorkspace').then((m) => ({ default: m.ReportsWorkspace })));

// Маршрутизатор контента: какой экран показать под активным workspace. Обёрнут в
// ErrorBoundary с key={workspace} — переключение раздела сбрасывает границу ошибок.
// Состояние и данные шелл прокидывает пропсами; маршрутизатор сам ничего не загружает.
export function WorkspaceRouter({
  workspace,
  session,
  backend,
  currencyCode,
  displayedFloorMap,
  actionsEnabled,
  shiftClosed,
  selectedSeatId,
  mapFilter,
  offlineActionAudit,
  onSelectSeat,
  onStartSeat,
  onFilterChange,
  onPcControlAction,
  onResolveAssistance,
  onSeatAction,
  onNavigate,
  onOpenSeat,
  openClient,
  openReservation,
  openReceipt,
  openOrder,
  onShiftStateChanged,
  onStartDialogOpen
}: {
  workspace: WorkspaceId;
  session: OperatorAuthSession | null;
  backend: OperatorBackendContext | null;
  currencyCode: string;
  displayedFloorMap: OperatorFloorMapState;
  actionsEnabled: boolean;
  shiftClosed?: boolean;
  selectedSeatId: string;
  mapFilter: MapFilterId;
  offlineActionAudit: string[];
  onSelectSeat: (seatId: string) => void;
  onStartSeat?: (seatId: string) => void;
  onFilterChange: (filter: MapFilterId) => void;
  onPcControlAction: ComponentProps<typeof MapWorkspace>['onPcControlAction'];
  onResolveAssistance: ComponentProps<typeof MapWorkspace>['onResolveAssistance'];
  onSeatAction: ComponentProps<typeof MapWorkspace>['onSeatAction'];
  onNavigate: (workspace: WorkspaceId) => void;
  onOpenSeat: (seatId: string) => void;
  // Что открыть в разделе: выбор из командной палитры. null — обычный заход.
  openClient?: { playerAccountId: string; search: string } | null;
  openReservation?: { reservationId: string; startsAtUtc: string | null } | null;
  openReceipt?: { receiptId: string } | null;
  openOrder?: { orderId: string } | null;
  onShiftStateChanged?: () => void;
  onStartDialogOpen?: () => void;
}) {
  const { t } = useI18n();
  return (
    <ErrorBoundary key={workspace} className="workspace-crash" message={t('op.shell.workspaceError')}>
      <Suspense fallback={<WorkspaceLoading />}>
        {workspace === 'map' && (
          <MapWorkspace
            floorMap={displayedFloorMap}
            session={session}
            actionsEnabled={actionsEnabled}
            shiftClosed={shiftClosed}
            selectedSeatId={selectedSeatId}
            activeFilter={mapFilter}
            offlineActionAudit={offlineActionAudit}
            onSelectSeat={onSelectSeat}
            onStartSeat={onStartSeat}
            onFilterChange={onFilterChange}
            onPcControlAction={onPcControlAction}
            onResolveAssistance={onResolveAssistance}
            onSeatAction={onSeatAction}
          />
        )}
        {workspace === 'dashboard' && (
          <ReportsWorkspace
            backend={backend}
            currencyCode={currencyCode}
            onNavigate={onNavigate}
            onOpenSeat={onOpenSeat}
          />
        )}
        {workspace === 'booking' && (
          <BackendBookingWorkspace
            floorMap={displayedFloorMap}
            backend={backend}
            currencyCode={currencyCode}
            onOpenSeat={onOpenSeat}
            openReservation={openReservation}
            shiftClosed={shiftClosed}
            onStartDialogOpen={onStartDialogOpen}
            isOffline={displayedFloorMap.isOffline}
          />
        )}
        {workspace === 'cash' && (
          <CashWorkspace
            currencyCode={currencyCode}
            backend={backend}
            session={session}
            openReceipt={openReceipt}
            openOrder={openOrder}
            onShiftStateChanged={onShiftStateChanged}
          />
        )}
        {workspace === 'stock' && <StockWorkspace currencyCode={currencyCode} backend={backend} session={session} />}
        {workspace === 'players' && (
          <BackendPlayersWorkspace currencyCode={currencyCode} backend={backend} openClient={openClient} isOffline={displayedFloorMap.isOffline} />
        )}
        {workspace === 'management' && (
          <ManagementWorkspace backend={backend} session={session} currencyCode={currencyCode} />
        )}
        {workspace === 'network' && <NetworkWorkspace backend={backend} />}
      </Suspense>
    </ErrorBoundary>
  );
}
