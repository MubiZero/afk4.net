import { lazy, type ComponentType } from 'react';

const RETRY_DELAYS_MS = [400, 1500];

/**
 * Раздел Панели отдельным чанком: на слабом ПК стойки первый экран (карта) не разбирает код кассы, склада и
 * отчётов. Чанк тянется по сети, а сеть в клубах плохая: короткий сбой переживаем повторами здесь. `React.lazy`
 * запоминает провал навсегда, поэтому после последней неудачи раздел покажет ошибку до перезапуска приложения
 * (граница ошибок раздела так и пишет), а не будет долбить сеть повторами из рендера.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWorkspace<C extends ComponentType<any>>(load: () => Promise<{ default: C }>, retryDelaysMs = RETRY_DELAYS_MS): C {
  const loadWithRetries = async (): Promise<{ default: C }> => {
    for (const delay of retryDelaysMs) {
      try {
        return await load();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    return load();
  };
  return lazy(loadWithRetries) as unknown as C;
}
