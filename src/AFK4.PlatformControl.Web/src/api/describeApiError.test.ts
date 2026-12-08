import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describeApiError, describeTwoFactorError, retryCanHelp } from './describeApiError';
import { PlatformApiError, PlatformStaleClientError } from './platformTransport';
import { messages } from '@/i18n/messages';

const t = ((key: string, values?: Record<string, string | number>) => {
  const template = (messages.ru as Record<string, string>)[key] ?? key;
  return values === undefined
    ? template
    : template.replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name] ?? ''));
}) as Parameters<typeof describeApiError>[1];

describe('describeApiError', () => {
  it('never surfaces the transport’s technical message', () => {
    const text = describeApiError(new PlatformApiError(500, 'Sign-in failed.'), t);
    expect(text).not.toContain('Sign-in failed');
    expect(text).toBe(messages.ru['state.error.server']);
  });

  it('separates “no connection” from “server said no”', () => {
    expect(describeApiError(new PlatformApiError(0, 'x'), t)).toBe(messages.ru['state.error.network']);
    expect(describeApiError(new TypeError('fetch failed'), t)).toBe(messages.ru['state.error.network']);
    expect(describeApiError(new PlatformApiError(503, 'x'), t)).toBe(messages.ru['state.error.server']);
  });

  it('lets the calling screen name a status in its own words', () => {
    const text = describeApiError(new PlatformApiError(401, 'Sign-in failed.'), t, { 401: 'auth.error.invalid' });
    expect(text).toBe(messages.ru['auth.error.invalid']);
  });

  it('falls back to the access wording for 401 and 403 without an override', () => {
    expect(describeApiError(new PlatformApiError(401, 'x'), t)).toBe(messages.ru['state.error.forbidden']);
    expect(describeApiError(new PlatformApiError(403, 'x'), t)).toBe(messages.ru['state.error.forbidden']);
  });

  // Причину, которую человек исправляет сам, сервер называет машинным именем рядом с английской
  // фразой. Без разбора кода панель показывала одно «не удалось» и на «счёт уже оплачен», и на
  // «нет прав», и на обрыв сети — три разных починки под одной надписью.
  it('называет причину по коду сервера, а не по одному статусу', () => {
    const paid = new PlatformApiError(409, 'Invoice is already paid.', { code: 'invoice_already_paid' });
    const numbering = new PlatformApiError(409, 'numbering conflict', { code: 'invoice_numbering_conflict' });

    expect(describeApiError(paid, t)).toBe(messages.ru['platform.error.invoiceAlreadyPaid']);
    expect(describeApiError(numbering, t)).toBe(messages.ru['platform.error.invoiceNumberingConflict']);
    expect(describeApiError(paid, t)).not.toBe(describeApiError(numbering, t));
  });

  it('отказ повторной отправки приглашения называет причину: нет почты или истёк срок', () => {
    const noEmail = new PlatformApiError(400, 'x', { code: 'owner_invite_no_email' });
    const expired = new PlatformApiError(400, 'x', { code: 'owner_invite_expired' });

    expect(describeApiError(noEmail, t)).toBe(messages.ru['platform.error.ownerInviteNoEmail']);
    expect(describeApiError(expired, t)).toBe(messages.ru['platform.error.ownerInviteExpired']);
    expect(describeApiError(noEmail, t)).not.toBe(describeApiError(expired, t));
  });

  it('незнакомый код называет общими словами, а не выдумывает объяснение', () => {
    const text = describeApiError(new PlatformApiError(409, 'x', { code: 'some_future_code' }), t);

    expect(text).toBe(messages.ru['state.error.server']);
  });

  // Формулировка экрана важнее общего словаря: тот же 404 на приглашении и на счёте значит разное.
  it('уточнение экрана перебивает код', () => {
    const text = describeApiError(
      new PlatformApiError(404, 'x', { code: 'subscription_plan_not_found' }),
      t,
      { 404: 'auth.error.invalid' }
    );

    expect(text).toBe(messages.ru['auth.error.invalid']);
  });

  // The API and the panel bundle deploy as two independent Coolify apps with no shared release
  // step (see the platform-admin-directory-2fa review), so a version-mismatched response is a real
  // window, not a hypothetical. It must read as "reload the page", not a generic server error, and
  // no per-status override can redirect it — the fix is the same no matter which route hit it.
  it('reports a client/server version mismatch as "reload the page", ignoring overrides', () => {
    const text = describeApiError(new PlatformStaleClientError(), t, { 401: 'auth.error.invalid' });
    expect(text).toBe(messages.ru['auth.error.staleClient']);
  });
});

