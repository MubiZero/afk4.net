import { useState } from 'react';
import { isOutcomeUnknown } from './apiError';

/**
 * Ключ одной попытки сделать необратимое.
 *
 * Пока исход неизвестен (оборвалась связь, сервер промолчал), повторы несут тот же ключ, и сервер
 * выполняет операцию один раз, даже если первый запрос всё-таки дошёл, а ответ потерялся. Это
 * важно ровно там, где второй раз стоит денег: продление, пополнение, заказ, счёт.
 *
 * Ключ привязан к тому, о чём попытка (`subject`, обычно само тело запроса). Исправил человек
 * сумму и нажал снова: это другая попытка, и ключ обязан смениться, ведь сервер отвергает тот же
 * ключ с другим телом.
 */
export interface AttemptKey {
  /** Ключ попытки об этом предмете: тот же, пока предмет не изменился и попытка не закончена. */
  forSubject(subject: unknown): string;
  /**
   * Попытка закончилась. Без ошибки (успех) и после отказа сервера ключ забывается: следующее
   * нажатие честно новое. Исход неизвестен: ключ остаётся, повтор узнается сервером.
   */
  settle(error?: unknown): void;
}

export function createAttemptKey(newKey: () => string = () => crypto.randomUUID()): AttemptKey {
  let key: string | null = null;
  let subject: string | null = null;
  return {
    forSubject(next) {
      const serialized = JSON.stringify(next ?? null);
      if (subject !== serialized) {
        subject = serialized;
        key = null;
      }
      key ??= newKey();
      return key;
    },
    settle(error) {
      if (error !== undefined && isOutcomeUnknown(error)) return;
      key = null;
      subject = null;
    }
  };
}

export function useAttemptKey(): AttemptKey {
  return useState(() => createAttemptKey())[0];
}
