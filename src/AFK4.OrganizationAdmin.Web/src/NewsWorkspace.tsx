import { useMemo, useRef, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '@afk4/formatting';
import { Newspaper } from 'lucide-react';
import { MediaPurposeNames, NameLimits } from '@afk4/contracts';
import { MgmtTable } from './management/kit/MgmtTable';
import { MgmtDrawer } from './management/kit/MgmtDrawer';
import { ScreenAction } from './management/ManagementScreen';
import { Button, Select, useLoadable } from '@afk4/ui/react';
import { CriticalActionConfirmation, EmptyState, PartialLoadFailure } from './operatorPrimitives';
import { createAuthenticatedOperatorClients } from './operatorHelpers';
import { projectOperatorError } from './apiErrors';
import { side, type Side } from './partialLoad';
import type { OperatorBackendContext } from './operatorTypes';
import type { NewsItemDto, NewsItemInput, NewsScopeDto, OwnerBranchSummaryDto } from './operatorApiClients';
import { DeferredSkeleton, SkeletonTable } from './LoadingSkeleton';
import { MediaUpload } from './components/MediaUpload';

// Колонки списка — одни на таблицу и её заглушку.
const NEWS_GRID = '1.6fr 1fr 0.8fr 1.2fr';

interface NewsClient {
  list(): Promise<NewsItemDto[]>;
  /** Где сотрудник может публиковать: свои филиалы и «на всю сеть», если право во всех. */
  scope(): Promise<NewsScopeDto>;
  create(request: NewsItemInput): Promise<NewsItemDto>;
  update(id: string, request: NewsItemInput): Promise<NewsItemDto>;
  remove(id: string): Promise<void>;
}

const EMPTY = {
  id: null as string | null,
  branchId: '',
  title: '',
  body: '',
  imageUrl: '',
  isPublished: true,
  publishAt: '',
  expiresAt: '',
  showOnPcs: false
};

type NewsData = { items: Side<NewsItemDto[]>; scope: Side<NewsScopeDto> };
const NO_NEWS: NewsItemDto[] = [];
const NO_BRANCHES: OwnerBranchSummaryDto[] = [];

export function NewsWorkspace({
  backend,
  canManage = true,
  client: injectedClient
}: {
  backend: OperatorBackendContext | null;
  // Client-side write gate — see NewsDestination.tsx for why this exists (support sessions can see
  // this screen's data without being able to write it). Defaults to true so every other caller
  // (currently just NewsDestination) keeps today's behaviour without having to think about it.
  canManage?: boolean;
  client?: NewsClient;
}) {
  const { t, formatDate } = useI18n();
  const memoizedClient = useMemo(
    () => (backend ? createAuthenticatedOperatorClients(backend.config, backend.session).news : null),
    [backend?.config, backend?.session]
  );
  const client = injectedClient ?? memoizedClient;

  const [form, setForm] = useState({ ...EMPTY });
  const [error, setError] = useState<string | null>(null);
  const [actionListError, setActionListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null); // id или '__new__' для создания
  const [deleteTarget, setDeleteTarget] = useState<NewsItemDto | null>(null);
  // Сохранение или удаление в пути: второй клик не создаст вторую новость. Ref — для кликов в одном
  // кадре, пока кнопка ещё не перерисовалась неактивной.
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const begin = () => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setSaving(true);
    return true;
  };
  const finish = () => {
    inFlight.current = false;
    setSaving(false);
  };
  const isDrawerOpen = selectedId !== null;
  const isCreate = selectedId === '__new__';

  // Филиалы нужны новостям только ради подписи «где показывается» и выбора в форме: их отказ
  // не должен прятать сами новости, а отказ списка не прячет филиалы. Поэтому обе части едут в
  // данных со своим отказом.
  const loaded = useLoadable<NewsData>(
    async () => {
      const [items, scope] = await Promise.all([side(client!.list()), side(client!.scope())]);
      return { items, scope };
    },
    [client],
    { enabled: client !== null }
  );
  const data = loaded.status === 'ready' ? loaded.data : null;
  const ready = data !== null;
  const items = data?.items.ok === true ? data.items.value : NO_NEWS;
  const branches = data?.scope.ok === true ? data.scope.value.branches : NO_BRANCHES;
  // Управляющий одного филиала на всю сеть не пишет: сервер откажет, и выбора «Все филиалы» у него нет.
  const canPublishToAll = data?.scope.ok === true && data.scope.value.canPublishToAllBranches;
  const listError = actionListError ?? (data?.items.ok === false ? projectOperatorError(data.items.failure, t).detail : null);
  const branchesError = data?.scope.ok === false ? projectOperatorError(data.scope.failure, t) : null;

  const retryList = async () => {
    if (client === null || data === null) return;
    setActionListError(null);
    loaded.apply({ ...data, items: await side(client.list()) });
  };

  const retryBranches = async () => {
    if (client === null || data === null) return;
    loaded.apply({ ...data, scope: await side(client.scope()) });
  };

  const reload = async () => {
    if (client === null || data === null) return;
    loaded.apply({ ...data, items: { ok: true, value: await client.list() } });
  };

  const edit = (item: NewsItemDto) => {
    setError(null);
    setForm({
      id: item.id,
      branchId: item.branchId ?? '',
      title: item.title,
      body: item.body,
      imageUrl: item.imageUrl ?? '',
      isPublished: item.isPublished,
      publishAt: toDateTimeLocalValue(item.publishAtUtc),
      expiresAt: toDateTimeLocalValue(item.expiresAtUtc),
      showOnPcs: item.showOnPcs ?? false
    });
    setSelectedId(item.id);
  };

  const openCreate = () => {
    // Кому «вся сеть» закрыта, у того новость сразу в его филиале, а не в запрещённом «Все».
    setForm({ ...EMPTY, branchId: canPublishToAll ? '' : branches[0]?.branchId ?? '' });
    setError(null);
    setSelectedId('__new__');
  };

  const save = async () => {
    if (client === null) return;
    if (!form.title.trim() || !form.body.trim()) {
      setError(t('op.news.errorRequired'));
      return;
    }
    const publishAtUtc = fromDateTimeLocalValue(form.publishAt);
    const expiresAtUtc = fromDateTimeLocalValue(form.expiresAt);
    if (publishAtUtc !== null && expiresAtUtc !== null && publishAtUtc >= expiresAtUtc) {
      setError(t('op.news.errorWindow'));
      return;
    }
    setError(null);
    const request: NewsItemInput = {
      branchId: form.branchId === '' ? null : form.branchId,
      title: form.title.trim(),
      body: form.body.trim(),
      imageUrl: form.imageUrl.trim() === '' ? null : form.imageUrl.trim(),
      isPublished: form.isPublished,
      publishAtUtc,
      expiresAtUtc,
      showOnPcs: form.showOnPcs
    };
    if (!begin()) return;
    try {
      if (form.id === null) {
        await client.create(request);
      } else {
        await client.update(form.id, request);
      }
    } catch (reason) {
      // Отказ сервера — в форме, где человек его увидит; введённое остаётся на месте.
      setError(projectOperatorError(reason, t).detail);
      finish();
      return;
    }
    setForm({ ...EMPTY });
    setSelectedId(null);
    finish();
    await reload().catch((reason) => setActionListError(projectOperatorError(reason, t).detail));
  };

  const remove = async (id: string) => {
    if (client === null || !begin()) return;
    try {
      await client.remove(id);
    } catch (reason) {
      setError(projectOperatorError(reason, t).detail);
      finish();
      return;
    }
    setSelectedId(null);
    setForm({ ...EMPTY });
    finish();
    await reload().catch((reason) => setActionListError(projectOperatorError(reason, t).detail));
  };

  if (!ready) {
    return (
      <DeferredSkeleton>
        <div className="mgmt-master-detail">
          <SkeletonTable gridTemplate={NEWS_GRID} />
        </div>
      </DeferredSkeleton>
    );
  }

  if (listError !== null) {
    return (
      <EmptyState
        title={t('op.management.state.errorTitle')}
        description={listError}
        next={{ kind: 'action', label: t('op.management.state.retry'), onClick: retryList }}
      />
    );
  }

  const branchName = (branchId: string | null) =>
    branchId === null ? t('op.news.allBranches') : (branches.find((b) => b.branchId === branchId)?.name ?? '—');

  const windowLabel = (item: NewsItemDto) => {
    const from = item.publishAtUtc ? formatDate(item.publishAtUtc) : '';
    const to = item.expiresAtUtc ? formatDate(item.expiresAtUtc) : '';
    if (!from && !to) return '—';
    return t('common.range', { from: from || '…', to: to || '…' });
  };

  return (
    <div className="mgmt-master-detail">
      {branchesError !== null && (
        <PartialLoadFailure text={t('op.news.branchesFailed', { reason: branchesError.detail })} failure={branchesError} onRetry={retryBranches} />
      )}
      <MgmtTable<NewsItemDto>
        columns={[
          { key: 'title', header: t('op.news.fieldTitle'), render: (n) => n.title },
          { key: 'branch', header: t('common.branch'), render: (n) => branchName(n.branchId) },
          {
            key: 'status',
            header: t('common.status'),
            render: (n) => (
              <span className="mgmt-inline-tags">
                <span className={`ui-chip ui-chip--status ui-chip--xs ${n.isPublished ? 'is-live' : 'is-neutral'}`}>
                  {n.isPublished ? t('op.news.statusPublished') : t('op.news.draftTag')}
                </span>
                {n.showOnPcs ? <span className="ui-chip ui-chip--xs is-neutral">{t('op.news.onPcsTag')}</span> : null}
              </span>
            )
          },
          { key: 'window', header: t('op.news.col.window'), render: (n) => windowLabel(n) }
        ]}
        rows={items}
        rowKey={(n) => n.id}
        gridTemplate={NEWS_GRID}
        selectedKey={isCreate ? null : selectedId}
        onSelectRow={(n) => edit(n)}
        empty={{
          icon: <Newspaper size={22} aria-hidden="true" />,
          title: t('op.news.empty'),
          description: t('op.news.emptyDescription'),
          next: canManage ? { kind: 'formAbove' } : { kind: 'denied', hint: t('op.empty.denied.managerOrOwner') }
        }}
      />
      {/* Главная кнопка раздела — в шапке экрана; у пустого списка второй такой же нет. */}
      {canManage && (
        <ScreenAction>
          <Button variant="primary" onClick={openCreate}>{t('op.news.addCta')}</Button>
        </ScreenAction>
      )}

      {isDrawerOpen && (
        <MgmtDrawer
          title={isCreate ? t('op.news.createTitle') : (form.title || t('op.news.createTitle'))}
          subtitle={isCreate ? undefined : (form.isPublished ? t('op.news.statusPublished') : t('op.news.draftTag'))}
          onClose={() => { setSelectedId(null); setForm({ ...EMPTY }); setError(null); }}
          footer={
            canManage ? (
              <div className="mgmt-form-actions">
                {!isCreate && (
                  <Button
                    variant="danger"
                    disabled={saving}
                    onClick={() => setDeleteTarget(items.find((n) => n.id === form.id) ?? null)}
                  >
                    {t('common.delete')}
                  </Button>
                )}
                <Button variant="primary" disabled={saving} onClick={() => void save()}>
                  {t('common.save')}
                </Button>
              </div>
            ) : undefined
          }
        >
          <form className="mgmt-form" onSubmit={(event) => { event.preventDefault(); if (canManage && !saving) void save(); }}>
            <label>
              {t('op.news.fieldTitle')}
              <input value={form.title} maxLength={NameLimits.TitleMax} disabled={!canManage} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </label>
            <label>
              {t('common.branch')}
              {/* Без списка филиалов выбирать не из чего, а показать «Все филиалы» у новости одного
                  филиала — значит соврать и тихо перенаправить её при сохранении. Поле замирает
                  на том, что есть, причина — в строке над таблицей. */}
              <Select
                value={form.branchId}
                disabled={!canManage || branchesError !== null}
                onChange={(branchId) => setForm({ ...form, branchId })}
                options={[
                  ...(canPublishToAll || form.branchId === '' ? [{ value: '', label: t('op.news.allBranches') }] : []),
                  ...(branchesError !== null && form.branchId !== '' ? [{ value: form.branchId, label: '—' }] : []),
                  ...branches.map((branch) => ({ value: branch.branchId, label: branch.name }))
                ]}
              />
            </label>
            <label>
              {t('op.news.fieldBody')}
              <textarea value={form.body} disabled={!canManage} onChange={(event) => setForm({ ...form, body: event.target.value })} rows={5} />
            </label>
            <label>
              {t('op.news.fieldImage')}
              {/* Загрузка кладёт картинку в медиа-хранилище и ставит сюда её адрес; без бэкенда (в
                  тестах экрана) остаётся поле адреса. */}
              {backend ? (
                <MediaUpload
                  value={form.imageUrl === '' ? null : form.imageUrl}
                  purpose={MediaPurposeNames.NewsImage}
                  branchId={form.branchId === '' ? backend.branchId : form.branchId}
                  backend={backend}
                  disabled={!canManage}
                  onChange={(media) => setForm((current) => ({ ...current, imageUrl: media?.url ?? '' }))}
                />
              ) : (
                <input value={form.imageUrl} disabled={!canManage} onChange={(event) => setForm({ ...form, imageUrl: event.target.value })} />
              )}
            </label>
            <label className="mgmt-check">
              <input
                type="checkbox"
                checked={form.isPublished}
                disabled={!canManage}
                onChange={(event) => setForm({ ...form, isPublished: event.target.checked })}
              />
              {t('op.news.published')}
            </label>
            <label className="mgmt-check">
              <input
                type="checkbox"
                checked={form.showOnPcs}
                disabled={!canManage}
                onChange={(event) => setForm({ ...form, showOnPcs: event.target.checked })}
              />
              {t('op.news.showOnPcs')}
            </label>
            <p className="mgmt-drawer-hint">{t('op.news.showOnPcsHint')}</p>
            <label>
              {t('op.news.publishAt')}
              <input type="datetime-local" value={form.publishAt} disabled={!canManage} onChange={(event) => setForm({ ...form, publishAt: event.target.value })} />
            </label>
            <label>
              {t('op.news.expiresAt')}
              <input type="datetime-local" value={form.expiresAt} disabled={!canManage} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} />
            </label>
            {error && <p className="ui-inline-error" role="alert">{error}</p>}
          </form>
        </MgmtDrawer>
      )}

      {deleteTarget && (
        <CriticalActionConfirmation
          title={t('op.news.deleteTitle')}
          detail={deleteTarget.title}
          impact={t('op.news.deleteImpact')}
          confirmLabel={t('common.delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => { const id = deleteTarget.id; setDeleteTarget(null); void remove(id); }}
        />
      )}
    </div>
  );
}