// Гвард против возврата класса ошибок: транспорт носит английские технические строки, и любой
// экран, печатающий `cause.message` напрямую, снова покажет их пользователю.
describe('user-facing error copy', () => {
  it('no screen prints a raw error message', () => {
    const offenders: string[] = [];
    const root = join(import.meta.dir, '..');

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!entry.endsWith('.tsx') || entry.includes('.test.')) continue;
        const source = readFileSync(full, 'utf8');
        if (/\bcause\.message\b|\berror\.message\b/u.test(source)) {
          offenders.push(full.slice(root.length + 1));
        }
      }
    };

    walk(root);
    expect(offenders).toEqual([]);
  });
});

describe('describeTwoFactorError', () => {
  const formatDate = (iso: string) => iso;

  // Раньше опечатка в коде и мёртвая сессия входа отвечали одинаковым голым 401 — экран не мог
  // различить «попробуй ещё раз» и «начни заново», и обе ветки показывали «неверный код».
  it('различает истёкшую сессию и неверный код — раньше оба были одним и тем же 401', () => {
    const expired = new PlatformApiError(401, 'x', { code: 'two_factor_challenge_expired' });
    const invalidCode = new PlatformApiError(401, 'x', { code: 'two_factor_code_invalid' });

    expect(describeTwoFactorError(expired, t, formatDate)).toEqual({ kind: 'expired' });
    expect(describeTwoFactorError(invalidCode, t, formatDate)).toEqual({
      kind: 'message',
      text: messages.ru['auth.twoFactor.error.invalidCode']
    });
  });

  it('блокировка называет время, когда сервер его прислал, и общую фразу — когда нет', () => {
    const withTime = new PlatformApiError(429, 'x', { code: 'two_factor_locked', body: JSON.stringify({ lockedUntilUtc: '2026-10-01T10:00:00Z' }) });
    const withoutTime = new PlatformApiError(429, 'x', { code: 'two_factor_locked' });

    expect(describeTwoFactorError(withTime, t, formatDate)).toEqual({
      kind: 'message',
      text: messages.ru['auth.twoFactor.error.lockedOutUntil'].replace('{time}', '2026-10-01T10:00:00Z')
    });
    expect(describeTwoFactorError(withoutTime, t, formatDate)).toEqual({
      kind: 'message',
      text: messages.ru['auth.twoFactor.error.lockedOut']
    });
  });

  it('незнакомый код или сбой сети уходит в общий разбор ошибок', () => {
    expect(describeTwoFactorError(new TypeError('network'), t, formatDate)).toEqual({
      kind: 'message',
      text: messages.ru['state.error.network']
    });
  });
});

describe('retryCanHelp', () => {
  // Кнопка «Повторить» под отказом по правам обманывает: сколько ни жми, ответ тот же, а
  // настоящее действие — попросить доступ — на экране не названо.
  it('says no when the answer will not change', () => {
    expect(retryCanHelp(new PlatformApiError(403, 'Forbidden'))).toBe(false);
    expect(retryCanHelp(new PlatformApiError(401, 'Unauthorized'))).toBe(false);
  });

  it('says yes for failures that pass', () => {
    expect(retryCanHelp(new PlatformApiError(500, 'Server error'))).toBe(true);
    expect(retryCanHelp(new PlatformApiError(0, 'Timed out'))).toBe(true);
    expect(retryCanHelp(new TypeError('network'))).toBe(true);
  });
});
