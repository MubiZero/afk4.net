import type { ComponentProps } from 'react';
import { Dialog as KitDialog } from '@afk4/ui/react';
import { useI18n } from '@/i18n/I18nProvider';

// Окно кита (то же, что в Панели) с подписью ✕ из словаря Control.
export function Dialog({ open, description, ...props }: Omit<ComponentProps<typeof KitDialog>, 'closeLabel' | 'subtitle'> & {
  open: boolean;
  description?: string;
}) {
  const { t } = useI18n();
  return open ? <KitDialog closeLabel={t('common.close')} subtitle={description} {...props} /> : null;
}
