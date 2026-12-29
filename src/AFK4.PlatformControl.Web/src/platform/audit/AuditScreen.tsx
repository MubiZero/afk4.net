import { useEffect, useState } from 'react';
import { utcDayEnd, utcDayStart } from '@afk4/formatting';
import type { AuditApi } from '@/api/platformClients/audit';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import { Page } from '@/components/layout/Page';
import { Input } from '@/components/ui/input';
import { DateRange, Field, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@afk4/ui/react';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonTable } from '@/components/ui/skeletons';
import { useI18n } from '@/i18n/I18nProvider';
import { auditActionOptions } from '@afk4/i18n';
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

// Действия самой платформы клуба не имеют: сервер пишет вместо него пустой идентификатор.
const NO_ORGANIZATION = '00000000-0000-0000-0000-000000000000';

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
    fromUtc: filters.from ? utcDayStart(filters.from) : undefined,
    toUtc: filters.to ? utcDayEnd(filters.to) : undefined,
    limit: 100
  }), [filters.organizationId, filters.action, filters.outcome, filters.from, filters.to]);

  useEffect(() => setDraft(filters), [filters]);

  // Действие из адресной строки, которого в списке нет (старая ссылка), всё равно показывается:
  // иначе журнал отфильтрован, а поле пустое.
  const known = auditActionOptions(t);
  const actionOptions = [
    { value: '', label: t('audit.filter.allActions') },
    ...known,
    ...(draft.action && !known.some(option => option.value === draft.action) ? [{ value: draft.action, label: draft.action }] : [])
  ];

  // Фильтры применяются сразу (решение владельца 29.09): в момент выбора.
  const change = (patch: Partial<AuditFilters>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    onFiltersChange(next);
  };

  return <Page width="full" title={t('nav.platform.journal')} tools={(
    <div className="pc-filters">
      <Field label={t('platform.audit.organization')}>
        {/* Пока список клубов в пути или не доехал, остаётся ввод идентификатора: фильтр по ссылке
            из адресной строки должен работать и без списка. */}
        {organizations.status === 'ready' ? (
          <Select
            value={draft.organizationId}
            onChange={organizationId => change({ organizationId })}
            options={[
              { value: '', label: t('platform.audit.organization.all') },
              ...organizations.data.map(organization => ({ value: organization.organizationId, label: organization.name }))
            ]}
          />
        ) : (
          <Input value={draft.organizationId} onChange={e => setDraft({ ...draft, organizationId: e.target.value.trim() })} onBlur={() => change({})} onKeyDown={e => { if (e.key === 'Enter') change({}); }} />
        )}
      </Field>
      <Field label={t('common.action')}>
        <Select
          value={draft.action}
          onChange={action => change({ action })}
          options={actionOptions}
        />
      </Field>
      {/* Исходов ровно три, и писались они руками по-английски: опечатка давала пустой журнал
          без единого намёка, что дело в фильтре. */}
      <Field label={t('platform.audit.outcome')}>
        <Select
          value={draft.outcome}
          onChange={outcome => change({ outcome })}
          options={[
            { value: '', label: t('journal.outcome.all') },
            ...OUTCOME_OPTIONS.map(outcome => ({ value: outcome, label: auditOutcomeLabel(outcome, t) }))
          ]}
        />
      </Field>
      <DateRange value={draft} onChange={change} fromLabel={t('platform.audit.from')} toLabel={t('platform.audit.to')} />
    </div>
  )}>
    {state.status === 'error' ? <ErrorState title={t('platform.audit.error')} message={state.message} retryLabel={state.canRetry ? t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} />
      : state.status === 'loading' ? <DeferredSkeleton><SkeletonTable columns={6} rows={6} /></DeferredSkeleton>
      // Пустой журнал и фильтр, под который ничего не подошло, — разные ответы: у второго есть выход.
      : (state.data.records ?? []).length === 0 ? (hasFilters(filters)
        ? <EmptyState message={t('state.empty.filtered')} next={{ label: t('state.empty.resetFilter'), onClick: () => onFiltersChange(NO_FILTERS) }} />
        : <EmptyState message={t('platform.audit.empty')} next="calm" />)
      : <Table><TableHeader><TableRow>
          <TableHead>{t('common.time')}</TableHead><TableHead>{t('platform.audit.organization')}</TableHead><TableHead>{t('common.action')}</TableHead><TableHead>{t('common.target')}</TableHead><TableHead>{t('platform.audit.outcome')}</TableHead><TableHead>{t('common.source')}</TableHead>
        </TableRow></TableHeader><TableBody>{(state.data.records ?? []).map(record => <TableRow key={record.auditRecordId}>
          <TableCell className="ui-num">{formatDate(record.createdAtUtc)}</TableCell><TableCell>{record.organizationName ?? (record.organizationId === NO_ORGANIZATION ? t('audit.platform') : <code>{record.organizationId}</code>)}</TableCell><TableCell><AuditAction action={record.action} /></TableCell><TableCell>{auditTargetLabel(record.targetType, t)}</TableCell><TableCell><Badge variant={auditOutcomeVariant(record.outcome)}>{auditOutcomeLabel(record.outcome, t)}</Badge></TableCell><TableCell>{auditSourceLabel(record.sourceApp, t)}</TableCell>
        </TableRow>)}</TableBody></Table>}
  </Page>;
}
