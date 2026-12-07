import type { ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';
import { ToastProvider as KitToastProvider } from '@afk4/ui/react';

export { useToast, type ToastAction, type ToastApi, type ToastOptions, type ToastTone } from '@afk4/ui/react';

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return <KitToastProvider labels={{ region: t('op.toast.region'), close: t('op.toast.close') }}>{children}</KitToastProvider>;
}
