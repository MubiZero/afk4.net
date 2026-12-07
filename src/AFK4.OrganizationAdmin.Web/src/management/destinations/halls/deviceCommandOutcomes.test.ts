import { DeviceCommandOutcomeNames } from '@afk4/contracts';
import { describe, expect, it } from 'bun:test';
import { commandOutcomeLabelKey } from './deviceCommandOutcomes';

describe('исходы команд устройства', () => {
  it('у каждого исхода из контракта есть подпись', () => {
    const names = Object.values(DeviceCommandOutcomeNames);

    expect(names.filter((name) => commandOutcomeLabelKey(name) === null)).toEqual([]);
  });

  it('нет подписи — нет и строки: неизвестный исход не выдаётся за перевод', () => {
    expect(commandOutcomeLabelKey('something-new')).toBeNull();
    expect(commandOutcomeLabelKey(null)).toBeNull();
    expect(commandOutcomeLabelKey(undefined)).toBeNull();
  });
});
