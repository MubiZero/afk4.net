import { describe, expect, it } from 'bun:test';
import { createSessionStore, type StorageLike } from './sessionStore';

interface Session { token: string }
const isSession = (value: unknown): value is Session =>
  typeof value === 'object' && value !== null && typeof (value as Session).token === 'string' && (value as Session).token !== '';

function memory(): StorageLike & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value); },
    removeItem: (key) => { items.delete(key); }
  };
}

describe('хранилище сессии', () => {
  it('пишет, читает и убирает', () => {
    const storage = memory();
    const store = createSessionStore('k', isSession);

    store.write({ token: 'a' }, storage);
    expect(store.read(storage)).toEqual({ token: 'a' });
    store.clear(storage);

    expect(store.read(storage)).toBeNull();
    expect(storage.items.size).toBe(0);
  });

  // Полусессия другой версии не должна пройти дальше: экран упал бы на первом обращении к правам.
  it('мусор, чужая форма и пустое значение читаются как «сессии нет»', () => {
    const storage = memory();
    const store = createSessionStore('k', isSession);

    for (const raw of ['', 'не json', 'null', '42', '{}', '{"token":""}']) {
      storage.items.set('k', raw);
      expect(store.read(storage)).toBeNull();
    }
  });

  it('без хранилища сессии нет и писать некуда', () => {
    const store = createSessionStore('k', isSession);

    expect(store.read(null)).toBeNull();
    expect(() => { store.write({ token: 'a' }, null); store.clear(null); }).not.toThrow();
  });

  it('по умолчанию берёт sessionStorage страницы', () => {
    const store = createSessionStore('afk4.test.session', isSession);
    try {
      store.write({ token: 'b' });
      expect(sessionStorage.getItem('afk4.test.session')).toBe('{"token":"b"}');
      expect(store.read()).toEqual({ token: 'b' });
    } finally {
      store.clear();
    }
  });
});
