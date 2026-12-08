// Одна настройка DOM для всех веб-тестов (приложения и пакеты). Регистратор, матчеры и testing-library
// передаются снаружи: они стоят в каждом рабочем пространстве, а не в корне.
import { afterEach, expect } from 'bun:test';

type Registrator = { register(options: object): void };

export function registerTestDom(registrator: Registrator, url: string): void {
  registrator.register({
    url,
    settings: {
      fetch: {
        interceptor: {
          // Тест не выходит в сеть. Раньше запрос, начатый к концу теста (размонтированный экран
          // дочитывал историю игрока), уходил уже штатным fetch happy-dom на localhost, где никого
          // нет, — ECONNREFUSED в логе и время прогона на ожидание сокета. Теперь такой запрос
          // сразу падает, как в браузере без сети, и называет адрес.
          beforeAsyncRequest: async ({ request }: { request: { url: string } }) => {
            throw new TypeError(`Тест не ходит в сеть: ${request.url}`);
          }
        }
      }
    }
  });

  // Провал проверки печатает полученный элемент. bun печатал DOM-узел целиком — через ownerDocument
  // весь документ, а у отрисованного React ещё и дерево компонентов: мегабайты текста и минуты
  // работы в нативном коде. Тест, у которого первая попытка waitFor не удалась (под нагрузкой кнопка
  // оживала на миг позже), висел по пять минут. Узел печатается своим HTML, обрезанным.
  (Node.prototype as unknown as Record<symbol, unknown>)[Symbol.for('nodejs.util.inspect.custom')] = function printShort(this: Node) {
    const text = this instanceof Element ? this.outerHTML : `#${this.nodeName} ${JSON.stringify(this.textContent ?? '')}`;
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  };
}

/**
 * Ожидание асинхронных проверок testing-library — пятнадцать секунд вместо секунды по умолчанию.
 *
 * Секунды хватает на свободной машине и не хватает на занятой: ленивые экраны, таймеры
 * happy-dom и рендер под нагрузкой уезжают за неё, и краснеет здоровый тест — обычно в чужом
 * PR. Запас ничего не ослабляет: проходящая проверка проходит так же быстро, дольше становится
 * только рассказ о настоящей поломке.
 * Пятнадцать, а не пять: сам тест бун обрывает на двадцати секундах (`--timeout 20000` в
 * package.json приложения), и меньшее ожидание внутри не давало этому запасу сработать. Пакеты
 * живут на пяти секундах бун по умолчанию и этот запас не берут.
 */
export const ASYNC_UTIL_TIMEOUT_MS = 15000;

interface TestingLibrary {
  cleanup(): void;
  configure(config: { asyncUtilTimeout: number }): void;
}

/**
 * Общее начало setup-файла: DOM, матчеры jest-dom, уборка после каждого теста. Остальное
 * (подготовка модулей, снимки настоящих реализаций) каждое приложение дописывает у себя.
 *
 * testing-library подгружается только после регистрации DOM: её `screen` привязывается к
 * `document.body` при выполнении модуля, поэтому импорт идёт через `loadTestingLibrary`
 * (`() => import('@testing-library/react')`), а не статически.
 */
export async function setupWebTests({ registrator, url, matchers, loadTestingLibrary, storages = [], asyncUtilTimeout = false, reactActEnvironment = false }: {
  registrator: Registrator;
  url: string;
  matchers: object;
  loadTestingLibrary: () => Promise<TestingLibrary>;
  /** Что чистить между тестами: провайдер языка и офлайн-кэши читают начальное состояние отсюда. */
  storages?: readonly ('localStorage' | 'sessionStorage')[];
  asyncUtilTimeout?: boolean;
  /** Сообщает React, что идёт тест: обновления состояния после асинхронных колбэков сбрасываются сразу, и waitFor() надёжен. */
  reactActEnvironment?: boolean;
}): Promise<void> {
  registerTestDom(registrator, url);
  expect.extend(matchers as Parameters<typeof expect.extend>[0]);
  if (reactActEnvironment) (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { cleanup, configure } = await loadTestingLibrary();
  if (asyncUtilTimeout) configure({ asyncUtilTimeout: ASYNC_UTIL_TIMEOUT_MS });

  afterEach(() => {
    cleanup();
    for (const storage of storages) {
      try { globalThis[storage].clear(); } catch { /* в этой среде нет веб-хранилища */ }
    }
  });
}
