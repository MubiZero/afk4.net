import type {
  EskhataMerchantConfigDto as EskhataConfigDto,
  UpdateEskhataMerchantConfigRequest as UpdateEskhataConfigRequest
} from '@afk4/contracts';
import { PlatformApiClient } from '../../platformApi';

// The Hash key secret is never returned by the server — only whether one is stored (`hashKeySet`).
// On update, a null/empty `hashKey` keeps the stored secret; a non-empty value replaces it.
export type { EskhataConfigDto, UpdateEskhataConfigRequest };

export function createEskhataConfigClient(api: PlatformApiClient) {
  return {
    get(): Promise<EskhataConfigDto> {
      return api.get<EskhataConfigDto>('payments/eskhata-config');
    },
    update(request: UpdateEskhataConfigRequest): Promise<EskhataConfigDto> {
      return api.post<EskhataConfigDto, UpdateEskhataConfigRequest>('payments/eskhata-config', request);
    }
  };
}
