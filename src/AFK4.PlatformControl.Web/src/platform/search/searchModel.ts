import type { MessageKey } from '@/i18n/I18nProvider';

// Вид приходит с сервера строкой: новый, ещё не названный здесь, показывается как есть.
export const SEARCH_KIND_LABEL: Record<string, MessageKey> = {
  organization: 'platform.search.kind.organization',
  club: 'platform.search.kind.club',
  owner: 'platform.search.kind.owner'
};

export function kindLabel(kind: string, t: (key: MessageKey) => string): string {
  const key = SEARCH_KIND_LABEL[kind];
  return key === undefined ? kind : t(key);
}

export function nextSearchIndex(current: number, direction: 1 | -1, count: number): number {
  if (count === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : count - 1;
  return (current + direction + count) % count;
}
