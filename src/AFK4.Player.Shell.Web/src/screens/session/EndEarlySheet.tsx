import { useState } from 'react';
import { useAttemptKey } from '@afk4/http';
import type { MoneyDto, PlayerEndQuoteDto, PlayerSelfEndSessionResponse } from '@afk4/contracts';
import { formatDuration } from '@afk4/formatting';
import { formatMinorUnits, useI18n, type MessageKey } from '@afk4/i18n';
import { getJson, postJson } from '../../api/playerApi';
import { sessionActionErrorKey } from '../../model/session';
import { Sheet } from '../../ui/Sheet';
import { Button, useLoadable } from '@afk4/ui/react';

interface EndEarlySheetProps {
  baseUrl: string;
  sessionId: string;
  onClose: () => void;
  onEnded: (result: PlayerSelfEndSessionResponse) => void;
}

/**
 * «Встать раньше» (P2c/P2e): сколько спишут и сколько вернётся — до нажатия, тем же расчётом, что
 * у самого выхода. Экран не обещает одну сумму, чтобы вернуть другую.
 */
export function EndEarlySheet({ baseUrl, sessionId, onClose, onEnded }: EndEarlySheetProps) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const attempt = useAttemptKey();

  const loadedQuote = useLoadable(
    (signal) => getJson<PlayerEndQuoteDto>(baseUrl, `/api/me/sessions/${sessionId}/end-quote`, signal),
    [baseUrl, sessionId]
  );
  const quote = loadedQuote.status === 'ready' ? loadedQuote.data : null;
  const failed = loadedQuote.status === 'error';
  // Постоплата и наличные у стойки: вперёд с этой сессии ничего не списано, и «оплачено за 0 мин»
  // было бы неправдой.
  const atCounter = quote !== null && quote.billedMinutes === 0 && quote.refund.minorUnits === 0
    && quote.packageMinutesReturned === 0;

  const money = (value: MoneyDto) => formatMinorUnits(value.minorUnits, value.currencyCode);
  const duration = (minutes: number) => formatDuration(minutes, t);

  const end = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const ended = await postJson<PlayerSelfEndSessionResponse>(baseUrl, `/api/me/sessions/${sessionId}/end`, {
        idempotencyKey: attempt.forSubject(sessionId)
      });
      attempt.settle();
      onEnded(ended);
    } catch (reason) {
      attempt.settle(reason);
      setError(sessionActionErrorKey(reason));
      setSending(false);
    }
  };

  return (
    // Здесь выбирать не из чего — только «да» или «нет»: окно по центру, а не лист во всю высоту
    // экрана с двумя строками наверху и кнопками у самого низа.
    <Sheet title={t('playerShell.endEarly.title')} onClose={onClose} closeDisabled={sending} compact>
      {quote?.awaitingCheckout ? (
        // Не заплачено — место не освободится, и возврата тут не обещают.
        <ul className="sheet__facts">
          <li className="sheet__fact--strong">{t('common.player.settleAtCounter')}</li>
        </ul>
      ) : atCounter ? (
        <ul className="sheet__facts">
          <li className="sheet__fact--strong">{t('common.player.settleAtCounter')}</li>
        </ul>
      ) : quote ? (
        <ul className="sheet__facts">
          <li>{t('playerShell.endEarly.billed', { duration: duration(quote.billedMinutes) })}</li>
          <li className="sheet__fact--strong">
            {quote.refund.minorUnits > 0
              ? t('playerShell.endEarly.refund', { amount: money(quote.refund) })
              : t('playerShell.endEarly.noRefund')}
          </li>
          {quote.packageMinutesReturned > 0 ? (
            <li>{t('playerShell.endEarly.packageReturn', { duration: duration(quote.packageMinutesReturned) })}</li>
          ) : null}
        </ul>
      ) : failed ? (
        <div className="banner banner--danger offers__failed" role="alert">
          <p>{t('playerShell.chooseTime.loadFailed')}</p>
          <Button onClick={loadedQuote.retry}>{t('playerShell.chooseTime.retry')}</Button>
        </div>
      ) : (
        <ul className="sheet__facts" aria-hidden="true">
          <li><span className="skeleton skeleton--title" /></li>
          <li><span className="skeleton skeleton--title" /></li>
        </ul>
      )}

      {error ? <p className="banner banner--danger" role="alert">{t(error)}</p> : null}
      <footer className="sheet__actions">
        <Button onClick={onClose} disabled={sending}>
          {t('playerShell.endEarly.cancel')}
        </Button>
        <Button variant="primary" disabled={!quote || sending} onClick={() => void end()}>
          {sending ? t('playerShell.endEarly.ending') : t('playerShell.endEarly.confirm')}
        </Button>
      </footer>
    </Sheet>
  );
}
