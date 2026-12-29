import { Fragment, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Alert } from './Alert';
import { Button } from './Button';
import { cx } from './cx';

// Что человеку делать перед пустым списком. Проп обязателен, и в этом весь смысл: «Нет товаров»
// без следующего шага оставляет перед стеной, а пока проп был необязательным, его не передал ни
// один список. Молчание тоже бывает верным ответом — но это решение с названной причиной.
export type EmptyNext =
  /** Следующий шаг — кнопка здесь же: завести первое, пригласить, сбросить фильтр. `hint` — строка
   *  над кнопкой, когда шаг делается в другом разделе и кнопка туда ведёт («Залы и места заводят
   *  в Управлении» + «Открыть залы»): человек видит и где, и как туда попасть. */
  | { kind: 'action'; label: string; onClick: () => void; hint?: string }
  /** Шаг есть, но не у этого человека: кнопки нет, строка называет, у кого право. */
  | { kind: 'denied'; hint: string }
  /** Шаг делается в другом месте; строка называет где. */
  | { kind: 'elsewhere'; hint: string }
  /** Пусто — и это нормально: делать нечего, строка говорит, что здесь появится. */
  | { kind: 'calm'; hint: string }
  /** Поле, форма или главная кнопка раздела, которые решают дело, стоят прямо над списком (в шапке
   *  экрана) — кнопка в пустом состоянии их только повторила бы. */
  | { kind: 'formAbove' };

function nextHint(next: EmptyNext): string | undefined {
  if (next.kind === 'action') return next.hint;
  return next.kind === 'denied' || next.kind === 'elsewhere' || next.kind === 'calm' ? next.hint : undefined;
}

const endsSentence = (line: ReactNode) => typeof line !== 'string' || /[.!?…:]$/.test(line.trim());

// Пустой набор — это реальность, а не ошибка. `inline` — строка-заголовок и пояснение в классе
// вызывающего, для панелей, где под пустоту мало места; решение о следующем шаге то же самое.
export function EmptyState({ icon, title, description, next, inline = false, className }: {
  icon?: ReactNode;
  title?: string;
  description?: ReactNode;
  next: EmptyNext;
  inline?: boolean;
  className?: string;
}) {
  const hint = nextHint(next);
  const action = next.kind === 'action' ? next : undefined;
  if (inline) {
    // Заголовок отдельной строкой с точкой, пояснение под ним: подряд в одну строку они читались
    // одной склеенной фразой («Счетов нет Счета появятся здесь»).
    const lines = [description, hint].filter(Boolean);
    const stop = lines.length > 0 && title && !endsSentence(title) ? '.' : '';
    return (
      <p className={className}>
        {title ? <strong className="empty-inline-title">{title}{stop ? <span>{stop}</span> : null}</strong> : null}
        {lines.map((line, index) => (
          <Fragment key={index}>
            {index > 0 ? (endsSentence(lines[index - 1]) ? ' ' : '. ') : title ? ' ' : null}
            <span>{line}</span>
          </Fragment>
        ))}
        {action ? (
          <>
            {' '}
            <Button variant="ghost" size="sm" onClick={action.onClick}>{action.label}</Button>
          </>
        ) : null}
      </p>
    );
  }
  return (
    <StatePanel icon={icon} title={title} description={description} hint={hint} className={className}>
      {action ? <Button variant="primary" size="sm" className="empty-state-action" onClick={action.onClick}>{action.label}</Button> : null}
    </StatePanel>
  );
}

// Не загрузилось: что именно (`title`), почему (`detail`) и что делать (`hint` — к кому идти за
// доступом). Кнопки повтора нет, когда повтор не поможет: отказ по правам нажатием не чинится, и
// кнопка, обещающая обратное, уводит от единственного настоящего действия.
//
// `inline` — часть экрана не пришла, а остальное уже на виду: одна строка рядом с показанным и
// «Повторить» только для этой части. Деньги и статус остаются на экране, а не тонут под заглушкой.
export function LoadFailure({ title, detail, hint, retry, inline = false, className }: {
  title?: string;
  detail: ReactNode;
  hint?: string;
  retry?: { label: string; onClick: () => void };
  inline?: boolean;
  className?: string;
}) {
  if (inline) {
    return (
      <Alert spaced className={className}>
        {detail}
        {hint ? ` ${hint}` : null}
        {retry ? (
          <>
            {' '}
            <Button variant="ghost" size="sm" onClick={retry.onClick}>{retry.label}</Button>
          </>
        ) : null}
      </Alert>
    );
  }
  return (
    <StatePanel role="alert" icon={<AlertTriangle size={22} />} title={title} description={detail} hint={hint} className={className}>
      {retry ? <Button variant="primary" size="sm" className="empty-state-action" onClick={retry.onClick}>{retry.label}</Button> : null}
    </StatePanel>
  );
}

function StatePanel({ icon, title, description, hint, role, className, children }: {
  icon?: ReactNode;
  title?: string;
  description?: ReactNode;
  hint?: string;
  role?: 'alert';
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cx('empty-state', className)} role={role}>
      {icon ? <div className="empty-state-icon" aria-hidden="true">{icon}</div> : null}
      {title ? <strong role="heading" aria-level={2}>{title}</strong> : null}
      {description ? <span>{description}</span> : null}
      {hint ? <span>{hint}</span> : null}
      {children}
    </div>
  );
}
