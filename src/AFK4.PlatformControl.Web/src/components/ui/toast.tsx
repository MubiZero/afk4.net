import type { ReactNode } from 'react';
import { ToastProvider as KitToastProvider } from '@afk4/ui/react';
import { useI18n } from '@/i18n/I18nProvider';

export { useToast } from '@afk4/ui/react';

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return <KitToastProvider labels={{ region: t('toast.region'), close: t('common.close') }}>{children}</KitToastProvider>;
}
