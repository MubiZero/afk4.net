import { useEffect, useRef } from 'react';

/** Связь вернулась — раздел перечитывает своё сам: уходить на «Карту» и обратно не должен никто. */
export function useOnReconnect(isOffline: boolean, reload: () => void): void {
  const wasOffline = useRef(isOffline);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (wasOffline.current && !isOffline) reloadRef.current();
    wasOffline.current = isOffline;
  }, [isOffline]);
}
