import { formatMoneyInput } from '@afk4/money';
import { toDateTimeLocalValue } from '@afk4/formatting';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { projectOperatorError, requiresManagerApproval } from './apiErrors';
import type { LedgerEntryDto, PlayerPackageDto, PlayersSummaryDto, WalletSummaryDto, } from './operatorApiClients';
import type { Feedback, LoadStatus, OperatorBackendContext } from './operatorTypes';
import { hasPermission, permissionNames, ownerRoleName } from './operatorPermissions';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
  formatMinorUnits,
  parseMoneyInputMinorUnits,
  requireBackend,
  resolveReasonInput
} from './operatorHelpers';
import { fixturePlayers, projectPlayerClient, buildClientSegments, buildClientOverview, buildClientContextMap, matchesSegment, withWallet, type PlayerClientItem, type ClientSegmentId, type ClientLiveContext } from './players/playersModel';
import { fetchPlayersData, playersSnapshotCache } from './players/playersSnapshot';
import { Button, Money, SectionHeader, Dialog, useLoadable } from '@afk4/ui/react';
import { UserRoundPlus } from 'lucide-react';
import { useFeedbackToasts } from './useFeedbackToasts';
import { useOnReconnect } from './useOnReconnect';
import { realtimeRetryDelayMs } from './operatorRealtime';
import { useClubSuspended } from './billing/clubStatus';
import { ViewOnlyNotice } from './management/ViewOnlyNotice';
import { WifiOff } from 'lucide-react';
import { formatClock } from '@afk4/formatting';
import { activeLocaleTag } from '@afk4/i18n';
import { ClientsTable } from './players/ClientsTable';
import { ClientDrawer } from './players/ClientDrawer';
import { useReputation } from './players/useReputation';
import { HistorySection } from './players/HistorySection';
import { fullPhoneDigits } from '@afk4/formatting';
import { NewClientModal } from './players/NewClientModal';
import { GuestImportModal } from './players/GuestImportModal';
import { ClientBookingModal, type ClientBookingDraft } from './players/ClientBookingModal';
import { ClientPackageModal } from './players/ClientPackageModal';
import { ClientSessionModal } from './players/ClientSessionModal';
import { CorrectionModal, correctionQuantities, type CorrectionAccount, type CorrectionDirection } from './players/CorrectionModal';
import { RefundModal } from './players/RefundModal';
import { EditProfileModal } from './players/EditProfileModal';
import { ActiveStateConfirmModal } from './players/ActiveStateConfirmModal';
import { ApprovalRequestModal } from './players/ApprovalRequestModal';
import type { MoneyActionSubmitRequest } from './api/clients/moneyActions';
import { correctionApprovalRequest, refundApprovalRequest } from './players/approvalDraft';
import { PayDebtModal } from './players/PayDebtModal';
import { retryKeys } from './unsettledKeys';
import { DcTopUpDialog } from './players/DcTopUpDialog';

type PlayerActionId = 'topUp' | 'writeOffDebt' | 'booking' | 'newCard' | 'correction' | 'refund' | 'updateProfile' | 'toggleActive';
const NO_PACKAGES: PlayerPackageDto[] = [];
// Пополнение от этой суммы (1000 с.) переспрашивается: лишний ноль при наличных ломает и баланс
// клиента, и кассу, а вернуть крупное можно только через согласование.
const LARGE_TOP_UP_MINOR_UNITS = 100_000;

