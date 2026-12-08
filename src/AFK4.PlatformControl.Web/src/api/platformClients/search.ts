import type { PlatformSearchResultDto as PlatformSearchResult } from '@afk4/contracts';
import type { PlatformTransport } from '../platformTransport';

export type { PlatformSearchResult };

export class SearchApi {
  public constructor(private readonly transport: PlatformTransport) {}

  public search(query: string, signal?: AbortSignal): Promise<PlatformSearchResult[]> {
    return this.transport.send('GET', `/api/platform/search?query=${encodeURIComponent(query)}`, undefined, signal);
  }
}
