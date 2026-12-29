import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '@afk4/i18n';
import { PanelI18nProvider } from './PanelI18nProvider';
import { projectOperatorError } from './apiErrors';
import { checkStaffInviteCode, refreshOperatorSession, staffSignInNextStep } from './authClient';
import { ConnectionResolutionScreen } from './ConnectionResolutionScreen';
import { getOperatorConfig } from './operatorConfig';
import { navSections, type NavSection } from './operatorData';
import { useActiveBranch } from './branches/useActiveBranch';
import { BranchSwitcher } from './branches/BranchSwitcher';
import { useBranchDirectory } from './branches/useBranchDirectory';
import { AccountPanel } from './AccountPanel';
import { MapSidePanel } from './MapSidePanel';
import { ContextPanel } from './ContextPanel';
import { CommandPalette } from './CommandPalette';
import { ForgotPassword } from './ForgotPassword';
import { WindowResizeHandles } from './WindowChrome';
import { SignInScreen } from './SignInScreen';
import { BlockedOrganizationScreen } from './BlockedOrganizationScreen';
import {
  clearSupportSession,
  endSupportSession,
  isSupportSessionExpired,
  readSupportSession,
  supportOperatorSession
} from './support/supportSession';
import { supportVisibleWorkspaces } from './support/supportWorkspaces';
import { SupportModeBanner } from './support/SupportModeBanner';
import { BillingStatusBanner } from './billing/BillingStatusBanner';
import { DemoBanner } from './demo/DemoBanner';
import { useBillingStatus } from './billing/useBillingStatus';
import { ClubSuspendedContext, useClubStatus } from './billing/clubStatus';
import { ClubStatusBanner } from './billing/ClubStatusBanner';
import { SupportEndedScreen } from './support/SupportEndedScreen';
import { SUPPORT_REVOKED_EVENT } from './platformApi';
import { PostAuthShiftGate } from './PostAuthShiftGate';
import { NoActiveBranchScreen } from './NoActiveBranchScreen';
import { ShellHeader } from './ShellHeader';
import {
  PlatformMessageBanner,
  PlatformMessagesButton,
  PlatformMessagesHistory,
  usePlatformMessages
} from './PlatformMessageBanner';
import { WorkspaceRail } from './WorkspaceRail';
import { WorkspaceRouter } from './WorkspaceRouter';
import { ShellStatusBar } from './ShellStatusBar';
import { useOperatorAuth } from './useOperatorAuth';
import { useShellData } from './useShellData';
import { useOperatorRealtime } from './useOperatorRealtime';
import { usePlayersPreload } from './usePlayersPreload';
import { useOperatorConnection } from './useOperatorConnection';
import { usePostAuthShiftGate } from './usePostAuthShiftGate';
import { dropNavigationRequest, setNavigationGuard, subscribeNavigation } from './navigationIntent';
import { hasUnsavedChanges } from './unsavedChanges';
import { clearStockDrafts } from './stock/stockDrafts';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { allowedManagementDestinations } from './management/managementNav';
import { allowedNetworkDestinations } from './network/networkNav';
import { allowedReportsDestinations } from './reports/reportsNav';
import { useFloorMap } from './useFloorMap';
import { floorActionsEnabled, seatStatusLabel } from './floorMapState';
import { OfflineDeskProvider, useOfflineDesk, withOfflineSessions } from './offline/useOfflineDesk';
import { OfflineSeatActions } from './offline/OfflineSeatActions';
import { useHotkeys } from './useHotkeys';
import { ToastProvider, usePolling } from '@afk4/ui/react';
import type {
  AuthStatus,
  WorkspaceId,
  MapFilterId,
  OperatorBackendContext
} from './operatorTypes';
import {
  permissionNames,
  hasPermission,
  canOpenWorkspace,
  workspaceIds
} from './operatorPermissions';
import {
  operatorDisplayNameLabel,
  shellShiftBadge,
  mapRefreshMs,
  shouldShowBillingBanner,
  resolveActiveBranchId,
  createAuthenticatedOperatorClients
} from './operatorHelpers';


export function App() {
  return (
    <PanelI18nProvider>
      <ToastProvider>
        <AppInner />
      </ToastProvider>
    </PanelI18nProvider>
  );
}

