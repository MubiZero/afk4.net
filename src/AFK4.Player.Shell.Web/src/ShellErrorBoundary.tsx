import { useEffect, useRef, type ReactNode } from 'react';
import { ErrorBoundary } from '@afk4/ui/react';
import { useI18n } from '@afk4/i18n';

const reloadAfterMs = 3_000;

/**
 * Корневая граница экрана игрока. Без неё ошибка рендера оставляла на киоске белый экран: гость
 * не мог ни войти, ни позвать администратора, а перезапустить страницу в киоске нечем. Теперь
 * экран говорит, что перезапускается, и через три секунды перезагружает страницу сам.
 */
export function ShellErrorBoundary({ children, reload }: {
  children: ReactNode;
  // Подменяется в тестах: настоящая перезагрузка страницы в них ничего не докажет.
  reload?: () => void;
}) {
  const { t } = useI18n();
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);

  return (
    <ErrorBoundary
      className="shell-crash"
      message={t('playerShell.crash.reloading')}
      onCatch={() => {
        reloadTimer.current = setTimeout(reload ?? (() => window.location.reload()), reloadAfterMs);
      }}
    >
      {children}
    </ErrorBoundary>
  );
}
