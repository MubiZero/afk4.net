import { Fragment, type JSX, type ReactNode } from 'react';
import { SkeletonControl, SkeletonLine, skeletonLineWidth as lineWidth } from '@afk4/ui/react';

export { DeferredSkeleton, SkeletonControl, SkeletonLine, SkeletonTabs, SkeletonTiles } from '@afk4/ui/react';

// Заглушка загрузки повторяет форму того, что придёт: таблицу, сетку карточек, форму, плитки.
// Одна форма на всё (четыре строки в карточке) ставила на место сетки карточек полоски, и при
// подмене раскладка прыгала. Здесь форм немного — по видам содержимого, а не по экрану, — и
// собраны они из тех же классов, что и настоящее содержимое: высоту строки таблицы, плитки или
// поля задаёт сам контейнер, поэтому заглушка совпадает с ним без подобранных чисел.
//
// Количество строк и карточек — правдоподобное, а не настоящее: его ещё никто не знает. Совпадают
// каркас и первые строки; то, чего окажется больше или меньше, дорастёт вниз, ничего не сдвигая.

const times = (count: number) => Array.from({ length: count }, (_, index) => index);

// Столько колонок, сколько в grid-template-columns, — с учётом minmax(…, …) и repeat-скобок.
export function gridColumnCount(gridTemplate: string): number {
  let depth = 0;
  let count = 0;
  let inToken = false;
  for (const char of gridTemplate) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      inToken = false;
    } else if (!inToken) {
      inToken = true;
      count += 1;
    }
  }
  return count;
}

// Таблица MgmtTable и её родня на .table-panel/.ctable-*: панель инструментов, шапка, строки.
// Колонки — тот же grid-template, что у настоящей таблицы; колонка меню строки и кнопка в панели
// инструментов — только если они будут и у настоящей (их показывает право, а право известно до
// ответа).
export function SkeletonTable({ gridTemplate, rows = 5, rowActions = false, toolbar }: {
  gridTemplate: string;
  rows?: number;
  rowActions?: boolean;
  toolbar?: { title?: boolean; action?: boolean };
}): JSX.Element {
  const columns = gridColumnCount(gridTemplate);
  const grid = rowActions ? `${gridTemplate} 44px` : gridTemplate;
  return (
    <section className="table-panel mgmt-table" data-skeleton="table" aria-hidden="true">
      {toolbar && (
        <div className="table-toolbar">
          {toolbar.title !== false && <span className="mgmt-tt-title"><SkeletonLine width="9em" /></span>}
          <div className="tt-spacer" />
          {toolbar.action && <SkeletonControl width="10rem" />}
        </div>
      )}
      <div className="ctable-head mgmt-grid" style={{ gridTemplateColumns: grid }}>
        {times(columns).map((column) => <span key={column}><SkeletonLine width="45%" /></span>)}
        {rowActions && <span />}
      </div>
      <div className="ctable-body">
        {times(rows).map((row) => (
          <div key={row} className="ctable-row mgmt-row mgmt-grid" style={{ gridTemplateColumns: grid }}>
            {times(columns).map((column) => (
              <span key={column} className="mgmt-cell"><SkeletonLine width={lineWidth(row + column)} /></span>
            ))}
            {rowActions && <span />}
          </div>
        ))}
      </div>
    </section>
  );
}

// Список строк без шапки (ul > li): категории, расписания. Класс строки — тот же, что у настоящей;
// `trailing` — маленькие кнопки справа, если они будут у настоящей строки.
export function SkeletonRows({ rows, rowClassName, trailing = false }: {
  rows: number;
  rowClassName: string;
  trailing?: boolean;
}): JSX.Element {
  return (
    <ul data-skeleton="list" aria-hidden="true">
      {times(rows).map((row) => (
        <li key={row} className={rowClassName}>
          <SkeletonLine width={lineWidth(row)} />
          {trailing && <SkeletonControl width="9rem" size="sm" />}
        </li>
      ))}
    </ul>
  );
}

// Форма .mgmt-form: подпись над полем, поле высотой контрола; `submit` — кнопка под полями.
export function SkeletonForm({ fields, submit = false }: { fields: number; submit?: boolean }): JSX.Element {
  return (
    <div className="mgmt-form" data-skeleton="form" aria-hidden="true">
      {times(fields).map((index) => (
        <label key={index}>
          <SkeletonLine width={index % 2 === 0 ? '8em' : '11em'} />
          <SkeletonControl />
        </label>
      ))}
      {submit && <SkeletonControl />}
    </div>
  );
}

// Сетка карточек: контейнер сетки экрана (он же задаёт число колонок) и одна карточка, повторённая
// `count` раз. Внутренность карточки у каждого экрана своя и собирается из форм выше.
export function SkeletonCards({ count, className, children }: {
  count: number;
  className: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className={className} data-skeleton="cards" aria-hidden="true">
      {times(count).map((index) => <Fragment key={index}>{children}</Fragment>)}
    </div>
  );
}
