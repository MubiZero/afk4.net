import { useEffect, useState, type ReactNode } from 'react';

// Атомы заглушек загрузки обеих админок. Формы целиком (таблица, карточка, форма) собираются в
// приложениях из этих атомов и классов самого экрана: высоту строки, плитки или поля задаёт тот же
// контейнер, что у настоящего содержимого, поэтому при подмене раскладка не прыгает.

// Ожидание не рисуется сразу: почти все ответы приходят быстрее, чем человек успевает что-то
// прочитать, и заглушка тогда только мигает. 180 мс тишины, потом форма: медленный ответ покажет
// ожидание так же, просто на пятую долю секунды позже.
export const SKELETON_DELAY_MS = 180;

/** true, только когда `active` продержался `delayMs`; сбрасывается сразу, как `active` погас. */
export function useDeferredFlag(active: boolean, delayMs = SKELETON_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return undefined;
    }
    const id = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(id);
  }, [active, delayMs]);
  return shown;
}

export function DeferredSkeleton({ children }: { children: ReactNode }) {
  return useDeferredFlag(true) ? <>{children}</> : null;
}

const LINE_WIDTHS = ['72%', '48%', '60%', '36%', '54%'];
/** Правдоподобная ширина строки номер `index`: ровный столбец одинаковых полос выглядит как сбой. */
export const skeletonLineWidth = (index: number) => LINE_WIDTHS[index % LINE_WIDTHS.length];
const times = (count: number) => Array.from({ length: count }, (_, index) => index);

// Одна строка текста в шрифте контейнера. Элемент <i>, а не <span>: правила экранов вида
// `.reports-trend span { font-size: 12px }` цепляют любой span и подменили бы заглушке высоту.
export function SkeletonLine({ width = '60%' }: { width?: string }) {
  return <i className="skeleton-line" style={{ width }} aria-hidden="true">&nbsp;</i>;
}

// Поле ввода или кнопка высотой контрола: `sm` под .ui-btn--sm, `lg` под крупную кнопку.
export function SkeletonControl({ width, size }: { width?: string; size?: 'sm' | 'lg' }) {
  return (
    <span
      className={size === undefined ? 'skeleton-block skeleton-control' : `skeleton-block skeleton-control skeleton-control--${size}`}
      style={width === undefined ? undefined : { width }}
      aria-hidden="true"
    />
  );
}

// Вкладки .ui-tabs по числу настоящих, чтобы полоса не появлялась над содержимым вдогонку.
export function SkeletonTabs({ count }: { count: number }) {
  return (
    <div className="ui-tabs" aria-hidden="true">
      {times(count).map(index => <span key={index} className="ui-tab"><SkeletonLine width="6em" /></span>)}
    </div>
  );
}

// Плитки с цифрами. Разметка у экранов двух видов, и заглушка повторяет обе: пары «термин —
// значение» (<dl><div><dt/><dd/></div></dl>) или подписанные span'ы внутри <div>
// (labelClassName/valueClassName). Оформление плитки задают классы самого экрана.
export function SkeletonTiles({ count, className, tileClassName, labelClassName, valueClassName }: {
  count: number;
  className: string;
  tileClassName?: string;
  labelClassName?: string;
  valueClassName?: string;
}) {
  if (labelClassName !== undefined) {
    return (
      <div className={className} data-skeleton="tiles" aria-hidden="true">
        {times(count).map(index => (
          <div key={index} className={tileClassName}>
            <span className={labelClassName}><SkeletonLine width="60%" /></span>
            <span className={valueClassName}><SkeletonLine width="45%" /></span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <dl className={className} data-skeleton="tiles" aria-hidden="true">
      {times(count).map(index => (
        <div key={index} className={tileClassName}>
          <dt><SkeletonLine width="60%" /></dt>
          <dd><SkeletonLine width="45%" /></dd>
        </div>
      ))}
    </dl>
  );
}
