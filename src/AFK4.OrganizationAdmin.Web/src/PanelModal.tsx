import type { ComponentProps } from 'react';
import { useI18n } from '@afk4/i18n';
import { Dialog } from '@afk4/ui/react';

// Окно кита с подписью ✕ из словаря Панели: формы вроде старта сессии или расчёта слишком тесны
// в узкой боковой панели, им нужна полная ширина.
export function PanelModal(props: Omit<ComponentProps<typeof Dialog>, 'closeLabel'>) {
  const { t } = useI18n();
  return <Dialog closeLabel={t('common.close')} {...props} />;
}
