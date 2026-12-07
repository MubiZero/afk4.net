import { PlatformMediaRoutes } from '@afk4/contracts';
import type { PlatformTransport } from '../platformTransport';
import type { PlatformMediaPurposeName, PlatformMediaUploadedDto } from '../types';

/** Картинка платформы в общее хранилище (MinIO): обложка каталога или картинка рекламы. */
export function uploadPlatformImage(
  transport: PlatformTransport,
  purpose: PlatformMediaPurposeName,
  file: File
): Promise<PlatformMediaUploadedDto> {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('file', file);
  return transport.send<PlatformMediaUploadedDto>('POST', PlatformMediaRoutes.Upload, form);
}
