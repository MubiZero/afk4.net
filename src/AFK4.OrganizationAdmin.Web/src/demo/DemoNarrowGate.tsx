import { useState, type ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';

// Уже этого Панель не складывается (min-width в 02-shell.css): на телефоне она выходит обрезанной.
const PANEL_MIN_WIDTH = 960;

/**
 * Заставка публичного демо на узком экране: честно сказать, что Панели нужен большой экран, и
 * предложить экран игрока, который на телефоне помещается. Меряем экран устройства, а не окно:
 * из-за min-width самой Панели окно на телефоне тоже «960».
 */
export function DemoNarrowGate({ children, screenWidth = window.screen.width }: { children: ReactNode; screenWidth?: number }) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  if (opened || screenWidth >= PANEL_MIN_WIDTH) return <>{children}</>;

  return (
    <main className="demo-gate">
      <h1>{t('op.demo.narrow.title')}</h1>
      <p>{t('op.demo.narrow.body')}</p>
      <a className="demo-gate-primary" href="./shell/">{t('op.demo.shellLink')}</a>
      <button type="button" className="demo-gate-secondary" onClick={() => setOpened(true)}>{t('op.demo.narrow.open')}</button>
    </main>
  );
}
