
export type { Guid, MoneyDto } from '@afk4/contracts';

export interface ReportQuery {
  /** Сутки филиала («2026-06-01»): сервер сам переводит их в мгновения по его часовому поясу. */
  fromDate?: string | null;
  toDate?: string | null;
  shiftId?: string | null;
  /** Язык CSV. */
  locale?: string | null;
  fromUtc?: string | Date | null;
  toUtc?: string | Date | null;
  limit?: number | null;
}
