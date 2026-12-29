import { useState, type JSX, type ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';
import type { ReportDateRange } from './reportRange';
import { DeferredSkeleton, SkeletonTiles } from '../LoadingSkeleton';
import { Button, DateRange, Spinner, useDeferredFlag } from '@afk4/ui/react';
import { projectOperatorError, type OperatorErrorProjection } from '../apiErrors';
import { LoadFailureState } from '../operatorPrimitives';

// Тело вкладки отчёта: панель периода, затем заглушка, отказ или содержимое. Своего заголовка нет:
// имя отчёта — выбранная вкладка в шапке раздела «Отчёты». Раньше каждый отчёт жил во вложенном
// экране Управления, и под вкладкой «Сводка» стояло ещё раз «Главное за выбранный день / Сводка».
export function ReportScreen({ state, skeleton, failure, onRetry, controls, narrow = false, children }: {
  state: 'loading' | 'error' | 'ready';
  skeleton: ReactNode;
  failure?: OperatorErrorProjection;
  onRetry?: () => void;
  controls?: ReactNode;
  /** Форма, а не таблица, — мера чтения вместо всей ширины. */
  narrow?: boolean;
  children: ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={`reports-screen${narrow ? ' reports-screen--narrow' : ''}`}>
      {controls}
      {state === 'loading' ? (
        <DeferredSkeleton>{skeleton}</DeferredSkeleton>
      ) : state === 'error' ? (
        <LoadFailureState title={t('op.management.state.errorTitle')} failure={failure ?? projectOperatorError(undefined, t)} onRetry={onRetry} />
      ) : children}
    </div>
  );
}

// Панель периода от ответа не зависит и стоит в ReportScreen.controls — на месте и при
// загрузке, и при отказе. `refreshing` — идёт запрос за новый период поверх показанных данных.
export function ReportRangeControls({ range, onChange, onRefresh, onExport, refreshing = false }: {
  range: ReportDateRange;
  onChange: (range: ReportDateRange) => void;
  onRefresh: () => void;
  /** Выгрузка: пока обещание идёт, кнопка занята, отказ показан рядом с причиной. */
  onExport?: () => Promise<void>;
  refreshing?: boolean;
}): JSX.Element {
  const { t } = useI18n();
  // Тот же порог, что у заглушки: быстрый ответ не мигает признаком обновления.
  const showRefreshing = useDeferredFlag(refreshing);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await onExport?.();
    } catch (error) {
      setExportError(projectOperatorError(error, t).detail);
    } finally {
      setExporting(false);
    }
  };
  return (
    <div className="reports-range" aria-label={t('op.reports.range')}>
      <DateRange value={range} onChange={onChange} fromLabel={t('op.common.from')} toLabel={t('op.common.to')} />
      <Button variant="primary" onClick={onRefresh}>{t('op.common.apply')}</Button>
      {onExport ? <Button busy={exporting} onClick={() => void runExport()}>{t('common.exportCsv')}</Button> : null}
      {showRefreshing ? (
        <span className="reports-refreshing" role="status">
          <Spinner size={14} />
          {t('op.reports.refreshing')}
        </span>
      ) : null}
      {exportError && <p className="ui-inline-error" role="alert">{exportError}</p>}
    </div>
  );
}

// Тело отчёта. Пока идёт запрос за новый период, прошлые цифры остаются на месте, но приглушены:
// они уже не за те даты, что в полях, и выдавать их за ответ нельзя.
export function ReportBody({ refreshing, children }: { refreshing: boolean; children: ReactNode }): JSX.Element {
  const dimmed = useDeferredFlag(refreshing);
  return <div className="reports-body" aria-busy={dimmed || undefined} data-refreshing={dimmed || undefined}>{children}</div>;
}

// Строка цифр отчёта (.reports-figures) — по плитке на цифру.
export function ReportFiguresSkeleton({ count }: { count: number }): JSX.Element {
  return <SkeletonTiles count={count} className="reports-figures" />;
}
