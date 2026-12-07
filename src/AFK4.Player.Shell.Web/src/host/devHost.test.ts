import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEV_EXTEND_MINUTES, DEV_START_MINUTES } from './devHost';

const offers = readFileSync(resolve(import.meta.dir, '../../../AFK4.Platform.Api/Billing/PlayerOffers.cs'), 'utf8');

/** Список минут из `public static readonly IReadOnlyList<int> Name = [30, 60];`. */
const serverMinutes = (name: string): number[] => {
  const match = offers.match(new RegExp(`${name}\\s*=\\s*\\[([^\\]]*)\\]`));
  expect(match).not.toBeNull();
  return match![1].split(',').map((part) => Number(part.trim()));
};

describe('учебный сервер оболочки', () => {
  it('предлагает те же варианты старта и продления, что настоящий', () => {
    expect(DEV_START_MINUTES).toEqual(serverMinutes('StartDurations'));
    expect(DEV_EXTEND_MINUTES).toEqual(serverMinutes('ExtendDurations'));
  });
});
