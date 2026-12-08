import type { ComponentProps } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useI18n } from '@afk4/i18n';
import { cx } from './cx';

// Плашка сообщения — атом .ui-alert. Тон — смысл, а не цвет:
//   danger  — ошибка, что-то не вышло (по умолчанию; читалка экрана сразу зачитывает);
//   warning — действие возможно, но у него есть последствие (читалка зачитывает вежливо).
// `spaced` — плашка стоит в рабочей области среди соседей; на входе и в мастере отступ задаёт экран.
// `onDismiss` — плашка, которую можно убрать; подпись «Закрыть» кит берёт из словаря сам.
// `icon` — треугольник перед текстом: у плашек входа и мастера он есть, у строк «не загрузилось» нет.
export interface AlertProps extends ComponentProps<'div'> {
  tone?: 'danger' | 'warning';
  spaced?: boolean;
  icon?: boolean;
  onDismiss?: () => void;
}

export function Alert({ tone = 'danger', spaced = false, icon = false, onDismiss, role, className, children, ...props }: AlertProps) {
  return (
    <div
      role={role ?? (tone === 'warning' ? 'status' : 'alert')}
      className={cx('ui-alert', tone === 'warning' && 'ui-alert--warning', spaced && 'ui-alert--spaced', className)}
      {...props}
    >
      {icon ? <AlertTriangle size={16} aria-hidden="true" /> : null}
      {icon ? <span>{children}</span> : children}
      {onDismiss !== undefined ? <DismissButton onClick={onDismiss} /> : null}
    </div>
  );
}

function DismissButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return <button type="button" className="ui-alert-dismiss" onClick={onClick}>{t('common.close')}</button>;
}
