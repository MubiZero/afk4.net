import { expect, it } from 'bun:test';
import { adoptLinkedLocale, readStoredLocale } from './core';

it('язык из ссылки запоминается и уходит из адреса', () => {
  const happy = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM;
  const before = window.location.href;
  happy.setURL('https://panel.afk4.net/?lang=tg&x=1');
  try {
    adoptLinkedLocale();
    expect(readStoredLocale()).toBe('tg');
    expect(window.location.search).toBe('?x=1');
  } finally {
    happy.setURL(before);
    localStorage.removeItem('afk4.locale');
  }
});
