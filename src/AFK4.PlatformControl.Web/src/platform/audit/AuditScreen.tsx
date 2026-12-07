import { useEffect, useState, type ReactNode } from 'react';
import type { AuditApi } from '@/api/platformClients/audit';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import { Page } from '@/components/layout/Page';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonTable } from '@/components/ui/skeletons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/i18n/I18nProvider';
import { useLoadable } from '../useLoadable';
import { auditOutcomeLabel, auditOutcomeVariant, auditSourceLabel, auditTargetLabel } from '@/platform/audit/auditModel';
// Идентификатор объекта на экран не выводится: по нему никто не узнаёт клуб — объект назван
// словами, клуб — своей колонкой.
import { AuditAction } from './AuditAction';

export interface AuditFilters { organizationId: string; action: string; outcome: string; from: string; to: string }

const NO_FILTERS: AuditFilters = { organizationId: '', action: '', outcome: '', from: '', to: '' };

// Поля перечислены явно: владелец маршрута передаёт сюда весь маршрут, и в нём есть не только
// фильтры.
function hasFilters(filters: AuditFilters): boolean {
  return [filters.organizationId, filters.action, filters.outcome, filters.from, filters.to].some(value => value !== '');
}

const OUTCOME_OPTIONS = ['Succeeded', 'Denied', 'Failed'] as const;

export function AuditScreen({ client, organizationsClient, filters, onFiltersChange }: {
  client: Pick<AuditApi, 'search'>;
  /// Список клубов — ради фильтра по клубу. Выбирать из имён, а не вводить идентификатор:
  /// журнал смотрят, когда разбираются с конкретным клубом, а его GUID никто не помнит.
  organizationsClient: Pick<OrganizationsApi, 'listOrganizations'>;
  filters: AuditFilters;
  onFiltersChange: (filters: AuditFilters) => void;
}) {
  const { t, formatDate } = useI18n();
  const [draft, setDraft] = useState(filters);
  const organizations = useLoadable(() => organizationsClient.listOrganizations());
  const state = useLoadable(() => client.search({
    organizationId: filters.organizationId || undefined,
    action: filters.action || undefined,
    outcome: filters.outcome || undefined,
    fromUtc: filters.from ? new Date(`${filters.from}T00:00:00Z`).toISOString() : undefined,
    toUtc: filters.to ? new Date(`${filters.to}T23:59:59.999Z`).toISOString() : undefined,
    limit: 100
  }), [filters.organizationId, filters.action, filters.outcome, filters.from, filters.to]);

  useEffect(() => setDraft(filters), [filters]);

  // Фильтры применяются сразу (решение владельца 29.09): выбор клуба, исхода и дат — в момент
  // выбора, текст действия — по Enter или когда поле отпустили, чтобы не искать на каждую букву.
  const change = (patch: Partial<AuditFilters>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    onFiltersChange(next);
  };

  return <Page width="full" title={t('nav.platform.journal')} tools={(
    <div className="pc-filters">
      <Filter label={t('platform.audit.organization')}>
        {/* Пока список клубов в пути или не доехал, остаётся ввод идентификатора: фильтр по ссылке
            из адресной строки должен работать и без списка. */}
        {organizations.status === 'ready' ? (
          <Select value={draft.organizationId} onChange={e => change({ organizationId: e.target.value })}>
            <option value="">{t('platform.audit.organization.all')}</option>
            {organizations.data.map(organization => (
              <option key={organization.organizationId} value={organization.organizationId}>{organization.name}</option>
            ))}
          </Select>
        ) : (
          <Input value={draft.organizationId} onChange={e => setDraft({ ...draft, organizationId: e.target.value.trim() })} onBlur={() => change({})} onKeyDown={e => { if (e.key === 'Enter') change({}); }} />
        )}
      </Filter>
      <Filter label={t('platform.audit.action')}><Input value={draft.action} onChange={e => setDraft({ ...draft, action: e.target.value })} onBlur={() => { if (draft.action !== filters.action) change({}); }} onKeyDown={e => { if (e.key === 'Enter') change({}); }} /></Filter>
      {/* Исходов ровно три, и писались они руками по-английски: опечатка давала пустой журнал
          без единого намёка, что дело в фильтре. */}
      <Filter label={t('platform.audit.outcome')}>
        <Select value={draft.outcome} onChange={e => change({ outcome: e.target.value })}>
          <option value="">{t('journal.outcome.all')}</option>
          {OUTCOME_OPTIONS.map(outcome => (
            <option key={outcome} value={outcome}>{auditOutcomeLabel(outcome, t)}</option>
          ))}
        </Select>
      </Filter>
      <Filter label={t('platform.audit.from')}><Input type="date" value={draft.from} onChange={e => change({ from: e.target.value })} /></Filter>
      <Filter label={t('platform.audit.to')}><Input type="date" value={draft.to} onChange={e => change({ to: e.target.value })} /></Filter>
    </div>
  )}>
    {state.status === 'error' ? <ErrorState title={t('platform.audit.error')} message={state.message} retryLabel={state.canRetry ? t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} />
      : state.status === 'loading' ? <DeferredSkeleton><SkeletonTable columns={6} rows={6} /></DeferredSkeleton>
      // Пустой журнал и фильтр, под который ничего не подошло, — разные ответы: у второго есть выход.
      : (state.data.records ?? []).length === 0 ? (hasFilters(filters)
        ? <EmptyState message={t('state.empty.filtered')} next={{ label: t('state.empty.resetFilter'), onClick: () => onFiltersChange(NO_FILTERS) }} />
        : <EmptyState message={t('platform.audit.empty')} next="calm" />)
      : <Table><TableHeader><TableRow>
          <TableHead>{t('platform.audit.time')}</TableHead><TableHead>{t('platform.audit.organization')}</TableHead><TableHead>{t('platform.audit.action')}</TableHead><TableHead>{t('platform.audit.target')}</TableHead><TableHead>{t('platform.audit.outcome')}</TableHead><TableHead>{t('platform.audit.source')}</TableHead>
        </TableRow></TableHeader><TableBody>{(state.data.records ?? []).map(record => <TableRow key={record.auditRecordId}>
          <TableCell className="ui-num">{formatDate(record.createdAtUtc)}</TableCell><TableCell>{record.organizationName ?? <code>{record.organizationId}</code>}</TableCell><TableCell><AuditAction action={record.action} /></TableCell><TableCell>{auditTargetLabel(record.targetType, t)}</TableCell><TableCell><Badge variant={auditOutcomeVariant(record.outcome)}>{auditOutcomeLabel(record.outcome, t)}</Badge></TableCell><TableCell>{auditSourceLabel(record.sourceApp, t)}</TableCell>
        </TableRow>)}</TableBody></Table>}
  </Page>;
}

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return <label><span>{label}</span>{children}</label>;
}
