import { useRef } from 'react';
import type { PlayerStartOffersDto } from '@afk4/contracts';
import { useLoadable } from '@afk4/ui/react';
import { getJson } from './playerApi';

export interface StartOffersView {
  offers: PlayerStartOffersDto | null;
  failed: boolean;
  loading: boolean;
  /** Перечитать тихо: показанное остаётся на экране, пока не придёт новое. */
  reload: () => void;
}

/** Цены для этого ПК с готовыми суммами (спека, §5.5): считает сервер, экран только показывает. */
export function useStartOffers(baseUrl: string | null): StartOffersView {
  const state = useLoadable(
    (signal) => (baseUrl ? getJson<PlayerStartOffersDto>(baseUrl, '/api/me/this-pc/start-offers', signal) : Promise.reject(new Error('No shell address'))),
    [baseUrl]
  );
  // Последние цены остаются на экране и после сорвавшегося перечитывания: игрок выбирает время по
  // ним, а баннер отказа вместо выбора хуже слегка устаревшей цены, которую сервер всё равно пересчитает.
  const lastOffers = useRef<PlayerStartOffersDto | null>(null);
  if (state.status === 'ready') lastOffers.current = state.data;

  return {
    offers: lastOffers.current,
    failed: state.status === 'error',
    loading: state.status === 'loading' || (state.status === 'ready' && state.refreshing),
    reload: state.retry
  };
}
