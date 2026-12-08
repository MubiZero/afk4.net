import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ShellI18nProvider } from '../../i18n/ShellI18nProvider';
import { ExtendSheet } from './ExtendSheet';

const money = (minorUnits: number) => ({ currencyCode: 'TJS', minorUnits });
const offers = {
  sessionId: 'session-1',
  balance: money(10_000),
  options: [
    { minutes: 30, billableMinutes: 30, endsAtUtc: '2026-09-25T11:00:00Z', amount: money(1_500), balanceAfter: money(8_500), affordable: true },
    { minutes: 60, billableMinutes: 60, endsAtUtc: '2026-09-25T11:30:00Z', amount: money(3_000), balanceAfter: money(7_000), affordable: true }
  ]
};

const realFetch = globalThis.fetch;
let extendKeys: string[] = [];
let extendAnswers: Array<() => Response>;

function serve() {
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof URL ? input.href : String(input));
    if (url.pathname.endsWith('/extend-offers')) return Response.json(offers);
    if (url.pathname.endsWith('/extend')) {
      extendKeys.push(JSON.parse(String(init?.body)).idempotencyKey);
      return (extendAnswers.shift() ?? (() => Response.json({})))();
    }
    return Response.json({}, { status: 404 });
  }) as unknown as typeof fetch;
}

function renderSheet() {
  const onExtended = mock(() => {});
  render(
    <ShellI18nProvider initialLocale="ru">
      <ExtendSheet baseUrl="https://api.example.test/" sessionId="session-1" onClose={() => {}} onExtended={onExtended} />
    </ShellI18nProvider>
  );
  return onExtended;
}

async function extendBy(minutesLabel: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: minutesLabel }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Продлить · / })));
}

beforeEach(() => {
  extendKeys = [];
  extendAnswers = [];
  serve();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

// Деньги: обрыв связи не говорит, применил ли сервер продление. Новый ключ на повторе — второе списание.
describe('продление: ключ повтора', () => {
  const unknownOutcomes: Array<[string, () => Response]> = [
    ['сервер ответил 502 без тела', () => new Response('', { status: 502 })],
    ['сервер не успел ответить (503)', () => Response.json({}, { status: 503 })]
  ];

  for (const [name, answer] of unknownOutcomes) {
    it(`исход неизвестен (${name}) — повтор идёт с тем же ключом`, async () => {
      extendAnswers = [answer];
      renderSheet();

      await extendBy(/\+30/);
      await screen.findByRole('alert');
      await extendBy(/\+30/);

      expect(extendKeys).toHaveLength(2);
      expect(extendKeys[1]).toBe(extendKeys[0]);
    });
  }

  it('обрыв сети — повтор идёт с тем же ключом', async () => {
    let first = true;
    const original = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/extend') && first) {
        first = false;
        extendKeys.push(JSON.parse(String(init?.body)).idempotencyKey);
        throw new TypeError('Failed to fetch');
      }
      return original(input, init);
    }) as unknown as typeof fetch;
    renderSheet();

    await extendBy(/\+30/);
    await screen.findByRole('alert');
    await extendBy(/\+30/);

    expect(extendKeys).toHaveLength(2);
    expect(extendKeys[1]).toBe(extendKeys[0]);
  });

  it('отказ сервера с кодом — следующая попытка получает новый ключ', async () => {
    extendAnswers = [() => Response.json({ error: 'insufficient_balance' }, { status: 409 })];
    renderSheet();

    await extendBy(/\+30/);
    await screen.findByRole('alert');
    await extendBy(/\+30/);

    expect(extendKeys).toHaveLength(2);
    expect(extendKeys[1]).not.toBe(extendKeys[0]);
  });

  it('другая длительность после обрыва — другой ключ: сервер отвергает тот же ключ с другим телом', async () => {
    extendAnswers = [() => new Response('', { status: 502 })];
    renderSheet();

    await extendBy(/\+30/);
    await screen.findByRole('alert');
    await extendBy(/\+1 ч|\+60/);

    expect(extendKeys[1]).not.toBe(extendKeys[0]);
  });
});
