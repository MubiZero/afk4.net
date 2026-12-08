import type { ComponentProps } from 'react';

import { cx } from './cx';

// Таблица с настоящей табличной семантикой (счета, тарифы, журнал): <table> в виде кита, приподнятая
// панель .table-panel и строки .pc-table (table.css). Список-карточки с кликом по строке, как в
// разделах Панели, это другой приём (.ctable-row), не эта таблица.

export function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div className="table-panel">
      <table className={cx('pc-table', className)} {...props} />
    </div>
  );
}

export function TableHeader(props: ComponentProps<'thead'>) {
  return <thead {...props} />;
}

export function TableBody(props: ComponentProps<'tbody'>) {
  return <tbody {...props} />;
}

export function TableRow(props: ComponentProps<'tr'>) {
  return <tr {...props} />;
}

export function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return <th scope="col" className={className} {...props} />;
}

export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td className={className} {...props} />;
}