function AppInner() {
  const { t, locale } = useI18n();
  const baseConfig = getOperatorConfig();
  const {
    config,
    connectionResolver,
    needsConnectionResolution,
    isConnectionLoading,
    blockedResolution,
    handleConnectionResolved,
    handleChangeConnection
  } = useOperatorConnection(baseConfig);
  const [workspace, setWorkspace] = useState<WorkspaceId>('map');
  const [mapFilter, setMapFilter] = useState<MapFilterId>('all');
  const [workspaceFeedback, setWorkspaceFeedback] = useState<string | null>(null);
  // Номер, набранный на входе, едет в «Забыли ПИН-код?» — второй раз его не набирают.
  const [forgotPhone, setForgotPhone] = useState<string | null>(null);
  const {
    authStatus: staffAuthStatus,
    authSession: staffAuthSession,
    authError,
    authView,
    setAuthView,
    setAuthSession,
    setAuthStatus,
    setAuthError,
    chooseClub,
    handleSignInByPhone,
    handleSignInByLogin,
    handleAcceptInvite,
    handleChooseClub,
    cancelChooseClub,
    handleSignOut
  } = useOperatorAuth(config, {
    onSignedIn: () => setWorkspaceFeedback(null),
    onSignedOut: () => setWorkspaceFeedback(null)
  });
  // Support mode (platform staff impersonating this organization via a time-boxed grant, see
  // support/supportSession.ts) adapts to the SAME rendering path a staff sign-in takes — not a
  // parallel shell — by overriding what `authStatus`/`authSession` resolve to for the rest of this
  // component. `supportOperatorSession` is the one place that builds the adapted session; everything
  // below (floor map, realtime, shift gate, permission checks, the shell itself) stays unaware that
  // this isn't an ordinary staff login. The grant's `writableAreas` DO further restrict which rail
  // workspaces show up (`supportVisibleWorkspaceIds`/`isWorkspaceOpen` below, mapped in
  // support/supportWorkspaces.ts) — that's on top of, not instead of, permission checks: the server
  // still enforces the real boundary per endpoint regardless of what this client shows.
  //
  // Read once via a lazy initializer, not on every render: sessionStorage doesn't change under us
  // during this component's lifetime (nothing in this task writes to it after mount), and reading —
  // then adapting — it fresh on every render would hand every downstream effect a brand-new
  // `authSession` object each time, which several of them key their dependency arrays on. That's an
  // infinite render loop, not a style nitpick — floor map/realtime/shell-data effects would re-fire
  // every render forever.
  // A setter (not just the lazy-initialized value) so exiting support mode can drop the override
  // and fall back to `staffAuthStatus`/`staffAuthSession` in place, without a full page reload.
  const [activeSupportSession, setActiveSupportSession] = useState(() => {
    const session = readSupportSession();
    return session !== null && !isSupportSessionExpired(session) ? session : null;
  });
  const supportAuthSession = useMemo(
    () => activeSupportSession !== null ? supportOperatorSession(activeSupportSession) : null,
    [activeSupportSession]
  );
  const authStatus: AuthStatus = activeSupportSession !== null ? 'signed-in' : staffAuthStatus;
  const authSession = supportAuthSession ?? staffAuthSession;
  // Which rail workspaces the support grant's writableAreas actually unlock (see
  // support/supportWorkspaces.ts) — `null` outside support mode means "no extra restriction",
  // ordinary permission-based visibility keeps deciding on its own.
  const supportVisibleWorkspaceIds = useMemo(
    () => activeSupportSession !== null ? supportVisibleWorkspaces(activeSupportSession.writableAreas) : null,
    [activeSupportSession]
  );
  const isWorkspaceOpen = useCallback(
    (workspaceId: WorkspaceId) =>
      canOpenWorkspace(authSession, workspaceId)
      && (supportVisibleWorkspaceIds === null || supportVisibleWorkspaceIds.has(workspaceId)),
    [authSession, supportVisibleWorkspaceIds]
  );
  // Ends the support session: best-effort revoke on the server (see supportSession.ts), then
  // always clear the local grant and drop the override regardless of whether the network call
  // succeeded — a failed DELETE must never strand someone inside a support-mode tab they can't
  // leave. Also the countdown's onExpired: a grant that ran out gets the exact same treatment.
  const handleExitSupportMode = useCallback(() => {
    const session = activeSupportSession;
    if (session === null) {
      return;
    }
    void endSupportSession(config.platformBaseUrl, session.sessionToken).catch(() => {
      // Revoke failed (network hiccup, already-expired grant, ...) — the finally below still gets
      // the person out of support mode locally, which is what matters from here.
    }).finally(() => {
      clearSupportSession();
      setActiveSupportSession(null);
    });
  }, [activeSupportSession, config.platformBaseUrl]);
  // Отозванный доступ поддержки: раньше вкладка жила дальше, с отсчётом времени и картой из кэша.
  const [supportEnded, setSupportEnded] = useState(false);
  useEffect(() => {
    if (activeSupportSession === null) return undefined;
    const end = () => setSupportEnded(true);
    window.addEventListener(SUPPORT_REVOKED_EVENT, end);
    return () => window.removeEventListener(SUPPORT_REVOKED_EVENT, end);
  }, [activeSupportSession]);
  const closeSupportMode = () => {
    clearSupportSession();
    setActiveSupportSession(null);
    setSupportEnded(false);
  };
  const [accountPanelOpen, setAccountPanelOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Уход с несохранённой формы ждёт ответа: что сделать, если человек согласен бросить правки.
  const [pendingLeave, setPendingLeave] = useState<{ go: () => void } | null>(null);
  const leave = useCallback((go: () => void) => {
    if (hasUnsavedChanges()) setPendingLeave({ go });
    else go();
  }, []);
  // Человек, выбранный в палитре: раздел клиентов открывается сразу на его карточке, а не на
  // первом попавшемся. Строка поиска едет вместе с ним — иначе его не оказалось бы в списке.
  const [openClient, setOpenClient] = useState<{ playerAccountId: string; search: string } | null>(null);
  // Бронь и чек из палитры: экран брони показывает один день, поэтому вместе с бронью едет её
  // время; чек открывается по идентификатору — лента смены его может и не содержать.
  const [openReservation, setOpenReservation] = useState<{ reservationId: string; startsAtUtc: string | null } | null>(null);
  const [openReceipt, setOpenReceipt] = useState<{ receiptId: string } | null>(null);
  // Заказ бара: каждый выбор в палитре — новый объект, и тот же заказ, выбранный снова, открывается снова.
  const [openOrder, setOpenOrder] = useState<{ orderId: string } | null>(null);
  // Токен «открыть запуск сессии» — растёт по клику на «+» свободной плитки; боковая панель
  // реагирует на изменение и открывает старт-диалог для выбранного места.
  const [startSeatToken, setStartSeatToken] = useState(0);
  // ⌘K / Ctrl+K открывают палитру даже из поля ввода (allowInInputs). Биндинги мемоизированы —
  // useHotkeys пересоздаёт слушатель только при смене массива.
  // Поверх открытого окна поиск не встаёт: переход по нему снёс бы набранное в окне.
  const paletteHotkeys = useMemo(() => {
    const openPalette = () => {
      if (document.querySelector('[aria-modal="true"]') === null) setPaletteOpen(true);
    };
    return [
      { key: 'k', ctrl: true, allowInInputs: true, onTrigger: openPalette },
      { key: 'k', meta: true, allowInInputs: true, onTrigger: openPalette }
    ];
  }, []);
  useHotkeys(paletteHotkeys);
  // Bumped by the realtime hook to make the shell KPIs reconcile event-driven instead of polled.
  const [shellReconcileSignal, setShellReconcileSignal] = useState(0);
  // Реактивный выбор филиала (мульти-филиальность): свитчер в шапке меняет `chosenBranchId`
  // (персистится в localStorage), который перебивает и session.activeBranchId, и config.branchId.
  const { activeBranchId: chosenBranchId, select: selectBranch } = useActiveBranch(authSession?.branchIds ?? []);
  const activeBranchId = authSession === null
    ? null
    : resolveActiveBranchId(authSession, config.branchId, chosenBranchId ?? undefined);
  const backendContext: OperatorBackendContext | null = useMemo(
    () => authSession !== null && activeBranchId !== null
      ? { config, session: authSession, branchId: activeBranchId }
      : null,
    [config, authSession, activeBranchId]
  );
  // Имена филиалов для свитчера — подгружаются по branchIds сессии, независимо от того, сколько
  // их (сам свитчер решает, показываться ли, по количеству). Фолбэк на branchId внутри хука —
  // сбой одного профиля не валит весь список.
  const getBranchProfileName = useCallback(async (branchId: string, signal: AbortSignal) => {
    if (authSession === null) {
      throw new Error('not signed in');
    }
    const profile = await createAuthenticatedOperatorClients(config, authSession, signal).settings.getBranchProfile(branchId);
    return { name: typeof profile.name === 'string' ? profile.name : '' };
  }, [config, authSession]);
  const branchDirectory = useBranchDirectory(getBranchProfileName, authSession?.branchIds ?? []);
  const clubStatus = useClubStatus(authStatus, authSession, config);
  const clubSuspended = clubStatus !== null;
  const shiftGate = usePostAuthShiftGate({
    authStatus,
    backend: backendContext,
    t
  });
  // Открыть смену приостановленному клубу нельзя: ворота смены заперли бы его перед кнопкой,
  // которая откажет, а идущие сеансы так и остались бы нерассчитанными.
  const workspaceAllowed = shiftGate.status === 'ready'
    || shiftGate.status === 'not-required'
    || clubSuspended;
  const operationalAuthStatus = workspaceAllowed ? authStatus : 'checking';
  const {
    floorMap,
    floorMapRef,
    displayedFloorMap,
    selectedSeat,
    setSelectedSeatId,
    setFloorMap,
    offlineActionAudit,
    reloadFloorMap,
    handleSeatAction,
    handleResolveAssistance,
    handlePcControlAction
  } = useFloorMap({
    config,
    t,
    authStatus: operationalAuthStatus,
    authSession,
    activeBranchId,
    backendContext,
    setAuthSession,
    setAuthStatus,
    setAuthError
  });
  // Касса без связи (docs/roadmap/offline-front-desk.md): гости, посаженные по журналу, занимают места
  // на карте, пока сервер о них не знает.
  const offlineDesk = useOfflineDesk({
    backend: backendContext,
    isOffline: floorMap.isOffline,
    canSeat: hasPermission(authSession, permissionNames.startSession),
    cash: {
      sell: hasPermission(authSession, permissionNames.createPosSale) && hasPermission(authSession, permissionNames.payPosSale),
      openShift: hasPermission(authSession, permissionNames.openShift),
      closeShift: hasPermission(authSession, permissionNames.closeShift),
      closeOwnShift: hasPermission(authSession, permissionNames.closeOwnShift)
    }
  });
  const offlineGuestLabel = t('op.offline.guest');
  const mapForDisplay = floorMap.isOffline
    ? { ...displayedFloorMap, seats: withOfflineSessions(displayedFloorMap.seats, offlineDesk.sessionsBySeat, offlineGuestLabel, seatStatusLabel('active', t)) }
    : displayedFloorMap;
  const seatForPanel = selectedSeat === null ? null : mapForDisplay.seats.find((seat) => seat.id === selectedSeat.id) ?? selectedSeat;
  const { realtimeState, realtimeError } = useOperatorRealtime({
    authStatus: operationalAuthStatus,
    authSession,
    config,
    activeBranchId,
    t,
    floorMapRef,
    setFloorMap,
    setSelectedSeatId,
    onShellReconcile: () => setShellReconcileSignal((signal) => signal + 1)
  });
  const { shellCurrentShift, shellDashboardSummary, shellLoadStatus, shellLoadError, shellShiftClosed } = useShellData(
    operationalAuthStatus,
    authSession,
    config,
    t,
    shellReconcileSignal,
    activeBranchId
  );
  // Залы, места и привязки меняют в Управлении (и на соседнем ПК), а смену открывают в Кассе —
  // событий об этом в канале нет. Возврат на «Карту» перечитывает и зал, и смену.
  const refreshShellData = useCallback(() => setShellReconcileSignal((signal) => signal + 1), []);
  const previousViewRef = useRef({ workspace, locale });
  useEffect(() => {
    const previous = previousViewRef.current;
    previousViewRef.current = { workspace, locale };
    const enteredMap = workspace === 'map' && previous.workspace !== 'map';
    // Подписи мест («Свободно», «Нет ПК») складываются при загрузке карты: сменили язык — перечитать.
    if (!enteredMap && previous.locale === locale) return;
    reloadFloorMap();
    refreshShellData();
    // reloadFloorMap — новая функция на каждый рендер; повод здесь только раздел и язык.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, locale]);
  usePolling(() => {
    if (workspace === 'map' && operationalAuthStatus === 'signed-in' && !floorMap.isOffline) reloadFloorMap();
    // Раз в минуту: о том, что ПК не ответил на команду, событий в канале нет — это видно только
    // из перечитанной карты (сервер ждёт ответа минуту).
  }, mapRefreshMs);
  // Прогрев кэша клиентов при входе → первый заход в «Клиенты» мгновенный (как заранее загруженный зал).
  usePlayersPreload(operationalAuthStatus, authSession, config, t, activeBranchId);
  // Задолженность перед платформой — привязана к РЕАЛЬНОМУ логину сотрудника клуба
  // (staffAuthSession/staffAuthStatus), не к адаптированной под саппорт-сессию `authSession`: под
  // саппортом тот же долг уже виден платформенному сотруднику в его собственной панели, и лишний
  // запрос отсюда никому не нужен.
  const billingStatus = useBillingStatus(staffAuthStatus, staffAuthSession, config);
  const showBillingBanner = shouldShowBillingBanner(activeSupportSession !== null, billingStatus);
  const platformMessages = usePlatformMessages(backendContext);
  const [messagesHistoryOpen, setMessagesHistoryOpen] = useState(false);
  const canUsePcControl = (hasPermission(authSession, permissionNames.viewDiagnostics)
    && hasPermission(authSession, permissionNames.viewDeviceDetail))
    || hasPermission(authSession, permissionNames.dispatchDeviceCommand);
  const shellShift = shellShiftBadge(shellCurrentShift, shellDashboardSummary, shellLoadStatus, shellLoadError, t);

  useEffect(() => {
    if (authStatus !== 'signed-in' || authSession === null) {
      return;
    }

    if (!isWorkspaceOpen(workspace)) {
      setWorkspace(workspaceIds.find(isWorkspaceOpen) ?? 'map');
    }
    // activeBranchId: после смены филиала доступные разделы могут отличаться — увести с
    // недоступного воркспейса, а не оставить на разделе, к которому больше нет доступа.
  }, [authStatus, authSession, workspace, activeBranchId, isWorkspaceOpen]);

  // Владелец и управляющий начинают с «Сегодня» (дела дня и запуск клуба), а не с карты: за
  // стойкой они не стоят. Администратор, как и раньше, сразу на карте. Один раз на вход
  // сотрудника: потом человек ходит сам, и обновление сессии его не дёргает.
  const landedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (authStatus !== 'signed-in' || authSession === null) {
      landedForRef.current = null;
      return;
    }
    if (landedForRef.current === authSession.staffUserId) return;
    landedForRef.current = authSession.staffUserId;
    const runsTheClub = (authSession.roleNames ?? []).some((role) => role === 'organization_owner' || role === 'branch_manager');
    if (runsTheClub && isWorkspaceOpen('dashboard')) {
      setWorkspace('dashboard');
    }
  }, [authStatus, authSession, isWorkspaceOpen]);

  useEffect(() => setNavigationGuard((intent) => {
    if (!isWorkspaceOpen(intent.workspace)) return false;
    if (intent.destination === undefined) return true;
    if (intent.workspace === 'management') return allowedManagementDestinations(authSession).some((item) => item.id === intent.destination);
    if (intent.workspace === 'network') return allowedNetworkDestinations(authSession).some((item) => item.id === intent.destination);
    if (intent.workspace === 'dashboard') return allowedReportsDestinations(authSession).some((item) => item.id === intent.destination);
    return true;
  }), [isWorkspaceOpen, authSession]);

  // Переход из пустого экрана, «Сегодня» или списка запуска: раздел переключаем здесь, подраздел
  // забирает сам экран (navigationIntent). Нет права на раздел: остаёмся, как при клике в рейле.
  useEffect(() => subscribeNavigation((intent) => {
    if (!isWorkspaceOpen(intent.workspace)) return;
    const go = () => {
      setWorkspaceFeedback(null);
      setWorkspace(intent.workspace);
    };
    // Переход внутри того же раздела спрашивает сам раздел.
    if (intent.workspace === workspace) go();
    else leave(go);
  }), [isWorkspaceOpen, workspace, leave]);

  const handleWorkspaceNavigation = async (
    workspaceId: WorkspaceId,
    label: string,
    isAllowed: boolean
  ) => {
    if (isAllowed) {
      setWorkspaceFeedback(null);
      setWorkspace(workspaceId);
      return;
    }

    try {
      const refreshedSession = await refreshOperatorSession();
      setAuthSession(refreshedSession);
      if (canOpenWorkspace(refreshedSession, workspaceId)) {
        setWorkspaceFeedback(null);
        setWorkspace(workspaceId);
        return;
      }

      setWorkspaceFeedback(t('op.shell.err.noPermNav', { label }));
    } catch (error) {
      setWorkspaceFeedback(t('op.shell.err.navRefreshFailed', { label, detail: projectOperatorError(error, t).detail }));
    }
  };

  // «Проверить снова» на экране без филиала: сервер отдаёт филиалы сотрудника при обновлении
  // сессии, так что назначение, сделанное владельцем, подхватывается без повторного входа.
  const handleRecheckBranch = async () => {
    const refreshedSession = await refreshOperatorSession();
    setAuthSession(refreshedSession);
    return refreshedSession.branchIds.length > 0;
  };

  // Клик по кнопке раздела в рельсе. Если мы уже внутри раздела — ничего не делаем (вкладки сами
  // переключают экраны). Иначе открываем первую доступную вкладку; если прав нет ни на одну —
  // прогоняем через handleWorkspaceNavigation, чтобы сработал refresh-прав + понятный feedback.
  const handleSectionNavigation = (section: NavSection) => {
    if (section.items.some((item) => item.id === workspace)) {
      return;
    }
    const allowedItem = section.items.find((item) => isWorkspaceOpen(item.id));
    const target = allowedItem ?? section.items[0];
    leave(() => void handleWorkspaceNavigation(target.id, t(target.labelKey), allowedItem != null));
  };

  const signOut = () => leave(() => {
    clearStockDrafts();
    handleSignOut();
  });

  const handleOpenSeat = (seatId: string) => {
    setSelectedSeatId(seatId);
    setWorkspace('map');
  };

  // Клик по «+» свободной плитки: выбрать место, остаться на карте и открыть запуск сессии.
  const handleStartSeat = (seatId: string) => {
    setSelectedSeatId(seatId);
    setWorkspace('map');
    setStartSeatToken((value) => value + 1);
  };

  if (supportEnded) {
    return <SupportEndedScreen onClose={closeSupportMode} />;
  }

  if (blockedResolution !== null) {
    return (
      <BlockedOrganizationScreen
        resolution={blockedResolution}
        onChangeConnection={handleChangeConnection}
      />
    );
  }

  if (authStatus === 'signed-out' && needsConnectionResolution && !isConnectionLoading) {
    return (
      <ConnectionResolutionScreen
        resolver={connectionResolver}
        onResolved={handleConnectionResolved}
      />
    );
  }

  if (authStatus !== 'signed-in' || authSession === null) {
    if (authView === 'forgot') {
      return <ForgotPassword initialPhone={forgotPhone} onBackToSignIn={() => setAuthView('signIn')} />;
    }
    return (
      <SignInScreen
        config={config}
        authStatus={authStatus}
        hostError={authError}
        chooseClub={chooseClub}
        actions={{
          nextStep: staffSignInNextStep,
          signInByPhone: handleSignInByPhone,
          signInByLogin: handleSignInByLogin,
          checkInviteCode: checkStaffInviteCode,
          acceptInvite: handleAcceptInvite
        }}
        onChooseClub={handleChooseClub}
        onCancelChooseClub={cancelChooseClub}
        onForgotPassword={(localPhone) => {
          setForgotPhone(localPhone);
          setAuthView('forgot');
        }}
      />
    );
  }

  // Без активного филиала оболочке нечего показать: зал, касса, брони и настройки клуба живут
  // внутри филиала. Причину называет один экран, а не каждая форма по отдельности. Стоит до
  // ворот смены: смену открывают в филиале.
  if (activeBranchId === null) {
    return activeSupportSession !== null ? (
      <NoActiveBranchScreen mode="support" onLeave={handleExitSupportMode} />
    ) : (
      <NoActiveBranchScreen mode="staff" onRecheck={handleRecheckBranch} onLeave={handleSignOut} />
    );
  }

  if (!workspaceAllowed) {
    return (
      <PostAuthShiftGate
        controller={shiftGate}
        backend={backendContext}
        organizationId={authSession.organizationId}
        currencyCode={config.currencyCode}
        onSignOut={handleSignOut}
      />
    );
  }

  const activeSection = navSections.find((section) => section.items.some((item) => item.id === workspace)) ?? navSections[0];
  const activeVisibleItems = activeSection.items.filter((item) => isWorkspaceOpen(item.id));
  const showWorkspaceTabs = activeVisibleItems.length > 1;
  const hasContextContent = workspace === 'map' && selectedSeat !== null;
  // Панель места — Inspector кита: его ширина и отступ 10px справа от края окна.
  const contextCol = hasContextContent ? 'calc(var(--inspector-w) + 10px)' : '0px';
  const actionsEnabled = floorActionsEnabled(floorMap);
  // Без связи смену знает касса у стойки, а не этот ответ.
  const shiftClosed = shellShiftClosed && !floorMap.isOffline;
  // Сессия поддержки приходит с именем, которое сервер записал по-русски («Поддержка
  // платформы»): в английском и таджикском окне оно оставалось русской строкой в трёх местах
  // сразу — в рельсе, в панели аккаунта и в строке состояния.
  const operatorDisplayName = authSession.isSupportSession === true
    ? t('op.helper.staff.platformSupport')
    : operatorDisplayNameLabel(authSession.displayName, t);
  const operatorRoleNames = authSession.isSupportSession === true
    ? [t('op.helper.staff.platformSupport')]
    : authSession.roleNames ?? [];
  // Строка состояния показывает имя как есть — кроме сессии поддержки, у которой имени нет:
  // там стоит подпись роли, и она должна быть на языке окна.
  const operatorStatusName = authSession.isSupportSession === true
    ? t('op.helper.staff.platformSupport')
    : authSession.displayName;

  return (
    <>
      {baseConfig.demo === true ? (
        <DemoBanner />
      ) : activeSupportSession !== null ? (
        <SupportModeBanner session={activeSupportSession} onExit={handleExitSupportMode} />
      ) : clubStatus !== null ? (
        <ClubStatusBanner status={clubStatus} />
      ) : billingStatus !== null && showBillingBanner ? (
        <BillingStatusBanner status={billingStatus} />
      ) : (
        // Третьей в том же слоте и с наименьшим приоритетом: саппорт-сессия и долг перед
        // платформой важнее объявления. Постоянный вход в сообщения — кнопка в шапке, поэтому
        // уступленный слот ничего не прячет насовсем.
        <PlatformMessageBanner state={platformMessages} onOpenHistory={() => setMessagesHistoryOpen(true)} />
      )}
      <ClubSuspendedContext.Provider value={clubSuspended}>
      <div
        className="operator-shell"
        style={{
          '--shell-tabstrip': showWorkspaceTabs ? '41px' : '0px',
          '--shell-context-col': contextCol,
          '--shell-banner-h': baseConfig.demo === true || activeSupportSession !== null || clubSuspended || showBillingBanner || platformMessages.unread.length > 0
            ? '40px'
            : '0px'
        } as CSSProperties}
      >
        <WindowResizeHandles />
        <ShellHeader
          onOpenPalette={() => setPaletteOpen(true)}
          messagesButton={<PlatformMessagesButton state={platformMessages} onOpen={() => setMessagesHistoryOpen(true)} />}
          branchSwitcher={authSession.branchIds.length > 1 ? (
            <BranchSwitcher
              branches={authSession.branchIds.map((branchId) => ({
                branchId,
                name: branchDirectory[branchId]?.name ?? ''
              }))}
              activeBranchId={activeBranchId}
              onSelect={(branchId) => leave(() => selectBranch(branchId))}
            />
          ) : undefined}
        />

        {messagesHistoryOpen && (
          <PlatformMessagesHistory state={platformMessages} onClose={() => setMessagesHistoryOpen(false)} />
        )}

        {accountPanelOpen && activeSupportSession === null && backendContext !== null && (
          <AccountPanel
            backend={backendContext}
            displayName={operatorDisplayName}
            canReceiveReports={hasPermission(authSession, permissionNames.viewReports)}
            roleNames={authSession.roleNames}
            onClose={() => setAccountPanelOpen(false)}
          />
        )}

        {paletteOpen && (
          <CommandPalette
            session={authSession}
            visibleWorkspaceIds={supportVisibleWorkspaceIds}
            backend={backendContext}
            onNavigate={(id) => {
              setPaletteOpen(false);
              if (id !== workspace) leave(() => setWorkspace(id));
            }}
            onOpenPerson={(person) => {
              setPaletteOpen(false);
              leave(() => {
                setOpenClient(person);
                setWorkspace('players');
              });
            }}
            onOpenSeat={(seatId) => {
              setPaletteOpen(false);
              leave(() => handleOpenSeat(seatId));
            }}
            onOpenReservation={(target) => {
              setPaletteOpen(false);
              leave(() => {
                setOpenReservation(target);
                setWorkspace('booking');
              });
            }}
            onOpenReceipt={(target) => {
              setPaletteOpen(false);
              leave(() => {
                // Касса открывается на одном из двух — последнем выбранном, а не на том, что
                // выбирали раньше.
                setOpenOrder(null);
                setOpenReceipt(target);
                setWorkspace('cash');
              });
            }}
            onOpenOrder={(target) => {
              setPaletteOpen(false);
              leave(() => {
                setOpenReceipt(null);
                setOpenOrder(target);
                setWorkspace('cash');
              });
            }}
            onClose={() => setPaletteOpen(false)}
          />
        )}

        <WorkspaceRail
          session={authSession}
          visibleWorkspaceIds={supportVisibleWorkspaceIds}
          activeSectionKey={activeSection.key}
          displayName={operatorDisplayName}
          shift={shellShift}
          onNavigateSection={handleSectionNavigation}
          onOpenAccount={activeSupportSession === null ? () => setAccountPanelOpen(true) : undefined}
          onSignOut={signOut}
        />

        <div className="workspace-content">
          {showWorkspaceTabs && (
            <div className="workspace-tabs" role="tablist" aria-label={t(activeSection.labelKey)}>
              {activeVisibleItems.map((item) => {
                const tabLabel = t(item.labelKey);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={workspace === item.id}
                    className={workspace === item.id ? 'active' : undefined}
                    title={tabLabel}
                    onClick={() => { if (item.id !== workspace) leave(() => setWorkspace(item.id)); }}
                  >
                    {tabLabel}
                  </button>
                );
              })}
            </div>
          )}

          {/* Касса без связи берёт режим отсюда же: провайдер только вокруг карты оставлял кассу онлайн-экраном. */}
          <OfflineDeskProvider value={offlineDesk}>
            <WorkspaceRouter
              onShiftStateChanged={() => setShellReconcileSignal((signal) => signal + 1)}
              onStartDialogOpen={refreshShellData}
              workspace={workspace}
              session={authSession}
              backend={backendContext}
              currencyCode={config.currencyCode}
              displayedFloorMap={mapForDisplay}
              actionsEnabled={actionsEnabled}
              shiftClosed={shiftClosed}
              selectedSeatId={selectedSeat?.id ?? ''}
              mapFilter={mapFilter}
              offlineActionAudit={offlineActionAudit}
              onSelectSeat={setSelectedSeatId}
              onStartSeat={handleStartSeat}
              onFilterChange={setMapFilter}
              onPcControlAction={handlePcControlAction}
              onResolveAssistance={handleResolveAssistance}
              onSeatAction={handleSeatAction}
              onNavigate={setWorkspace}
              onOpenSeat={handleOpenSeat}
              openClient={openClient}
              openReservation={openReservation}
              openReceipt={openReceipt}
              openOrder={openOrder}
            />
          </OfflineDeskProvider>
        </div>

        {workspace === 'map' && seatForPanel !== null && (
          <ContextPanel>
            <OfflineDeskProvider value={offlineDesk}>
              <OfflineSeatActions seat={seatForPanel} />
              <MapSidePanel
                seat={seatForPanel}
                seats={mapForDisplay.seats}
                currencyCode={config.currencyCode}
                backend={backendContext}
                actionsEnabled={actionsEnabled}
                canUsePcControl={canUsePcControl}
                startRequestToken={startSeatToken}
                shiftClosed={shiftClosed}
                onStartDialogOpen={refreshShellData}
                onSeatAction={handleSeatAction}
                onPcControlAction={handlePcControlAction}
                onResolveAssistance={handleResolveAssistance}
              />
            </OfflineDeskProvider>
          </ContextPanel>
        )}

        {pendingLeave !== null && (
          <UnsavedChangesDialog
            onLeave={() => { setPendingLeave(null); pendingLeave.go(); }}
            onStay={() => { setPendingLeave(null); dropNavigationRequest(); }}
          />
        )}

        <ShellStatusBar
          operatorName={operatorStatusName}
          roleNames={operatorRoleNames}
          clubName={displayedFloorMap.source === 'backend' ? displayedFloorMap.branchName : ''}
          realtimeState={realtimeState}
          realtimeError={realtimeError}
          dataSource={floorMap.source}
          serverUnreachable={floorMap.isOffline || (floorMap.loadStatus === 'failed' && floorMap.serverUnreachable === true)}
          appVersion={config.appVersion ?? ''}
          workspaceFeedback={workspaceFeedback}
        />
      </div>
      </ClubSuspendedContext.Provider>
    </>
  );
}
