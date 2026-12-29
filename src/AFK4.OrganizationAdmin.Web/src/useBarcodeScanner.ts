import { useEffect, useRef } from 'react';
import { feedScanner, EMPTY_SCANNER, type ScannerOptions, type ScannerState } from './barcodeScanner';

// Через родной сеттер и событие input: иначе React не заметит, что значение вернули.
function restore(field: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new window.Event('input', { bubbles: true }));
}

export function useBarcodeScanner(enabled: boolean, onScan: (code: string) => void, opts?: ScannerOptions): void {
  const stateRef = useRef<ScannerState>(EMPTY_SCANNER);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) { stateRef.current = EMPTY_SCANNER; return; }
    // Первый символ кода ещё не отличить от набора руками, и он успевает попасть в поле с фокусом.
    // Помним, что там было, и возвращаем, когда стало ясно, что это сканер.
    let typedInto: { field: HTMLInputElement; value: string } | null = null;
    function handle(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = feedScanner(stateRef.current, e.key, performance.now(), opts);
      stateRef.current = step.state;
      if (step.state.buffer.length === 1 && !step.capture) {
        typedInto = e.target instanceof HTMLInputElement ? { field: e.target, value: e.target.value } : null;
      }
      if (step.capture) e.preventDefault();
      if (step.scanned) {
        if (typedInto && typedInto.field.value !== typedInto.value) restore(typedInto.field, typedInto.value);
        typedInto = null;
        onScanRef.current(step.scanned);
      }
    }
    window.addEventListener('keydown', handle, true); // capture-фаза: перехватить до полей
    return () => window.removeEventListener('keydown', handle, true);
  }, [enabled, opts]);
}
