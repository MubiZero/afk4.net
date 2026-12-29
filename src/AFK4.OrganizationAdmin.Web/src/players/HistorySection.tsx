import { useI18n } from '@afk4/i18n';
import { ChevronRight, History, RefreshCw } from 'lucide-react';
import type { LedgerEntryDto } from '../operatorApiClients';
import { EmptyState, Skeleton } from '../operatorPrimitives';
import { LedgerRow } from './LedgerRow';
import { ledgerTypeLabel, projectLedgerEntry } from './playersModel';
import { Button } from '@afk4/ui/react';

// Курируемый набор ключевых типов для фильтр-чипов (метки — через ledgerTypeLabel → ledger.type.*).
// Полный список значений в AFK4.Shared.Contracts/Billing/LedgerEntryTypeNames; здесь только частые.
const HISTORY_FILTER_TYPES = ['top_up', 'gameplay_charge', 'package_purchase', 'debt_payment', 'refund'] as const;

// Серверный журнал операций клиента (источник — paged ledger-эндпоинт). Презентационный:
// данные/фильтр/пагинацию держит оркестратор. activeFilter=null → «Все».
// Мини-режим (limit задан, использует ClientDrawer): без фильтр-чипов и «Показать ещё» —
// только первые `limit` компактных строк (без детали/возврата, см. LedgerRow.compact) и
// ссылка «вся история →» (onOpenFull) на полноценный фильтруемый экран.
export function HistorySection({
  entries,
  currencyCode,
  activeFilter,
  onFilterChange,
  hasMore,
  onLoadMore,
  loading,
  errorDetail = null,
  onRetry,
  canRefund,
  onRefund,
  limit,
  onOpenFull,
}: {
  entries: LedgerEntryDto[];
  currencyCode: string;
  activeFilter: string | null;
  onFilterChange: (entryType: string | null) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  loading: boolean;
  errorDetail?: string | null;
  onRetry?: () => void;
  canRefund: boolean;
  onRefund: (entry: LedgerEntryDto) => void;
  limit?: number;
  onOpenFull?: () => void;
}) {
  const { t } = useI18n();
  const isMini = limit !== undefined;
  const visibleEntries = limit !== undefined ? entries.slice(0, limit) : entries;

  return (
    <div className="clients-history-section">
      {isMini ? (
        <div className="recent-head">
          <h3 className="ui-section-label">{t('op.players.wallet.recentTitle')}</h3>
          {onOpenFull && (
            <button type="button" className="recent-link" onClick={onOpenFull}>
              {t('op.players.wallet.allHistory')}
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <div className="clients-history-filters" role="group" aria-label={t('op.players.tabs.history')}>
          <button
            type="button"
            className={`ui-chip ui-chip--filter${activeFilter === null ? ' is-active' : ''}`}
            onClick={() => onFilterChange(null)}
          >
            {t('common.all')}
          </button>
          {HISTORY_FILTER_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`ui-chip ui-chip--filter${activeFilter === type ? ' is-active' : ''}`}
              onClick={() => onFilterChange(type)}
            >
              {ledgerTypeLabel(type, t)}
            </button>
          ))}
        </div>
      )}

      {loading && visibleEntries.length === 0 ? (
        <div className="clients-history-skeleton" aria-hidden="true">
          {Array.from({ length: limit !== undefined ? limit : 6 }).map((_, index) => (
            <Skeleton key={index} className="client-history-skel" />
          ))}
        </div>
      ) : errorDetail !== null ? (
        <div role="alert" className="clients-history-error">
          <p>{t('op.players.history.loadFailed')}. {errorDetail}</p>
          {onRetry && <Button size="sm" onClick={onRetry}>{t('common.retry')}</Button>}
        </div>
      ) : visibleEntries.length === 0 ? (
        isMini ? (
          <EmptyState
            inline
            className="recent-empty"
            title={t('op.players.wallet.recentEmpty')}
            next={{ kind: 'calm', hint: t('op.players.history.emptyDescription') }}
          />
        ) : (
          <EmptyState
            icon={<History size={20} aria-hidden="true" />}
            title={t('op.players.history.emptyTitle')}
            // Пустая выборка по типу — не «у клиента ничего не было»: снимается одной кнопкой.
            next={activeFilter !== null
              ? { kind: 'action', label: t('op.empty.resetFilter'), onClick: () => onFilterChange(null) }
              : { kind: 'calm', hint: t('op.players.history.emptyDescription') }}
          />
        )
      ) : (
        <>
          <div className={isMini ? 'recent-list' : 'clients-history-list ui-ledger-list'}>
            {visibleEntries.map((raw) => {
              const view = projectLedgerEntry(raw, t);
              return (
                <LedgerRow
                  key={view.id}
                  view={view}
                  currencyCode={currencyCode}
                  compact={isMini}
                  canRefund={canRefund}
                  onRefund={() => onRefund(raw)}
                />
              );
            })}
          </div>
          {!isMini && hasMore && (
            <Button block className="clients-history-more" disabled={loading} onClick={onLoadMore}>
              <RefreshCw size={14} aria-hidden="true" />{t('op.players.history.loadMore')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
