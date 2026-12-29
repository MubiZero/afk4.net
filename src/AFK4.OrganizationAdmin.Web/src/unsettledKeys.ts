import { isOutcomeUnknown } from '@afk4/http';
import { createIdempotencyKey } from './operatorHelpers';

/** Дольше этого повтор — уже новое намерение: ПК снова завис, и перезагрузить его надо заново. */
const RETRY_WINDOW_MS = 2 * 60_000;

type Attempt = { key: string; issuedAtMs: number; body?: unknown };

/**
 * Ключи нажатий, исход которых неизвестен.
 *
 * Связь оборвалась посреди запроса — непонятно, дошла ли команда. Кассир жмёт «Пополнить»
 * ещё раз, и это нажатие обязано уйти с тем же ключом: тогда сервер узнает повтор и вернёт
 * уже записанный ответ, а не зачислит деньги второй раз. Ответ пришёл — успех или отказ —
 * ключ забыт: следующее нажатие честно новое.
 *
 * Намерение — это сама просьба: тот же игрок, та же сумма, та же причина. Сменил сумму после
 * обрыва — это другое нажатие, и старый ключ ему не достаётся (иначе сервер ответил бы
 * конфликтом ключа).
 *
 * Ключ живёт в памяти и пропадает с перезагрузкой Панели. Там, где у сервера есть что
 * прочитать — оплачен ли чек, начата ли бронь, открыта ли смена, — экран после сбоя ещё и
 * сверяется с ним: это второй слой, а не второй способ держать ключ.
 */
export class UnsettledKeys {
  private readonly keys = new Map<string, Attempt>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * `firstAttemptAt` — момент первого нажатия. Просьбе, в которой есть «с этого момента» (цена
   * тарифа), повтор обязан прислать ту же дату, иначе сервер сочтёт её другой просьбой.
   */
  async send<T, B = undefined>(
    operationName: string,
    intent: unknown,
    request: (idempotencyKey: string, firstAttemptAt: Date, firstBody: B) => Promise<T>,
    body?: B
  ): Promise<T> {
    const slot = slotOf(operationName, intent);
    const attempt = this.attemptFor(slot, operationName);
    attempt.body ??= body;
    try {
      const result = await request(attempt.key, new Date(attempt.issuedAtMs), attempt.body as B);
      this.keys.delete(slot);
      return result;
    } catch (failure) {
      if (!isOutcomeUnknown(failure)) {
        this.keys.delete(slot);
      }
      throw failure;
    }
  }

  /**
   * `send` с одним немедленным повтором после обрыва: чаще всего пропал только ответ, и тем же
   * ключом сервер вернёт уже записанный — экран скажет, что случилось, а не «повторите».
   *
   * `body` — запрос целиком, `intent` — только то, что человек просил. Повтор уходит с телом первой
   * попытки: версия сессии и названная цена к этому времени уже другие, а сервер сверяет ключ с телом.
   */
  async settle<T, B>(
    operationName: string,
    intent: unknown,
    body: B,
    request: (idempotencyKey: string, firstBody: B) => Promise<T>
  ): Promise<T> {
    const attempt = () => this.send<T, B>(operationName, intent, (key, _at, first) => request(key, first), body);
    try {
      return await attempt();
    } catch (failure) {
      if (!isOutcomeUnknown(failure)) {
        throw failure;
      }
      return attempt();
    }
  }

  /**
   * Действие над предметом прошло — прежние неясные попытки над ним (пауза перед снятием паузы) уже не
   * повторяются: иначе следующее такое же нажатие получило бы старый ответ и ничего не сделало.
   */
  forgetAbout(subject: string): void {
    const marker = JSON.stringify(subject);
    for (const slot of [...this.keys.keys()]) {
      if (slot.includes(marker)) {
        this.keys.delete(slot);
      }
    }
  }

  /** Оператор сам решил: прошлой попытки не было, начинаем заново («Новая попытка»). */
  forget(operationName: string, intent: unknown): void {
    this.keys.delete(slotOf(operationName, intent));
  }

  private attemptFor(slot: string, operationName: string): Attempt {
    const unsettled = this.keys.get(slot);
    if (unsettled !== undefined && this.now() - unsettled.issuedAtMs < RETRY_WINDOW_MS) {
      return unsettled;
    }
    const attempt: Attempt = { key: createIdempotencyKey(operationName), issuedAtMs: this.now() };
    this.keys.set(slot, attempt);
    return attempt;
  }
}

function slotOf(operationName: string, intent: unknown): string {
  return `${operationName}|${JSON.stringify(intent)}`;
}

/**
 * Одни ключи на всю Панель: кассир после обрыва может закрыть окно и открыть его снова, и
 * повтор всё равно должен узнаться. Намерения разных экранов не пересекаются — в них имя
 * операции и сама просьба.
 */
export const retryKeys = new UnsettledKeys();
