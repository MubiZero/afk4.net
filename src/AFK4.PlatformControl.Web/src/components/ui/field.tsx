import { AlertTriangle } from 'lucide-react';

// Ошибка формы — полоса с красной кромкой (.ui-alert ui-alert--spaced), общая для обеих админок.
export function ErrorBanner({ message, dismissLabel, onDismiss }: {
  message: string | null;
  dismissLabel: string;
  onDismiss?: () => void;
}) {
  if (message === null || message.length === 0) return null;
  return (
    <div className="ui-alert ui-alert--spaced" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{message}</span>
      {onDismiss !== undefined ? (
        <button type="button" className="pc-banner-dismiss" onClick={onDismiss}>{dismissLabel}</button>
      ) : null}
    </div>
  );
}
