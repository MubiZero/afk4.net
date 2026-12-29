import { useI18n } from '@afk4/i18n';
import { WindowControls, WindowResizeHandles, handleWindowDragStart, handleWindowTitleDoubleClick } from '../WindowChrome';

// Доступ поддержки кончился: данные клуба с экрана уходят целиком, остаётся одно действие.
export function SupportEndedScreen({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="operator-shell auth-shell" data-density="comfortable">
      <WindowResizeHandles />
      <header
        className="top-command auth-top-command"
        onMouseDown={handleWindowDragStart}
        onDoubleClick={handleWindowTitleDoubleClick}
      >
        <div className="brand-block">
          <img className="brand-logo" src="/afk4-logo-horizontal.svg" alt="AFK4.NET" />
          <span>{t('op.auth.operator')}</span>
        </div>
        <WindowControls />
      </header>
      <main className="auth-workspace">
        <section className="auth-panel">
          <header>
            <h1>{t('op.support.ended.title')}</h1>
            <p>{t('op.support.ended.body')}</p>
          </header>
          <button type="button" className="primary-wide" onClick={onClose}>{t('op.support.ended.close')}</button>
        </section>
      </main>
    </div>
  );
}
