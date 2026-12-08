import { useI18n } from '@afk4/i18n';
import { DeferredSkeleton } from './LoadingSkeleton';
import { Skeleton } from './operatorPrimitives';

// Пока подгружается код раздела: тихий каркас (шапка + строки) в области контента. Быстрая загрузка его
// не покажет (отложенный показ), рельс и шапка остаются на месте.
export function WorkspaceLoading() {
  const { t } = useI18n();
  return (
    <DeferredSkeleton>
      <div className="workspace-loading" role="status" aria-label={t('op.shell.workspaceLoading')} aria-busy="true">
        <Skeleton className="workspace-loading-head" />
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="workspace-loading-row" />
        ))}
      </div>
    </DeferredSkeleton>
  );
}