export function BackendPlayersWorkspace({ currencyCode, backend, openClient, isOffline = false }: {
  currencyCode: string;
  backend: OperatorBackendContext | null;
  // Кого открыть сразу: выбор из командной палитры. Строка поиска приезжает вместе с ним —
  // раздел грузит список по ней, и без неё выбранного в списке могло бы не оказаться.
  openClient?: { playerAccountId: string; search: string } | null;
  /** Касса без связи: балансы на экране — прошлые, деньги по ним не принимают. */
  isOffline?: boolean;
}) {
  const { t } = useI18n();
  // Снимок из кэша (если раздел уже открывали в этой сессии на этом филиале) → мгновенный возврат.
  const cacheKey = backend?.branchId ?? null;
  const cachedSnapshot = cacheKey !== null ? playersSnapshotCache.get(cacheKey) : undefined;
  const [clientSearch, setClientSearch] = useState(openClient?.search ?? '');
  const [activeSegment, setActiveSegment] = useState<ClientSegmentId>('all');
  const [newClientOpen, setNewClientOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // Растёт после переноса гостей: список перечитывается с новыми карточками и балансами.
  const [reloadTick, setReloadTick] = useState(0);
  const [payDebtOpen, setPayDebtOpen] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(
    openClient?.playerAccountId ?? cachedSnapshot?.selectedId ?? null);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>(backend === null ? 'fixture' : cachedSnapshot ? 'backend' : 'loading');
  const [clients, setClients] = useState<PlayerClientItem[]>(() => backend === null ? fixturePlayers(currencyCode, t) : cachedSnapshot?.clients ?? []);
  // Справочник идёт страницами: сколько строк уже взято с сервера (для следующей страницы — не
  // clients.length, в него подмешиваются заведённые здесь карточки) и есть ли ещё.
  const [hasMore, setHasMore] = useState(cachedSnapshot?.hasMore ?? false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageOffset, setPageOffset] = useState(cachedSnapshot?.clients.length ?? 0);
  // Итоги по всем клиентам, подходящим под поиск, считает сервер: по загруженной странице они
  // врали бы у клуба, где клиентов больше страницы.
  const [summary, setSummary] = useState<PlayersSummaryDto | null>(null);
  // Растёт, когда меняется состав или число клиентов (завели карточку, выключили) — не деньги.
  const [summaryNonce, setSummaryNonce] = useState(0);
  // null — неизвестно (нет права смотреть смену или запрос не ответил): тогда кнопку не гасим и
  // причины не выдумываем, отказ всё равно скажет сервер.
  const [walletSummary, setWalletSummary] = useState<WalletSummaryDto | null>(null);
  const [walletTopUpAmount, setWalletTopUpAmount] = useState('');
  const [largeTopUpMinorUnits, setLargeTopUpMinorUnits] = useState<number | null>(null);
  const [walletTopUpReason] = useState('');
  const [debtPaymentAmount, setDebtPaymentAmount] = useState('');
  const [debtPaymentReason, setDebtPaymentReason] = useState('');
  const [newPlayerName, setNewPlayerName] = useState('');
  // Бронь из карточки клиента спрашивает время, длительность и место, а не создаёт их за
  // оператора: раньше один клик молча заводил бронь «через 30 минут, на час, без места».
  const [bookingDraft, setBookingDraft] = useState<ClientBookingDraft | null>(null);
  const [bookingSeats, setBookingSeats] = useState<{ seatId: string; label: string }[]>([]);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [newPlayerPhone, setNewPlayerPhone] = useState('');
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryDto[]>([]);
  const [ledgerCursor, setLedgerCursor] = useState<string | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<string | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  // Неудачная загрузка журнала — это ошибка, а не «операций не было».
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [loadedAtMs, setLoadedAtMs] = useState<number | null>(cachedSnapshot?.loadedAtMs ?? null);
  const clubSuspended = useClubSuspended();
  // Сколько раз подряд список не пришёл: от этого зависит пауза перед следующей попыткой.
  const [loadFailures, setLoadFailures] = useState(0);
  const loadFailuresRef = useRef(loadFailures);
  loadFailuresRef.current = loadFailures;
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionAccount, setCorrectionAccount] = useState<CorrectionAccount>('wallet');
  const [correctionDirection, setCorrectionDirection] = useState<CorrectionDirection>('credit');
  const [correctionAmount, setCorrectionAmount] = useState('50.00');
  const [correctionReason, setCorrectionReason] = useState(() => t('op.players.correction.reasonDefault'));
  const [refundTarget, setRefundTarget] = useState<LedgerEntryDto | null>(null);
  const [refundReason, setRefundReason] = useState(() => t('op.players.refund.reasonDefault'));
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [activeStateOpen, setActiveStateOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [dcTopUpOpen, setDcTopUpOpen] = useState(false);
  const [ledgerReloadNonce, setLedgerReloadNonce] = useState(0);
  // DC-пополнение подтверждается через отдельный wallet fulfil-эндпоинт, который отдаёт
  // PlayerTopUpIntentDto (не WalletSummaryDto) — значит, в отличие от счётчик-пополнения,
  // обновлённый баланс не приезжает в ответе. Тот же «рефетч», что после counter-пополнения,
  // здесь — явный ре-триггер эффекта загрузки кошелька через нонс (как ledgerReloadNonce ниже).
  const [walletReloadNonce, setWalletReloadNonce] = useState(0);

  // Кросс-контекст ВСЕХ загруженных клиентов (играет-сейчас/ближайшая-бронь), построенный за один
  // проход по branch-wide sessions+reservations — таблица подсвечивает «сейчас» в каждой строке,
  // drawer берёт контекст выбранного из этой же карты (без per-client рефетча).
  const [liveContextByClient, setLiveContextByClient] = useState<Map<string, ClientLiveContext>>(() => new Map());

  // Палитра может позвать другого человека, когда раздел уже открыт — тогда компонент не
  // пересоздаётся, и начальные значения выше не сработали бы.
  useEffect(() => {
    if (!openClient) return;
    setClientSearch(openClient.search);
    setSelectedClientId(openClient.playerAccountId);
  }, [openClient?.playerAccountId, openClient?.search]);

  // Отбор «Долги»/«Неактивные» сервер применяет сам: страница, отфильтрованная на клиенте, была бы
  // дырявой. «Все» — это и есть пустой отбор.
  const segmentParam = activeSegment === 'all' ? undefined : activeSegment;
  // Ключ выборки: ответ на более раннюю выборку не должен лечь в список после смены поиска или отбора.
  const listKey = `${cacheKey}|${clientSearch}|${activeSegment}|${reloadTick}`;
  const listKeyRef = useRef(listKey);
  listKeyRef.current = listKey;

  useEffect(() => {
    if (backend === null) {
      setLoadStatus('fixture');
      setClients(fixturePlayers(currencyCode, t));
      return undefined;
    }

    let disposed = false;
    const loadPlayers = async () => {
      if (!cachedSnapshot) {
        // Холодный вход (данных ещё нет) → показываем скелетон. Тёплый возврат/поиск при уже
        // показанных данных ревалидируем молча, не сбрасывая экран в загрузку.
        // Повтор после неудачи идёт молча: иначе полоса и запрет действий мигали бы на каждой попытке.
        setLoadStatus((current) => current === 'failed' ? current : 'loading');
      }
      try {
        const { clients: nextClients, hasMore: nextHasMore } = await fetchPlayersData(backend, t, clientSearch, { segment: segmentParam });
        if (disposed) {
          return;
        }

        setClients(nextClients);
        const loadedAt = Date.now();
        setLoadedAtMs(loadedAt);
        setHasMore(nextHasMore);
        setPageOffset(nextClients.length);
        setSelectedClientId((current) => {
          const resolved = current && nextClients.some((client) => client.playerAccountId === current)
            ? current
            : nextClients[0]?.playerAccountId ?? null;
          // Снимок — только целого списка: снимок чьего-то поиска вернул бы при входе в раздел
          // чужую выдачу под пустой строкой поиска.
          if (cacheKey !== null && clientSearch === '' && segmentParam === undefined) {
            playersSnapshotCache.set(cacheKey, { clients: nextClients, hasMore: nextHasMore, selectedId: resolved, loadedAtMs: loadedAt });
          }
          return resolved;
        });
        setLoadStatus('backend');
        setLoadFailures(0);
      } catch (error) {
        if (!disposed) {
          setLoadStatus('failed');
          // О повторной неудаче уже сказано полосой: всплывающее окно на каждую попытку не нужно.
          if (loadFailuresRef.current === 0) {
            setFeedback({ label: t('op.players.error.loadFailed'), state: 'failed', detail: projectOperatorError(error, t).detail });
          }
          setLoadFailures((count) => count + 1);
        }
      }
    };

    const timer = window.setTimeout(() => void loadPlayers(), 180);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, clientSearch, segmentParam, currencyCode, reloadTick]);

  // Следующая страница справочника: той же выборки, с того места, где остановились.
  const loadMoreClients = async () => {
    if (backend === null || loadingMore || !hasMore) return;
    const requestedKey = listKey;
    setLoadingMore(true);
    try {
      const { clients: more, hasMore: nextHasMore } = await fetchPlayersData(backend, t, clientSearch, { segment: segmentParam, offset: pageOffset });
      if (listKeyRef.current !== requestedKey) return;
      setClients((current) => {
        const seen = new Set(current.map((client) => client.playerAccountId));
        return [...current, ...more.filter((client) => !seen.has(client.playerAccountId))];
      });
      setPageOffset((offset) => offset + more.length);
      setHasMore(nextHasMore);
    } catch (error) {
      setFeedback({ label: t('op.players.error.loadFailed'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setLoadingMore(false);
    }
  };

  // Итоги и счётчики отборов — по всем клиентам под поиск. Обновляются после любой денежной
  // операции и при смене состава; ошибка итогов не роняет экран — шапка просто без чисел.
  useEffect(() => {
    if (backend === null || !hasPermission(backend.session, permissionNames.viewPlayers)) {
      setSummary(null);
      return undefined;
    }

    let disposed = false;
    const timer = window.setTimeout(() => {
      createAuthenticatedOperatorClients(backend.config, backend.session).players.getPlayersSummary(backend.branchId, clientSearch)
        .then((next) => { if (!disposed) setSummary(next); })
        .catch(() => { if (!disposed) setSummary(null); });
    }, 180);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, clientSearch, reloadTick, summaryNonce, walletReloadNonce]);

  // Смена нужна, чтобы принять деньги: узнаём заранее и говорим рядом с кнопкой, а не после нажатия.
  // Пока ответ другого игрока в пути, остаётся прежний: плашка «нужна смена» не мигает.
  const loadedShift = useLoadable(
    async (signal) => (await createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).shifts.getCurrentShift(backend!.branchId)) !== null,
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, selectedClientId],
    { enabled: backend !== null && hasPermission(backend.session, permissionNames.viewShift), keepOnDepsChange: true }
  );
  const shiftOpen = loadedShift.status === 'ready' ? loadedShift.data : null;

  const selectedClient = clients.find((client) => client.playerAccountId === selectedClientId) ?? null;
  const reputation = useReputation(backend, selectedClient?.phoneNumber ?? '', selectedClient?.platformPersonId ?? null);

  const packagesEnabled = backend !== null && selectedClient?.source === 'backend' && Boolean(selectedClient.playerAccountId);
  const loadedPackages = useLoadable<PlayerPackageDto[], string>(
    (signal) => createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).players.getPlayerPackages(selectedClient!.playerAccountId!),
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, selectedClient?.playerAccountId, selectedClient?.source],
    { enabled: packagesEnabled, quietDeps: [walletReloadNonce], projectError: (error) => projectOperatorError(error, t).detail }
  );
  const playerPackages = loadedPackages.status === 'ready' ? loadedPackages.data : NO_PACKAGES;
  const packagesLoading = packagesEnabled && (loadedPackages.status === 'loading' || (loadedPackages.status === 'ready' && loadedPackages.refreshing));
  const packagesErrorDetail = loadedPackages.status === 'error' ? loadedPackages.error : undefined;

  const canViewLedger = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && hasPermission(backend.session, permissionNames.viewBilling);

  // Журнал живёт правой колонкой карточки без вкладок — грузим его всегда, когда он доступен.
  const ledgerPaneVisible = canViewLedger;

  useEffect(() => {
    if (backend === null || selectedClient === null || !selectedClient.playerAccountId || selectedClient.source !== 'backend') {
      setWalletSummary(null);
      return undefined;
    }

    const client = selectedClient as PlayerClientItem & { playerAccountId: string; source: 'backend' };
    let disposed = false;
    const loadWallet = async () => {
      try {
        const apiClients = createAuthenticatedOperatorClients(backend.config, backend.session);
        const wallet = await apiClients.players.getWalletSummary(client.playerAccountId);
        if (!disposed) {
          setWalletSummary(wallet);
        }
      } catch (error) {
        if (!disposed) {
          setFeedback({ label: client.name, state: 'failed', detail: projectOperatorError(error, t).detail });
        }
      }
    };

    void loadWallet();
    return () => {
      disposed = true;
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, selectedClient?.playerAccountId, selectedClient?.source, walletReloadNonce]);

  // Сводка кошелька пришла (после пополнения, списания, возврата…) — строка списка берёт из неё те
  // же баланс и долг, что карточка. Приёмка 30.09.2026: карточка 258, а строка, шапка и окно
  // «Посадить за ПК» держали старые 208.
  useEffect(() => {
    if (walletSummary === null) return;
    setClients((items) => items.map((item) => item.playerAccountId === walletSummary.playerAccountId
      ? withWallet(item, walletSummary.walletBalance.minorUnits, walletSummary.debtBalance.minorUnits)
      : item));
  }, [walletSummary]);

  // Журнал истории: серверный источник (paged ledger-эндпоинт), отдельно от wallet-summary.
  // Грузим первую страницу при входе на таб «История» / смене клиента / смене фильтра.
  useEffect(() => {
    if (!ledgerPaneVisible || selectedClient === null || !selectedClient.playerAccountId) {
      return undefined;
    }

    const nextBackend = backend;
    if (nextBackend === null) {
      return undefined;
    }

    const playerAccountId = selectedClient.playerAccountId;
    let disposed = false;
    const loadLedger = async () => {
      setLedgerLoading(true);
      setLedgerError(null);
      try {
        const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
        const page = await apiClients.players.getLedger(playerAccountId, {
          entryType: ledgerFilter ?? undefined,
          limit: 50
        });
        if (!disposed) {
          setLedgerEntries(page.items);
          setLedgerCursor(page.nextCursor);
        }
      } catch (error) {
        if (!disposed) {
          setLedgerEntries([]);
          setLedgerCursor(null);
          setLedgerError(projectOperatorError(error, t).detail);
        }
      } finally {
        if (!disposed) {
          setLedgerLoading(false);
        }
      }
    };

    void loadLedger();
    return () => {
      disposed = true;
    };
  }, [
    backend?.branchId,
    backend?.config.platformBaseUrl,
    backend?.session.accessToken,
    ledgerPaneVisible,
    selectedClient?.playerAccountId,
    selectedClient?.source,
    ledgerFilter,
    ledgerReloadNonce
  ]);

  // Кросс-контекст ВСЕХ клиентов: активная сессия (играет сейчас) и ближайшая бронь. Один branch-wide
  // fetch sessions+reservations раскладывается по playerAccountId (buildClientContextMap), а не рефетчится
  // на выбранного клиента — так «сейчас» видно в каждой строке таблицы, а не только в drawer. Брони
  // грузим branch-wide (без playerAccountId) — фильтрация по клиенту живёт внутри buildClientContext.
  // Best-effort: нет прав/ошибка → пустая карта, экран не страдает.
  const clientIdsKey = clients.map((client) => client.playerAccountId ?? '').join(',');
  useEffect(() => {
    const backendClients = clients.filter((client): client is PlayerClientItem & { playerAccountId: string } =>
      client.source === 'backend' && Boolean(client.playerAccountId));
    if (backend === null || backendClients.length === 0) {
      setLiveContextByClient(new Map());
      return undefined;
    }

    const nextBackend = backend;
    const canSessions = hasPermission(nextBackend.session, permissionNames.viewSessions);
    const canReservations = hasPermission(nextBackend.session, permissionNames.viewReservations);
    if (!canSessions && !canReservations) {
      setLiveContextByClient(new Map());
      return undefined;
    }

    let disposed = false;
    const loadContext = async () => {
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      const nowIso = new Date().toISOString();
      const horizonIso = new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString();
      const [sessionsResult, reservationsResult] = await Promise.all([
        canSessions
          ? apiClients.sessions.timeline(nextBackend.branchId, { limit: null }).catch(() => null)
          : Promise.resolve(null),
        canReservations
          // branch-wide fetch для контекста всех строк — потолок = серверный EfReservationService.MaxLimit (100).
          ? apiClients.reservations.search(nextBackend.branchId, { fromUtc: nowIso, toUtc: horizonIso, limit: 100 }).catch(() => null)
          : Promise.resolve(null)
      ]);
      if (disposed) {
        return;
      }

      // Ничего не ответило — прежний контекст честнее, чем «никто не играет».
      if (sessionsResult === null && reservationsResult === null) return;

      const sessions = sessionsResult?.sessions ?? [];
      const reservations = reservationsResult?.reservations ?? [];
      setLiveContextByClient(buildClientContextMap(sessions, reservations, backendClients));
    };

    void loadContext();
    return () => {
      disposed = true;
    };
  }, [
    backend?.branchId,
    backend?.config.platformBaseUrl,
    backend?.session.accessToken,
    clientIdsKey,
    ledgerReloadNonce,
    reloadTick
  ]);

  const handleSelectClient = (id: string | null) => {
    setSelectedClientId(id);
  };

  // Набранные суммы принадлежат тому клиенту, для которого их набирали: на другой карточке они
  // зачислились бы или списались с него одним нажатием Enter.
  useEffect(() => {
    setWalletTopUpAmount('');
    setDebtPaymentAmount('');
    setDebtPaymentReason('');
    setLargeTopUpMinorUnits(null);
  }, [selectedClientId]);

  // Поиск и отбор уже сделал сервер; отбор перепроверяем здесь только ради строк, что изменились
  // на этом экране (деактивировали — в «Неактивных» он виден сразу, а не после перезагрузки).
  const segments = buildClientSegments(clients, t, summary === null ? undefined : {
    all: summary.totalCount,
    debt: summary.debtorCount,
    inactive: summary.inactiveCount
  });
  const overview = summary !== null
    ? { balanceMinorUnits: summary.walletTotalMinorUnits, debtMinorUnits: summary.debtTotalMinorUnits }
    : backend === null ? buildClientOverview(clients) : null;
  const visibleClients = clients.filter((client) => matchesSegment(client, activeSegment));

  // Всё, что на экране, перечитывается заново: по кнопке «Повторить» и само, когда связь вернулась.
  const reloadAll = () => {
    setReloadTick((tick) => tick + 1);
    setWalletReloadNonce((nonce) => nonce + 1);
    setLedgerReloadNonce((nonce) => nonce + 1);
  };
  const stale = backend !== null && (isOffline || loadStatus === 'failed');
  useOnReconnect(stale, reloadAll);
  // Список не пришёл, а карта связи не теряла (одиночный обрыв): «вернулась» сказать некому,
  // поэтому раздел пробует снова сам, с нарастающей паузой.
  useEffect(() => {
    if (loadFailures === 0) return undefined;
    const timer = window.setTimeout(() => setReloadTick((tick) => tick + 1), realtimeRetryDelayMs(loadFailures - 1));
    return () => window.clearTimeout(timer);
  }, [loadFailures]);
  // Одна причина на все действия раздела: приостановленному клубу сервер откажет, а без связи
  // деньги приняли бы по старым цифрам.
  const writeBlockedReason = clubSuspended ? t('op.shell.club.blocked') : stale ? t('op.players.offlineBlocked') : null;

  const balance = walletSummary?.walletBalance.minorUnits ?? selectedClient?.balanceMinorUnits ?? 0;
  const debt = walletSummary?.debtBalance.minorUnits ?? selectedClient?.debtMinorUnits ?? 0;
  // Заморожено под брони. Ноль до загрузки сводки — в строке поиска этого числа нет, и
  // придумывать его из остатка нельзя: холд из остатка уже вычтен.
  const held = walletSummary?.heldBalance.minorUnits ?? 0;

  useEffect(() => {
    if (debt <= 0) {
      setDebtPaymentAmount('');
      return;
    }

    setDebtPaymentAmount((current) => {
      const parsed = parseMoneyInputMinorUnits(current);
      return parsed !== null && parsed > 0 && parsed <= debt ? current : formatMoneyInput(debt);
    });
  }, [debt, selectedClient?.playerAccountId]);

  const isSelectedInactive = selectedClient !== null && !selectedClient.isActive;
  const canTopUpWallet = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.topUpWallet);
  const canPayDebt = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && debt > 0
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.payDebt);
  const canCreatePlayer = backend !== null && hasPermission(backend.session, permissionNames.createPlayerAccount);
  const canImportPlayers = backend !== null && hasPermission(backend.session, permissionNames.importPlayers);
  const canCreateClientReservation = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.manageReservations);
  // Пакет продают тому, чья карточка открыта. Право то же, что в Кассе: продажа есть продажа.
  const canSellPackage = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.purchasePackage);
  // Посадить за ПК: право то же, что на Карте.
  const canStartClientSession = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.startSession);
  const canManualCorrect = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.manualCorrection);
  const canRefundLedger = writeBlockedReason === null && backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && !isSelectedInactive
    && hasPermission(backend.session, permissionNames.refundLedgerEntry);
  const canManageClient = backend !== null
    && selectedClient !== null
    && selectedClient.source === 'backend'
    && Boolean(selectedClient.playerAccountId)
    && hasPermission(backend.session, permissionNames.createPlayerAccount);

  const requireSelectedBackendClient = (): PlayerClientItem & { playerAccountId: string; source: 'backend' } => {
    if (selectedClient === null || selectedClient.source !== 'backend' || !selectedClient.playerAccountId) {
      throw new Error(t('op.players.error.selectPlayer'));
    }

    return selectedClient as PlayerClientItem & { playerAccountId: string; source: 'backend' };
  };

  // Операция, упёршаяся в порог сотрудника: не проведена, но может уйти старшему на одобрение.
  // Держим её целиком, а не «что хотели сделать»: одобренную заявку сервер исполняет сам, и
  // пересобирать payload в момент одобрения было бы вторым источником правды.
  const [approvalDraft, setApprovalDraft] = useState<
    { request: MoneyActionSubmitRequest; amountLabel: string; label: string } | null
  >(null);
  const [approvalBusy, setApprovalBusy] = useState(false);

  // Отправка заявки. Отдельно от runClientAction: это не «повтор того же действия», а другое
  // действие с другим исходом — операция не выполняется, а встаёт в очередь.
  const submitApprovalDraft = async () => {
    if (approvalDraft === null) return;
    setApprovalBusy(true);
    try {
      const nextBackend = requireBackend(backend, t);
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.moneyActions.submit(nextBackend.branchId, approvalDraft.request);
      setFeedback({ label: approvalDraft.label, state: 'confirmed', detail: t('op.players.approval.sent') });
      setApprovalDraft(null);
      setCorrectionOpen(false);
      setRefundTarget(null);
    } catch (error) {
      setFeedback({
        label: approvalDraft.label,
        state: 'failed',
        detail: projectOperatorError(error, t).detail
      });
    } finally {
      setApprovalBusy(false);
    }
  };

  // Успех называется готовой фразой, а не «<кнопка>: подтверждено».
  const doneMessage = (id: PlayerActionId): string => ({
    topUp: t('op.players.done.topUp'),
    writeOffDebt: t('op.players.done.debtPaid'),
    newCard: t('op.players.done.created'),
    booking: t('op.players.done.booked'),
    correction: t('op.players.done.corrected'),
    refund: t('op.players.done.refunded'),
    updateProfile: t('op.players.done.saved'),
    toggleActive: isSelectedInactive ? t('op.players.done.reactivated') : t('op.players.done.deactivated')
  })[id];

  const runClientAction = async (id: PlayerActionId, label: string, options?: { topUpMinorUnits?: number; refundMinorUnits?: number }): Promise<boolean> => {
    setFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);

      if (id === 'topUp') {
        if (!hasPermission(nextBackend.session, permissionNames.topUpWallet)) {
          throw new Error(t('op.players.error.noPermTopUp'));
        }

        const backendClient = requireSelectedBackendClient();

        // Пресет-чипы (+100/+200/+500) передают сумму напрямую аргументом — стейт поля пополнения
        // асинхронный, читать его сразу после setState нельзя. Кнопка «Пополнить» без аргумента
        // берёт введённую в поле сумму как раньше.
        const topUpMinorUnits = options?.topUpMinorUnits ?? parseMoneyInputMinorUnits(walletTopUpAmount);
        if (topUpMinorUnits === null) {
          throw new Error(t('op.form.money'));
        }
        // §7.5: поле причины пустое с плейсхолдером — пустой ввод сабмитится тем же
        // дефолтом, что и раньше был значением поля (единая аудиторская строка).
        const reason = resolveReasonInput(walletTopUpReason, t('op.players.actions.topUpDefault'));

        const topUp = {
          organizationId: nextBackend.session.organizationId,
          amount: { currencyCode, minorUnits: topUpMinorUnits },
          reason
        };
        const wallet = await retryKeys.send('wallet-top-up', [backendClient.playerAccountId, topUp], (idempotencyKey) =>
          apiClients.players.topUpWallet(backendClient.playerAccountId, { ...topUp, idempotencyKey }));
        setWalletSummary(wallet);
        // Сумма внесена — поле пустеет: оставшаяся в нём, она позвала бы пополнить ещё раз.
        setWalletTopUpAmount('');
        bumpLedger();
      } else if (id === 'writeOffDebt') {
        if (!hasPermission(nextBackend.session, permissionNames.payDebt)) {
          throw new Error(t('op.players.error.noPermDebt'));
        }

        const backendClient = requireSelectedBackendClient();

        const debtPaymentMinorUnits = parseMoneyInputMinorUnits(debtPaymentAmount);
        if (debtPaymentMinorUnits === null || debtPaymentMinorUnits > debt) {
          throw new Error(t('op.players.error.debtAmount'));
        }
        // §7.5: та же сабмит-время подстановка дефолта для пустого поля причины.
        const reason = resolveReasonInput(debtPaymentReason, t('op.players.actions.writeOffDebtDefault'));

        const payment = {
          organizationId: nextBackend.session.organizationId,
          amount: { currencyCode, minorUnits: debtPaymentMinorUnits },
          reason
        };
        const wallet = await retryKeys.send('debt-payment', [backendClient.playerAccountId, payment], (idempotencyKey) =>
          apiClients.players.payDebt(backendClient.playerAccountId, { ...payment, idempotencyKey }));
        setWalletSummary(wallet);
        bumpLedger();
        setPayDebtOpen(false);
      } else if (id === 'newCard') {
        if (!hasPermission(nextBackend.session, permissionNames.createPlayerAccount)) {
          throw new Error(t('op.players.error.noPermCreate'));
        }

        const displayName = newPlayerName.trim() || clientSearch.trim();
        if (!displayName) {
          throw new Error(t('op.players.error.createNameRequired'));
        }

        // Тот же человек со вторым номером-двойником — это разошедшиеся баланс, долг и история.
        // Поиск по номеру здесь дешевле, чем потом сводить две карточки руками.
        const phone = newPlayerPhone.trim();
        if (phone.length > 0) {
          const digits = fullPhoneDigits(phone);
          const sameNumber = (await apiClients.players.searchPlayers(nextBackend.branchId, phone, 5))
            .find((candidate) => fullPhoneDigits(candidate.phoneNumber ?? '') === digits);
          if (sameNumber) {
            setNewClientOpen(false);
            handleSelectClient(sameNumber.playerAccountId);
            throw new Error(t('op.players.error.phoneTaken', { name: sameNumber.displayName }));
          }
        }

        const newPlayer = {
          organizationId: nextBackend.session.organizationId,
          displayName,
          phoneNumber: newPlayerPhone.trim() || null
        };
        const created = await retryKeys.send('player-create', [nextBackend.branchId, newPlayer], (idempotencyKey) =>
          apiClients.players.createPlayer(nextBackend.branchId, { ...newPlayer, idempotencyKey }));
        const createdClient = projectPlayerClient({
          playerAccountId: created.playerAccountId,
          displayName: created.displayName || t('op.players.newClient'),
          phoneNumber: created.phoneNumber,
          walletBalanceMinorUnits: 0,
          debtBalanceMinorUnits: 0,
          activePackageCount: 0,
          isActive: true,
          createdAtUtc: created.createdAtUtc,
          lastActivityAtUtc: null,
          activePackageName: null,
          activePackageRemainingMinutes: 0,
          platformPersonId: created.platformPersonId,
          createdFromApp: created.createdFromApp
        }, t);
        setClients((items) => [createdClient, ...items]);
        setSummaryNonce((n) => n + 1);
        handleSelectClient(createdClient.playerAccountId ?? null);
        setNewPlayerName('');
        setNewPlayerPhone('');
      } else if (id === 'booking') {
        if (!hasPermission(nextBackend.session, permissionNames.manageReservations)) {
          throw new Error(t('op.players.error.noPermBooking'));
        }

        requireSelectedBackendClient();
        openBookingModal();
        // Открылся диалог, а не случилось действие: сообщать пока не о чем.
        setFeedback(emptyFeedback);
        return true;
      } else if (id === 'correction') {
        if (!hasPermission(nextBackend.session, permissionNames.manualCorrection)) {
          throw new Error(t('op.players.error.noPermCorrection'));
        }

        const backendClient = requireSelectedBackendClient();

        const quantities = correctionQuantities(correctionAccount, correctionDirection, correctionAmount);
        const reason = correctionReason.trim();
        if (quantities === null || !reason) {
          throw new Error(t('op.players.error.correctionInvalid'));
        }

        const correction = {
          organizationId: nextBackend.session.organizationId,
          accountType: correctionAccount,
          amount: { currencyCode, minorUnits: quantities.minorUnits },
          quantitySeconds: quantities.quantitySeconds,
          reason
        };
        // «Нужна подпись старшего» — ответ сервера, а не обрыв: ключ уходит в заявку на подпись.
        const wallet = await retryKeys.send('manual-correction', [backendClient.playerAccountId, correction], async (idempotencyKey) => {
          try {
            return await apiClients.players.manualCorrection(backendClient.playerAccountId, { ...correction, idempotencyKey });
          } catch (error) {
            if (!requiresManagerApproval(error)) throw error;
            setApprovalDraft({
              label,
              amountLabel: formatMinorUnits(Math.abs(quantities.minorUnits), currencyCode),
              request: correctionApprovalRequest({
                organizationId: nextBackend.session.organizationId,
                playerAccountId: backendClient.playerAccountId,
                accountType: correctionAccount,
                signedAmountMinorUnits: quantities.minorUnits,
                quantitySeconds: quantities.quantitySeconds,
                currencyCode,
                reason,
                idempotencyKey
              })
            });
            return null;
          }
        });
        if (wallet === null) return false;
        setWalletSummary(wallet);
        bumpLedger();
        setCorrectionOpen(false);
      } else if (id === 'refund') {
        if (!hasPermission(nextBackend.session, permissionNames.refundLedgerEntry)) {
          throw new Error(t('op.players.error.noPermRefund'));
        }

        const backendClient = requireSelectedBackendClient();
        if (refundTarget === null || refundTarget.reversesLedgerEntryId !== null) {
          throw new Error(t('op.players.error.refundInvalid'));
        }

        const reason = refundReason.trim();
        const originalMinorUnits = refundTarget.refundableMinorUnits ?? Math.abs(refundTarget.amount.minorUnits);
        const refundMinorUnits = options?.refundMinorUnits;
        if (!reason || refundMinorUnits === undefined || refundMinorUnits <= 0 || refundMinorUnits > originalMinorUnits) {
          throw new Error(t('op.players.error.refundInvalid'));
        }
        const target = refundTarget;
        const refund = {
          organizationId: nextBackend.session.organizationId,
          ledgerEntryId: target.ledgerEntryId,
          amount: { currencyCode, minorUnits: refundMinorUnits },
          reason
        };
        const refunded = await retryKeys.send('ledger-refund', [backendClient.playerAccountId, refund], async (idempotencyKey) => {
          try {
            await apiClients.players.refundLedgerEntry(backendClient.playerAccountId, target.ledgerEntryId, { ...refund, idempotencyKey });
            return true;
          } catch (error) {
            if (!requiresManagerApproval(error)) throw error;
            setApprovalDraft({
              label,
              amountLabel: formatMinorUnits(refundMinorUnits, currencyCode),
              request: refundApprovalRequest({
                organizationId: nextBackend.session.organizationId,
                playerAccountId: backendClient.playerAccountId,
                ledgerEntryId: target.ledgerEntryId,
                accountType: target.accountType,
                originalSignedMinorUnits: target.amount.minorUnits,
                refundMinorUnits,
                currencyCode,
                reason,
                idempotencyKey
              })
            });
            return false;
          }
        });
        if (!refunded) return false;
        const wallet = await apiClients.players.getWalletSummary(backendClient.playerAccountId);
        setWalletSummary(wallet);
        bumpLedger();
        setRefundTarget(null);
      } else if (id === 'updateProfile') {
        if (!hasPermission(nextBackend.session, permissionNames.createPlayerAccount)) {
          throw new Error(t('op.players.error.noPermEditProfile'));
        }

        const backendClient = requireSelectedBackendClient();
        const displayName = editName.trim();
        if (!displayName) {
          throw new Error(t('op.players.error.editNameRequired'));
        }

        const updated = await apiClients.players.updateProfile(nextBackend.branchId, backendClient.playerAccountId, {
          organizationId: nextBackend.session.organizationId,
          displayName,
          phoneNumber: editPhone.trim() || null
        });
        setClients((items) => items.map((c) => c.playerAccountId === backendClient.playerAccountId
          ? { ...c, name: updated.displayName, phoneNumber: updated.phoneNumber ?? '' }
          : c));
        setEditOpen(false);
      } else if (id === 'toggleActive') {
        if (!hasPermission(nextBackend.session, permissionNames.createPlayerAccount)) {
          throw new Error(t('op.players.error.noPermActiveState'));
        }

        const backendClient = requireSelectedBackendClient();
        const nextActive = !backendClient.isActive;
        const updated = await apiClients.players.setActiveState(nextBackend.branchId, backendClient.playerAccountId, {
          organizationId: nextBackend.session.organizationId,
          isActive: nextActive
        });
        setClients((items) => items.map((c) => {
          if (c.playerAccountId !== backendClient.playerAccountId) return c;
          const isActive = updated.isActive;
          return {
            ...c,
            isActive,
            status: !isActive ? 'inactive' : c.debtMinorUnits > 0 ? 'debt' : 'active',
            tone: !isActive ? 'regular' : c.debtMinorUnits > 0 ? 'debt' : 'active'
          };
        }));
        setSummaryNonce((n) => n + 1);
        setActiveStateOpen(false);
      } else {
        throw new Error(t('op.players.error.actionNotConnected'));
      }

      setFeedback({ label, state: 'confirmed', result: doneMessage(id) });
      return true;
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
      return false;
    }
  };

  const topUp = () => {
    const minorUnits = parseMoneyInputMinorUnits(walletTopUpAmount);
    if (minorUnits !== null && minorUnits >= LARGE_TOP_UP_MINOR_UNITS) {
      setLargeTopUpMinorUnits(minorUnits);
      return;
    }
    void runClientAction('topUp', t('op.players.actions.topUpBtn'));
  };

  // Скелетон — только на холодном входе (данных ещё нет). Тёплый возврат/поиск держит текущий список,
  // поэтому отложенный анти-флэш здесь не нужен: показываем скелетон сразу, без пустого экрана.
  const showSkeleton = loadStatus === 'loading' && clients.length === 0;

  // Ближайшая четверть часа через 15 минут — тот же старт по умолчанию, что и в «Бронях»:
  // один и тот же смысл не должен считаться по-разному на двух экранах.
  const nextQuarterHour = () => {
    const at = new Date(Date.now() + 15 * 60_000);
    at.setMinutes(Math.ceil(at.getMinutes() / 15) * 15, 0, 0);
    return toDateTimeLocalValue(at);
  };

  const openBookingModal = () => {
    setBookingDraft({ startsAt: nextQuarterHour(), durationMinutes: 60, seatId: '' });
    const nextBackend = backend;
    if (nextBackend === null) return;
    // Места подтягиваем рядом с диалогом: без них бронь получалась «без места», и её приходилось
    // дозаполнять в другом разделе. Все места, а не «свободные сейчас», — бронь бывает и на
    // завтра, а пересечение по времени проверяет сервер, как у создания брони на экране «Брони».
    // Прежний фильтр сравнивал сырое состояние с 'free', а сервер отдаёт «Free» и «Locked»: список
    // на живом сервере был пуст всегда.
    void createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session).floorMap
      .getFloorMap(nextBackend.branchId)
      .then((map) => setBookingSeats(map.seats
        .map((seat) => ({ seatId: seat.seatId, label: seat.seatName }))))
      .catch(() => setBookingSeats([]));
  };

  const submitBooking = async () => {
    const draft = bookingDraft;
    if (draft === null) return;
    const label = t('op.players.actions.bookingBtn');
    setBookingBusy(true);
    setFeedback({ label, state: 'pending' });
    try {
      const nextBackend = requireBackend(backend, t);
      const backendClient = requireSelectedBackendClient();
      const startsAt = new Date(draft.startsAt);
      if (Number.isNaN(startsAt.getTime())) throw new Error(t('op.booking.error.invalidStart'));
      const apiClients = createAuthenticatedOperatorClients(nextBackend.config, nextBackend.session);
      await apiClients.reservations.create(nextBackend.branchId, {
        organizationId: nextBackend.session.organizationId,
        playerAccountId: backendClient.playerAccountId,
        seatId: draft.seatId || null,
        customerName: backendClient.name,
        phoneNumber: backendClient.phoneNumber || null,
        startsAtUtc: startsAt.toISOString(),
        durationMinutes: draft.durationMinutes,
        source: 'operator',
        note: ''
      });
      setBookingDraft(null);
      setFeedback({ label, state: 'confirmed', result: t('op.players.done.booked') });
      // Обновляем кросс-контекст профиля, чтобы новая бронь сразу появилась полосой «ближайшая бронь».
      bumpLedger();
    } catch (error) {
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setBookingBusy(false);
    }
  };

  const submitNewClient = async () => {
    // Окно закрывается только по успеху: после отказа набранное остаётся на месте.
    if (await runClientAction('newCard', t('op.pos.cart.newCardLabel'))) setNewClientOpen(false);
  };

  const loadMoreLedger = async () => {
    // ledgerLoading в guard: повторный клик «Показать ещё» в полёте иначе задвоил бы страницу (аппенд дважды).
    if (backend === null || selectedClient === null || !selectedClient.playerAccountId || ledgerCursor === null || ledgerLoading) {
      return;
    }

    const playerAccountId = selectedClient.playerAccountId;
    setLedgerLoading(true);
    try {
      const apiClients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const page = await apiClients.players.getLedger(playerAccountId, {
        entryType: ledgerFilter ?? undefined,
        cursor: ledgerCursor,
        limit: 50
      });
      setLedgerEntries((current) => [...current, ...page.items]);
      setLedgerCursor(page.nextCursor);
    } catch (error) {
      setFeedback({ label: t('op.players.tabs.history'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setLedgerLoading(false);
    }
  };

  // Всё, что пишет в журнал, могло тронуть и деньги: пакет и старт сессии списывают с баланса, бронь
  // придерживает его. Поэтому вместе с журналом перечитывается кошелёк — а с ним строка списка и итоги.
  const bumpLedger = () => {
    setLedgerReloadNonce((n) => n + 1);
    setWalletReloadNonce((n) => n + 1);
  };

  const openEditProfile = () => {
    setEditName(selectedClient?.name ?? '');
    setEditPhone(selectedClient?.phoneNumber ?? '');
    setEditOpen(true);
  };

  // Смена фильтра: сброс журнала и курсора — эффект перезагрузит первую страницу (ledgerFilter в deps).
  const changeLedgerFilter = (entryType: string | null) => {
    setLedgerEntries([]);
    setLedgerCursor(null);
    setLedgerFilter(entryType);
  };

  // Единая «текущая» отметка на рендер — метки «Новый»/относительный визит в таблице детерминируемы
  // от одного значения (не по Date.now() в каждой ячейке).
  const nowMs = Date.now();

  return (
    <main className="workspace-screen clients-screen">
      {/* Клиентов в шапке не считаем: столько же показывает фильтр «Все» прямо под ней. */}
      <SectionHeader
        title={t('op.players.title')}
        counts={[
          // Пока сервер не насчитал итоги (или не ответил), вместо суммы прочерк: ноль выглядел бы фактом.
          { label: t('op.players.overview.balances'), value: overview === null ? '—' : <Money minorUnits={overview.balanceMinorUnits} currencyCode={currencyCode} /> },
          { label: t('op.players.overview.debts'), value: overview === null ? '—' : <Money minorUnits={overview.debtMinorUnits} currencyCode={currencyCode} />, tone: overview !== null && overview.debtMinorUnits > 0 ? 'warning' : undefined }
        ]}
        action={canCreatePlayer ? (
          <Button variant="primary" disabled={writeBlockedReason !== null} title={writeBlockedReason ?? undefined} onClick={() => setNewClientOpen(true)}>
            <UserRoundPlus size={14} aria-hidden="true" />{t('op.players.newClient.openBtn')}
          </Button>
        ) : undefined}
      />

      <ViewOnlyNotice reason={clubSuspended ? writeBlockedReason : null} />
      {stale && (
        <div className="floor-snapshot-banner offline" role="status" aria-live="polite">
          <WifiOff size={14} aria-hidden="true" />
          <span>{loadedAtMs === null
            ? t('op.players.stale.noData')
            : t('op.players.stale', { time: formatClock(new Date(loadedAtMs), activeLocaleTag()) })}</span>
          <Button size="sm" onClick={reloadAll}>{t('common.retry')}</Button>
        </div>
      )}

      <div className="clients-grid">
        <ClientsTable
          clients={visibleClients}
          segments={segments}
          activeSegment={activeSegment}
          selectedClientId={selectedClient?.playerAccountId ?? null}
          search={clientSearch}
          showSkeleton={showSkeleton}
          isLoading={loadStatus === 'loading'}
          connected={loadStatus === 'backend'}
          currencyCode={currencyCode}
          canCreatePlayer={canCreatePlayer}
          liveContextByClient={liveContextByClient}
          nowMs={nowMs}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => void loadMoreClients()}
          canImport={canImportPlayers && writeBlockedReason === null}
          onImport={() => setImportOpen(true)}
          onSearchChange={setClientSearch}
          onSelectSegment={setActiveSegment}
          onSelectClient={handleSelectClient}
        />

        {selectedClient !== null && (
          <ClientDrawer
            client={selectedClient}
            liveContext={liveContextByClient.get(selectedClient.playerAccountId ?? '') ?? { session: null, nextBooking: null }}
            balanceMinorUnits={balance}
            heldMinorUnits={held}
            debtMinorUnits={debt}
            currencyCode={currencyCode}
            recentEntries={ledgerEntries}
            packages={playerPackages}
            packagesLoading={packagesLoading}
            packagesErrorDetail={packagesErrorDetail}
            topUpAmount={walletTopUpAmount}
            canTopUp={canTopUpWallet}
            topUpBlockedReason={writeBlockedReason ?? (shiftOpen === false ? t('op.players.actions.topUpNeedsShift') : null)}
            blockedReason={writeBlockedReason}
            historyError={ledgerError}
            onChangeTopUpAmount={setWalletTopUpAmount}
            onTopUp={topUp}
            onOpenDcTopUp={() => setDcTopUpOpen(true)}
            canPayDebt={canPayDebt}
            onOpenPayDebt={() => setPayDebtOpen(true)}
            canManageClient={canManageClient}
            canCorrect={canManualCorrect}
            canCreateReservation={canCreateClientReservation}
            canSellPackage={canSellPackage}
            canStartSession={canStartClientSession}
            onCorrect={() => setCorrectionOpen(true)}
            onCreateReservation={() => runClientAction('booking', t('op.players.actions.bookingBtn'))}
            onSellPackage={() => setPackageModalOpen(true)}
            onStartSession={() => setSessionModalOpen(true)}
            onEditProfile={openEditProfile}
            onToggleActive={() => setActiveStateOpen(true)}
            reputation={reputation}
            onOpenFullHistory={() => setHistoryModalOpen(true)}
            onClose={() => handleSelectClient(null)}
          />
        )}
      </div>

      {historyModalOpen && selectedClient !== null && (
        <Dialog title={t('op.players.wallet.allHistory')} subtitle={selectedClient.name} onClose={() => setHistoryModalOpen(false)}>
          <HistorySection
            entries={ledgerEntries}
            currencyCode={currencyCode}
            activeFilter={ledgerFilter}
            onFilterChange={changeLedgerFilter}
            hasMore={ledgerCursor !== null}
            onLoadMore={() => void loadMoreLedger()}
            loading={ledgerLoading}
            errorDetail={ledgerError}
            onRetry={() => setLedgerReloadNonce((nonce) => nonce + 1)}
            canRefund={canRefundLedger}
            onRefund={(entry) => setRefundTarget(entry)}
          />
        </Dialog>
      )}

      {sessionModalOpen && backend !== null && selectedClient?.playerAccountId && (
        <ClientSessionModal
          backend={backend}
          player={selectedClient as PlayerClientItem & { playerAccountId: string }}
          currencyCode={currencyCode}
          onClose={() => setSessionModalOpen(false)}
          onStarted={(seatName) => {
            setSessionModalOpen(false);
            setFeedback({ label: t('op.players.session.start'), state: 'confirmed', result: `${t('op.booking.done.started')}: ${seatName}` });
            bumpLedger();
          }}
        />
      )}

      {packageModalOpen && backend !== null && selectedClient?.playerAccountId && (
        <ClientPackageModal
          backend={backend}
          player={selectedClient as PlayerClientItem & { playerAccountId: string }}
          onClose={() => setPackageModalOpen(false)}
          onPurchased={() => {
            setPackageModalOpen(false);
            setFeedback({ label: t('op.players.packages.sellBtn'), state: 'confirmed', result: t('op.players.done.packageSold') });
            bumpLedger();
          }}
        />
      )}

      {bookingDraft !== null && selectedClient !== null && (
        <ClientBookingModal
          clientName={selectedClient.name}
          draft={bookingDraft}
          seats={bookingSeats}
          busy={bookingBusy}
          onChange={setBookingDraft}
          onClose={() => setBookingDraft(null)}
          onSubmit={() => void submitBooking()}
        />
      )}

      {importOpen && backend !== null && (
        <GuestImportModal
          client={{ importGuests: (request) => createAuthenticatedOperatorClients(backend.config, backend.session).players.importGuests(backend.branchId, request) }}
          organizationId={backend.session.organizationId}
          currencyCode={currencyCode}
          onClose={() => setImportOpen(false)}
          onImported={() => setReloadTick((tick) => tick + 1)}
        />
      )}

      {newClientOpen && (
        <NewClientModal
          name={newPlayerName}
          phone={newPlayerPhone}
          onChangeName={setNewPlayerName}
          onChangePhone={setNewPlayerPhone}
          onClose={() => setNewClientOpen(false)}
          onSubmit={() => void submitNewClient()}
        />
      )}

      {correctionOpen && (
        <CorrectionModal
          account={correctionAccount}
          direction={correctionDirection}
          amount={correctionAmount}
          reason={correctionReason}
          onChangeAccount={setCorrectionAccount}
          onChangeDirection={setCorrectionDirection}
          onChangeAmount={setCorrectionAmount}
          onChangeReason={setCorrectionReason}
          onClose={() => setCorrectionOpen(false)}
          onSubmit={() => void runClientAction('correction', t('op.players.actions.correctionLabel'))}
          busy={feedback.state === 'pending'}
        />
      )}

      {largeTopUpMinorUnits !== null && selectedClient !== null && (
        <Dialog title={t('op.players.topUpConfirm.title')} onClose={() => setLargeTopUpMinorUnits(null)}>
          <p>{t('op.players.topUpConfirm.body', { amount: formatMinorUnits(largeTopUpMinorUnits, currencyCode), client: selectedClient.name })}</p>
          <div className="critical-confirmation-actions">
            <button type="button" onClick={() => setLargeTopUpMinorUnits(null)}>{t('common.back')}</button>
            <Button
              variant="primary"
              className="cta-primary"
              onClick={() => {
                const minorUnits = largeTopUpMinorUnits;
                setLargeTopUpMinorUnits(null);
                void runClientAction('topUp', t('op.players.actions.topUpBtn'), { topUpMinorUnits: minorUnits });
              }}
            >{t('op.players.topUpConfirm.confirm', { amount: formatMinorUnits(largeTopUpMinorUnits, currencyCode) })}</Button>
          </div>
        </Dialog>
      )}

      {payDebtOpen && (
        <PayDebtModal
          debtMinorUnits={debt}
          amount={debtPaymentAmount}
          reason={debtPaymentReason}
          onChangeAmount={setDebtPaymentAmount}
          onChangeReason={setDebtPaymentReason}
          onClose={() => setPayDebtOpen(false)}
          onSubmit={() => void runClientAction('writeOffDebt', t('op.players.actions.payDebtBtn'))}
          busy={feedback.state === 'pending'}
        />
      )}

      {dcTopUpOpen && backend !== null && selectedClient !== null && selectedClient.source === 'backend' && selectedClient.playerAccountId && (
        <DcTopUpDialog
          backend={{ dcTopUps: createAuthenticatedOperatorClients(backend.config, backend.session).dcTopUps }}
          branchId={backend.branchId}
          playerAccountId={selectedClient.playerAccountId}
          onClose={() => setDcTopUpOpen(false)}
          onCredited={bumpLedger}
        />
      )}

      {refundTarget !== null && (
        <RefundModal
          entry={refundTarget}
          currencyCode={currencyCode}
          reason={refundReason}
          onChangeReason={setRefundReason}
          onClose={() => setRefundTarget(null)}
          onConfirm={(refundMinorUnits) => void runClientAction('refund', t('op.players.actions.refundLabel'), { refundMinorUnits })}
          busy={feedback.state === 'pending'}
        />
      )}

      {editOpen && (
        <EditProfileModal
          name={editName}
          phone={editPhone}
          onChangeName={setEditName}
          onChangePhone={setEditPhone}
          phoneFromAccount={selectedClient?.platformPersonId != null}
          onClose={() => setEditOpen(false)}
          onSubmit={() => void runClientAction('updateProfile', t('op.players.actions.editProfileLabel'))}
          busy={feedback.state === 'pending'}
        />
      )}

      {activeStateOpen && (
        <ActiveStateConfirmModal
          mode={isSelectedInactive ? 'reactivate' : 'deactivate'}
          onClose={() => setActiveStateOpen(false)}
          onConfirm={() => void runClientAction('toggleActive', isSelectedInactive ? t('op.players.actions.reactivateLabel') : t('op.players.actions.deactivateLabel'))}
          busy={feedback.state === 'pending'}
        />
      )}

      {approvalDraft !== null && (
        <ApprovalRequestModal
          amountLabel={approvalDraft.amountLabel}
          selfApproval={backend?.session.roleNames?.includes(ownerRoleName) === true}
          onClose={() => setApprovalDraft(null)}
          onConfirm={() => void submitApprovalDraft()}
          busy={approvalBusy}
        />
      )}
    </main>
  );
}
