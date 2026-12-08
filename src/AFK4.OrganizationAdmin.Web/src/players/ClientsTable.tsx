import { useI18n } from '@afk4/i18n';
import { displayPhone } from '@afk4/formatting';
import { Package, Play, Search, Users } from 'lucide-react';
import { initials, type PlayerClientItem } from '../operatorHelpers';
import { Skeleton, EmptyState, Money } from '../operatorPrimitives';
import { Button, FilterChip } from '@afk4/ui/react';
import {
  activePackageLabel,
  isNewClient,
  playerStatusLabel,
  relativeVisitLabel,
  type ClientLiveContext,
  type ClientSegment,
  type ClientSegmentId
} from './playersModel';

// Широкая таблица клиентов (замена master-списка ClientList — см. mock-v7): те же
// поиск/сегменты/skeleton/empty, что и в ClientList, плюс колонки Баланс/Долг/Сейчас-пакет/Визит.
export function ClientsTable({
  clients,
  segments,
  activeSegment,
  selectedClientId,
  search,
  showSkeleton,
  isLoading,
  connected,
  currencyCode,
  canCreatePlayer,
  liveContextByClient,
  nowMs,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  canImport = false,
  onImport,
  onSearchChange,
  onSelectSegment,
  onSelectClient
}: {
  clients: PlayerClientItem[];
  segments: ClientSegment[];
  activeSegment: ClientSegmentId;
  selectedClientId: string | null;
  search: string;
  showSkeleton: boolean;
  isLoading: boolean;
  // Список пришёл с сервера. Без этого пустота значит «ещё не подключились», а не «клиентов нет».
  connected: boolean;
  currencyCode: string;
  canCreatePlayer: boolean;
  liveContextByClient: Map<string, ClientLiveContext>;
  nowMs: number;
  // Справочник идёт страницами: список — не вся база, и без кнопки клиенты дальше первой страницы
  // были бы недостижимы (кроме как поиском).
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  // Перенос гостей из прежней программы — у владельца.
  canImport?: boolean;
  onImport?: () => void;
  onSearchChange: (value: string) => void;
  onSelectSegment: (id: ClientSegmentId) => void;
  onSelectClient: (playerAccountId: string | null) => void;
}) {
  const { t } = useI18n();

  return (
    <section className="table-panel">
      <div className="table-toolbar">
        <label className="tt-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label={t('op.players.list.searchPlaceholder')}
            placeholder={t('op.players.list.searchPlaceholder')}
            value={search}
            onChange={(event) => onSearchChange(event.currentTarget.value)}
          />
        </label>

        <div className="tt-segs" role="group" aria-label={t('op.players.segments.title')}>
          {segments.map((segment) => (
            <FilterChip
              key={segment.id}
              label={segment.label}
              count={segment.count}
              pressed={activeSegment === segment.id}
              onClick={() => onSelectSegment(segment.id)}
            />
          ))}
        </div>

        <div className="tt-spacer" />

        {canImport && onImport ? (
          <Button onClick={onImport}>{t('op.players.import.openBtn')}</Button>
        ) : null}
      </div>

      <div className="ctable-head ctable-grid" aria-hidden="true">
        <span>{t('op.players.table.col.client')}</span>
        <span className="r">{t('op.players.table.col.balance')}</span>
        <span className="r">{t('op.players.table.col.debt')}</span>
        <span>{t('op.players.table.col.now')}</span>
        <span>{t('op.players.table.col.visit')}</span>
      </div>

      <div className="ctable-body">
        {showSkeleton ? (
          <div className="ctable-skeleton" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="ctable-row-skel" />
            ))}
          </div>
        ) : clients.length > 0 ? (
          clients.map((client) => {
            const id = client.playerAccountId ?? null;
            const live = id ? liveContextByClient.get(id)?.session ?? null : null;
            const packageLabel = activePackageLabel(client.activePackageName, client.activePackageRemainingMinutes, t);
            const isDebt = client.debtMinorUnits > 0;
            const isInactive = !client.isActive;
            return (
              <button
                key={id ?? client.name}
                type="button"
                className={`ctable-row ctable-grid${isDebt ? ' debt' : ''}${isInactive ? ' inactive' : ''}${id !== null && id === selectedClientId ? ' selected' : ''}`}
                onClick={() => onSelectClient(id)}
              >
                <span className="cc-client">
                  <span className="cc-av" aria-hidden="true">{initials(client.name)}</span>
                  <span className="cc-id">
                    <span className="cc-name">
                      <span className="nm">{client.name}</span>
                      {isNewClient(client.createdAtUtc, nowMs) && <span className="cc-tag cc-tag--new">{t('op.players.tag.new')}</span>}
                      {isInactive && <span className="cc-tag">{playerStatusLabel(client.status, t)}</span>}
                    </span>
                    <span className="cc-phone">
                      {client.phoneNumber ? displayPhone(client.phoneNumber) : t('op.pos.cart.clientNoPhone')}
                      {client.accountName && (
                        <span className="client-account-name">{t('op.players.accountName', { name: client.accountName })}</span>
                      )}
                    </span>
                  </span>
                </span>
                <span className={`cc-num${client.balanceMinorUnits === 0 ? ' zero' : ''}`}>
                  <Money minorUnits={client.balanceMinorUnits} currencyCode={currencyCode} />
                </span>
                <span className={`cc-num${isDebt ? ' debt' : ' zero'}`}>
                  {isDebt ? <Money minorUnits={client.debtMinorUnits} currencyCode={currencyCode} /> : '—'}
                </span>
                <span className={`cc-now${live ? ' live' : packageLabel ? ' package' : ' none'}`}>
                  {live ? (
                    <>
                      <Play size={13} aria-hidden="true" />
                      <span className="txt">
                        {live.seatName} · {live.untilLabel ? t('op.players.context.until', { time: live.untilLabel }) : t('op.players.context.openTab')}
                      </span>
                    </>
                  ) : packageLabel ? (
                    <>
                      <Package size={13} aria-hidden="true" />
                      <span className="txt">{packageLabel}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="cc-visit">{live ? t('op.players.visit.now') : relativeVisitLabel(client.lastActivityAtUtc, nowMs, t)}</span>
              </button>
            );
          })
        ) : isLoading ? null : (
          <ClientsEmpty
            connected={connected}
            filtered={search.trim() !== '' || activeSegment !== 'all'}
            canCreatePlayer={canCreatePlayer}
            onResetFilter={() => {
              onSearchChange('');
              onSelectSegment('all');
            }}
          />
        )}
        {hasMore && onLoadMore ? (
          <div className="ctable-more">
            <Button onClick={onLoadMore} disabled={loadingMore}>{t('op.players.list.loadMore')}</Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// Пустой список клиентов бывает трёх сортов, и следующий шаг у каждого свой: не подключились —
// подключиться; поиск или отбор никого не нашёл — снять их; базы ещё нет — завести клиента
// кнопкой «Новый клиент» в шапке раздела (или, без права, узнать, кто заводит). Вторая такая же
// кнопка посреди пустого списка была бы второй главной на экране.
function ClientsEmpty({ connected, filtered, canCreatePlayer, onResetFilter }: {
  connected: boolean;
  filtered: boolean;
  canCreatePlayer: boolean;
  onResetFilter: () => void;
}) {
  const { t } = useI18n();
  const icon = <Users size={20} aria-hidden="true" />;
  if (!connected) {
    return <EmptyState icon={icon} title={t('op.players.list.emptyTitle')} next={{ kind: 'elsewhere', hint: t('op.players.list.emptyConnect') }} />;
  }
  if (filtered) {
    return (
      <EmptyState
        icon={icon}
        title={t('op.players.list.emptyTitle')}
        description={t('op.players.list.noMatch')}
        next={{ kind: 'action', label: t('op.empty.resetFilter'), onClick: onResetFilter }}
      />
    );
  }
  return (
    <EmptyState
      icon={icon}
      title={t('op.players.list.noneTitle')}
      next={canCreatePlayer
        ? { kind: 'formAbove' }
        : { kind: 'denied', hint: t('op.players.list.noneDenied') }}
    />
  );
}
