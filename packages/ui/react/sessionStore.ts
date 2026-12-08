export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SessionStore<T> {
  read(storage?: StorageLike | null): T | null;
  write(value: T, storage?: StorageLike | null): void;
  clear(storage?: StorageLike | null): void;
}

function browserSessionStorage(): StorageLike | null {
  return (globalThis as { sessionStorage?: StorageLike }).sessionStorage ?? null;
}

/**
 * Сессия входа в `sessionStorage` одним JSON под одним ключом: прочитать, проверить, записать, убрать.
 *
 * Читается всё, что там лежит, но возвращается только то, что прошло `isValid`: сессия, пережившая
 * обновление приложения, может оказаться другой формы (поля появлялись и исчезали между версиями),
 * и полусессия, прошедшая дальше, роняет экран белой страницей вместо формы входа. Пустое хранилище,
 * мусор и непарсящийся JSON дают `null`, а не исключение. Нет хранилища вовсе (тест, закрытый режим)
 * это тоже «сессии нет».
 *
 * `storage` можно подставить: тесты кладут в него словарь вместо настоящего.
 */
export function createSessionStore<T>(key: string, isValid: (value: unknown) => value is T): SessionStore<T> {
  return {
    read(storage = browserSessionStorage()) {
      const raw = storage?.getItem(key);
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        return isValid(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    write(value, storage = browserSessionStorage()) {
      storage?.setItem(key, JSON.stringify(value));
    },
    clear(storage = browserSessionStorage()) {
      storage?.removeItem(key);
    }
  };
}
