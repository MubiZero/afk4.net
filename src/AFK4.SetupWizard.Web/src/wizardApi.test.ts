import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createSeats, createSeatsTimeoutMs, uploadLogo } from './wizardApi';

afterEach(() => {
  delete window.afk4Host;
});

describe('создание зала', () => {
  it('ждёт хост пропорционально числу мест, а не общие тридцать секунд', () => {
    expect(createSeatsTimeoutMs(3)).toBe(30_000);
    expect(createSeatsTimeoutMs(60)).toBe(300_000);
  });

  it('отправляет хосту запрос со своим сроком ожидания', () => {
    const delays: number[] = [];
    const timers = spyOn(window, 'setTimeout').mockImplementation(((_: unknown, ms?: number) => {
      delays.push(ms ?? 0);
      return 0;
    }) as unknown as typeof window.setTimeout);
    window.afk4Host = { postMessage: () => {}, addEventListener: () => {}, removeEventListener: () => {} };

    void createSeats('branch', 'zone', 'ПК', 60).catch(() => {});

    expect(delays).toEqual([300_000]);
    timers.mockRestore();
  });
});

describe('свой логотип', () => {
  it('ждёт, пока человек выбирает файл: окно выбора открыто дольше тридцати секунд', () => {
    const delays: number[] = [];
    const timers = spyOn(window, 'setTimeout').mockImplementation(((_: unknown, ms?: number) => {
      delays.push(ms ?? 0);
      return 0;
    }) as unknown as typeof window.setTimeout);
    window.afk4Host = { postMessage: () => {}, addEventListener: () => {}, removeEventListener: () => {} };

    void uploadLogo('branch').catch(() => {});

    expect(delays).toEqual([600_000]);
    timers.mockRestore();
  });
});
