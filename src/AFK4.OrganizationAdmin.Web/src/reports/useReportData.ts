import { useCallback } from 'react';
import { useI18n } from '@afk4/i18n';
import { useLoadable } from '@afk4/ui/react';
import { projectOperatorError, type OperatorErrorProjection } from '../apiErrors';

export interface ReportData<T> {
  state: 'loading' | 'ready' | 'error';
  data: T | null;
  // Идёт запрос поверх уже показанных данных: они остаются на экране, пока не придут новые.
  refreshing: boolean;
  error?: OperatorErrorProjection;
  reload: () => void;
}

/**
 * Загрузка отчёта за выбранный период.
 *
 * Смена периода — тот же отчёт за другие даты, а не новый экран: данные стоят до прихода новых
 * (`keepOnDepsChange` общего `useLoadable`), а `refreshing` говорит, что они уже не за выбранный
 * период. Заглушка осталась там, где показывать нечего: первая загрузка и повтор после отказа.
 * Цифры за прошлый период под новыми датами были бы неправдой, поэтому отказ их убирает.
 *
 * `load === null` — отчёт не у кого спросить (нет подключения к платформе); `deps` — то, от чего
 * зависит запрос: их смена загружает заново, как и `reload()`.
 */
export function useReportData<T>(load: ((signal: AbortSignal) => Promise<T>) | null, deps: readonly unknown[]): ReportData<T> {
  const { t } = useI18n();
  const projectError = useCallback((reason: unknown) => projectOperatorError(reason, t), [t]);
  const state = useLoadable(
    (signal) => (load === null ? Promise.reject(new Error(t('op.reports.backendRequired'))) : load(signal)),
    deps,
    { keepOnDepsChange: true, projectError }
  );
  if (state.status === 'ready') return { state: 'ready', data: state.data, refreshing: state.refreshing, reload: state.retry };
  if (state.status === 'error') return { state: 'error', data: null, refreshing: false, error: state.error, reload: state.retry };
  return { state: 'loading', data: null, refreshing: false, reload: state.retry };
}
