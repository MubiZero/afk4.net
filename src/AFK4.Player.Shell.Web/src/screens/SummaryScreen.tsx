import { ClubReviewErrorCodeNames, ReviewLimits } from '@afk4/contracts';
import { useCallback, useEffect, useId, useState } from 'react';
import type { PlayerShellStateDto, PlayerVisitReceiptDto } from '@afk4/contracts';
import { formatDuration } from '@afk4/formatting';
import { formatMinorUnits, useI18n, type MessageKey } from '@afk4/i18n';
import { CheckCircle2, QrCode as QrCodeIcon, Star } from 'lucide-react';
import { ApiError } from '@afk4/http';
import { getJson, postJson } from '../api/playerApi';
import { SUMMARY_TOKEN_WINDOW_MS, playedMinutes, type EndedVisit } from '../model/visit';
import { SeatBadge } from '../ui/SeatBadge';
import { TipPanel } from './summary/TipPanel';
import { Button, Field } from '@afk4/ui/react';

/** Итог держится 25 секунд тишины (спека, §3): прочесть и уйти; дальше ПК сам выводит вошедшего. */
export const SUMMARY_SECONDS = 25;

/** Предел комментария — тот же, что у сервера. */

interface SummaryScreenProps {
  state: PlayerShellStateDto;
  visit: EndedVisit;
  baseUrl: string | null;
  /** Растёт, когда трогают мышь или клавиатуру: пока человек пишет отзыв, итог не уходит. */
  activity: number;
  onPlayMore: () => void;
  onLeave: () => void;
}

type RatingState = 'idle' | 'sending' | 'sent' | 'failed';

/**
 * Итог визита — после любого конца сессии: сколько сыграно, во что обошлось, что вернулось, и оценка
 * визита. «Встал» и «сколько потратил» — одно событие; узнавать вторую половину из истории кошелька
 * человек не должен.
 */
