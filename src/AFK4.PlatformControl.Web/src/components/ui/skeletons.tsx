import { Fragment, type ReactNode } from 'react';
import { SkeletonControl, SkeletonLine, skeletonLineWidth as lineWidth } from '@afk4/ui/react';

export { DeferredSkeleton, SKELETON_DELAY_MS, SkeletonControl, SkeletonLine, SkeletonTabs, SkeletonTiles } from '@afk4/ui/react';

// Заглушка загрузки повторяет форму того, что придёт: таблицу, список строк, плитки с цифрами,
// график. Раньше на месте любого содержимого стояли одинаковые полосы по 56px в приподнятой
// панели, и при подмене раскладка прыгала: таблица выше и ниже полос, у графика своя высота,
// у карточки раздела — шапка с кнопкой. Форм здесь немного — по видам содержимого, а не по
// экрану, — и собраны они из тех же классов, что и настоящее содержимое (.pc-table,
// .management-panel, .pc-analytics-tile…): высоту строки, плитки или шапки задаёт сам контейнер,
// поэтому заглушка совпадает с ним без подобранных чисел.
//
// Количество строк — правдоподобное, а не настоящее: его ещё никто не знает. Совпадают каркас и
// первые строки; то, чего окажется больше или меньше, дорастёт вниз, ничего не сдвигая.

const times = (count: number) => Array.from({ length: count }, (_, index) => index);

// Карточка раздела (Card): шапка с заголовком, при нужде — подпись под ним и кнопка справа (её
// показывает право, а право известно до ответа), тело — любая форма ниже.
export function SkeletonCard({ action = false, description = false, children }: {
  action?: boolean;
  description?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="management-panel" aria-hidden="true">
      <div className="mgmt-section-title">
        {description
          ? <div><SkeletonLine width="10em" /><p className="mgmt-drawer-hint"><SkeletonLine width="16em" /></p></div>
          : <SkeletonLine width="10em" />}
        {action ? <SkeletonControl width="9rem" /> : null}
      </div>
      {children !== undefined ? <div className="pc-panel-body">{children}</div> : null}
    </section>
  );
}

// Таблица .pc-table: шапка и строки в той же разметке, что у настоящей, — высоту им задают th/td.
export function SkeletonTable({ columns, rows = 4 }: { columns: number; rows?: number }) {
  return (
    <div className="table-panel" data-skeleton="table" aria-hidden="true">
      <table className="pc-table">
        <thead>
          <tr>{times(columns).map(column => <th key={column}><SkeletonLine width="50%" /></th>)}</tr>
        </thead>
        <tbody>
          {times(rows).map(row => (
            <tr key={row}>{times(columns).map(column => <td key={column}><SkeletonLine width={lineWidth(row + column)} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Список строк без шапки: очередь счетов (.pc-queue-row), строки карточки клиента (.pc-list-row),
// пары «метка — значение» (.pc-kv). Класс строки — тот же, что у настоящей; `trailing` — кнопка
// справа, если у настоящей строки она будет. `as="ul"` — строки в своём списке (className — его
// класс); без него строки встают прямо в родителя, как настоящие, и берут его зазоры.
export function SkeletonRows({ rows, className, rowClassName, trailing = false, as }: {
  rows: number;
  className?: string;
  rowClassName: string;
  trailing?: boolean;
  as?: 'ul';
}) {
  const Row = as === 'ul' ? 'li' : 'div';
  const items = times(rows).map(row => (
    <Row key={row} className={rowClassName} data-skeleton={as === 'ul' ? undefined : 'list'} aria-hidden="true">
      <SkeletonLine width={lineWidth(row)} />
      {trailing ? <SkeletonControl width="8rem" size="sm" /> : null}
    </Row>
  ));
  return as === 'ul'
    ? <ul className={className} data-skeleton="list" aria-hidden="true">{items}</ul>
    : <>{items}</>;
}

// График: та же обёртка .pc-analytics-chart и та же высота, что передаётся ResponsiveContainer.
export function SkeletonChart({ height }: { height: number }) {
  return (
    <div className="pc-analytics-chart" data-skeleton="chart" aria-hidden="true">
      <span className="skeleton-block" style={{ display: 'block', height }} />
    </div>
  );
}

// Повторить одну и ту же форму `count` раз — стопка карточек, у каждой свой каркас.
export function SkeletonRepeat({ count, children }: { count: number; children: ReactNode }) {
  return <>{times(count).map(index => <Fragment key={index}>{children}</Fragment>)}</>;
}
