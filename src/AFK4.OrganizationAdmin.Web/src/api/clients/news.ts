import { PlatformApiClient } from '../../platformApi';
import type { CreateNewsItemRequest, NewsItemDto, NewsScopeDto, UpdateNewsItemRequest } from '@afk4/contracts';
export type { NewsItemDto, NewsScopeDto, OwnerBranchSummaryDto } from '@afk4/contracts';

// Создание и правка принимают тело одной формы.
export type NewsItemInput = CreateNewsItemRequest;

export function createNewsClient(api: PlatformApiClient) {
  return {
    list(): Promise<NewsItemDto[]> {
      return api.get<NewsItemDto[]>('news');
    },
    // Свои филиалы и «на всю сеть» — общий список филиалов требует права владельца.
    scope(): Promise<NewsScopeDto> {
      return api.get<NewsScopeDto>('news/scope');
    },
    create(request: NewsItemInput): Promise<NewsItemDto> {
      return api.post<NewsItemDto, NewsItemInput>('news', request);
    },
    update(id: string, request: UpdateNewsItemRequest): Promise<NewsItemDto> {
      return api.patch<NewsItemDto, UpdateNewsItemRequest>(`news/${id}`, request);
    },
    remove(id: string): Promise<void> {
      return api.delete<void>(`news/${id}`);
    }
  };
}