export function SummaryScreen({ state, visit, baseUrl, activity, onPlayMore, onLeave }: SummaryScreenProps) {
  const { t } = useI18n();
  const commentId = useId();
  const [receipt, setReceipt] = useState<PlayerVisitReceiptDto | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [ratingState, setRatingState] = useState<RatingState>('idle');
  const [touched, setTouched] = useState(0);
  const [held, setHeld] = useState(false);
  const hold = useCallback((value: boolean) => setHeld(value), []);

  useEffect(() => {
    if (!baseUrl) return undefined;
    const controller = new AbortController();
    getJson<PlayerVisitReceiptDto>(baseUrl, `/api/me/visits/${visit.sessionId}/receipt`, controller.signal)
      .then(setReceipt)
      // Чека нет — итог скажет то, что знает (возврат раннего выхода), без сумм.
      .catch(() => {});
    return () => controller.abort();
  }, [baseUrl, visit.sessionId]);

  // Тишина 25 секунд — выход. Любое касание, клавиша или ввод начинают отсчёт заново; пока человек
  // решает, списать ли чаевые, отсчёта тишины нет вовсе.
  useEffect(() => {
    if (held) return undefined;
    const timer = window.setTimeout(onLeave, SUMMARY_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [onLeave, activity, touched, held]);

  // А это предел, который ничем не продлить: вход после сессии живёт 30 секунд на сервере. Дольше
  // итог держать нельзя — оценка и чаевые после срока ответили бы «не получилось».
  useEffect(() => {
    const timer = window.setTimeout(onLeave, Math.max(0, visit.endedAtMs + SUMMARY_TOKEN_WINDOW_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [onLeave, visit.endedAtMs]);

  // Ответ «ждёт расчёта» чисел не несёт: после оплаты у кассы итог берётся из чека.
  const selfEnd = visit.selfEnd?.awaitingCheckout ? null : visit.selfEnd;
  const currency = receipt?.currencyCode ?? selfEnd?.refunded.currencyCode ?? 'TJS';
  const money = (minorUnits: number, code = currency) => formatMinorUnits(minorUnits, code);
  const duration = (minutes: number) => formatDuration(minutes, t);

  const played = playedMinutes(receipt, visit);
  const billed = selfEnd?.billedMinutes ?? null;
  const refunded = selfEnd?.refunded;
  const packageMinutes = selfEnd?.packageMinutesReturned ?? 0;

  const sendRating = async () => {
    if (!baseUrl || rating === 0) return;
    setRatingState('sending');
    try {
      await postJson(baseUrl, '/api/me/reviews', { sessionId: visit.sessionId, rating, comment: comment.trim() || null });
      setRatingState('sent');
    } catch (reason) {
      // Оценка за этот визит уже есть — например, с телефона: для человека это то же «спасибо».
      setRatingState(reason instanceof ApiError && reason.code === ClubReviewErrorCodeNames.AlreadyReviewed ? 'sent' : 'failed');
    }
  };

  const facts: { key: MessageKey; values: Record<string, string>; strong?: boolean }[] = [];
  if (played !== null) facts.push({ key: 'playerShell.summary.played', values: { duration: duration(played) } });
  // Минимум тарифа: посидел двадцать минут, оплачен час. Сказать это прямо, а не выдать час за сыгранное.
  if (billed !== null && billed > 0 && billed !== played) facts.push({ key: 'playerShell.summary.charged', values: { duration: duration(billed) } });
  if (refunded && refunded.minorUnits > 0) {
    facts.push({ key: 'playerShell.summary.refund', values: { amount: money(refunded.minorUnits, refunded.currencyCode) }, strong: true });
  }
  if (packageMinutes > 0) facts.push({ key: 'playerShell.summary.packageReturn', values: { duration: duration(packageMinutes) } });
  if (receipt) {
    facts.push({ key: 'playerShell.summary.timeCharge', values: { amount: money(receipt.timeChargeMinorUnits) } });
    if (receipt.posTotalMinorUnits > 0) facts.push({ key: 'playerShell.summary.barTotal', values: { amount: money(receipt.posTotalMinorUnits) } });
    facts.push({ key: 'playerShell.summary.grandTotal', values: { amount: money(receipt.grandTotalMinorUnits) }, strong: true });
  }

  return (
    <main
      className="summary"
      onPointerDown={() => setTouched((count) => count + 1)}
      onKeyDown={() => setTouched((count) => count + 1)}
    >
      <header className="summary__top">
        <SeatBadge seatLabel={state.seatLabel} zoneName={state.zoneName} />
      </header>
      <section className="summary__body" role="status">
        <CheckCircle2 className="summary__icon" aria-hidden="true" />
        <h1 className="summary__title">{t('playerShell.summary.title')}</h1>
        {facts.map((fact) => (
          <p key={fact.key} className={fact.strong ? 'summary__refund' : undefined}>{t(fact.key, fact.values)}</p>
        ))}
        {/* Конец визита: самое время сказать, что в следующий раз номер и ПИН-код не нужны. */}
        <p className="summary__hint">
          <QrCodeIcon aria-hidden="true" />
          {t('playerShell.summary.qrNextTime')}
        </p>
      </section>

      {baseUrl ? (
        <section className="rating" aria-labelledby={`${commentId}-title`}>
          {ratingState === 'sent' ? (
            <p className="banner banner--success" role="status">{t('playerShell.rating.thanks')}</p>
          ) : (
            <>
              <h2 id={`${commentId}-title`} className="rating__title">{t('playerShell.rating.title')}</h2>
              <div className="rating__stars" role="group" aria-labelledby={`${commentId}-title`}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="rating__star"
                    aria-label={t('common.player.ratingStars', { count: value })}
                    aria-pressed={rating === value}
                    data-lit={value <= rating || undefined}
                    onClick={() => setRating(value)}
                  >
                    <Star aria-hidden="true" />
                  </button>
                ))}
              </div>
              {rating > 0 ? (
                <>
                  <Field label={t('playerShell.rating.comment')} className="rating__comment">
                    <textarea
                      className="ui-textarea"
                      rows={2}
                      maxLength={ReviewLimits.CommentMax}
                      value={comment}
                      onChange={(event) => setComment(event.currentTarget.value)}
                    />
                  </Field>
                  {/* Главная на итоге одна — «Играть ещё»; отправка оценки рядом с полем обводкой. */}
                  <Button disabled={ratingState === 'sending'} onClick={() => void sendRating()}>
                    {ratingState === 'sending' ? t('common.player.sending') : t('playerShell.rating.send')}
                  </Button>
                </>
              ) : null}
              {ratingState === 'failed' ? <p className="banner banner--danger" role="alert">{t('playerShell.rating.failed')}</p> : null}
            </>
          )}
        </section>
      ) : null}

      {baseUrl ? <TipPanel baseUrl={baseUrl} sessionId={visit.sessionId} onHold={hold} /> : null}

      <footer className="summary__actions">
        <Button onClick={onLeave}>{t('common.signOut')}</Button>
        <Button variant="primary" onClick={onPlayMore}>{t('playerShell.summary.again')}</Button>
      </footer>
    </main>
  );
}
