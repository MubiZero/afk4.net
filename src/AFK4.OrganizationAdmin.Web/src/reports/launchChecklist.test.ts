import { describe, expect, it } from 'bun:test';
import { launchSteps, launchView, type LaunchFacts } from './launchChecklist';

const fresh: LaunchFacts = { seats: 0, connectedPcs: 0, waitingPcs: 0, tariffs: 0, products: 0, otherStaff: 0, telegramLinked: false, tariffsOnIdlePc: 0 };

describe('launch checklist', () => {
  it('starts a new club with every step open, required ones first', () => {
    const steps = launchSteps(fresh);
    expect(steps.map((step) => step.id)).toEqual(['seats', 'pcs', 'tariffs', 'staff', 'goods', 'idlePc', 'telegram']);
    expect(steps.every((step) => step.done === false)).toBe(true);
    expect(steps.filter((step) => !step.optional).map((step) => step.id)).toEqual(['seats', 'pcs', 'tariffs', 'staff']);
    expect(launchView(steps)).toBe('full');
  });

  it('ticks a step by the data, and leaves it unknown when the data did not load', () => {
    const steps = launchSteps({ ...fresh, seats: 12, tariffs: null, telegramLinked: null });
    expect(steps.find((step) => step.id === 'seats')?.done).toBe(true);
    expect(steps.find((step) => step.id === 'tariffs')?.done).toBeNull();
    // Бот не настроен — шага нет вовсе: «подключить» было бы нечего.
    expect(steps.find((step) => step.id === 'telegram')).toBeUndefined();
  });

  const launched: LaunchFacts = { seats: 10, connectedPcs: 10, waitingPcs: 0, tariffs: 2, products: 5, otherStaff: 1, telegramLinked: true, tariffsOnIdlePc: 1 };

  it('hides itself once everything is done, also when there is no bot to connect', () => {
    expect(launchView(launchSteps(launched))).toBe('hidden');
    expect(launchView(launchSteps({ ...launched, telegramLinked: null }))).toBe('hidden');
  });

  it('shrinks to one line when only optional steps are left', () => {
    expect(launchView(launchSteps({ ...launched, telegramLinked: false }))).toBe('rest');
  });

  it('says nothing when the required facts could not be checked: a running club is not a new one', () => {
    const offline: LaunchFacts = { seats: null, connectedPcs: null, waitingPcs: null, tariffs: null, products: null, otherStaff: null, telegramLinked: null, tariffsOnIdlePc: null };
    expect(launchView(launchSteps(offline))).toBe('hidden');
    expect(launchView(launchSteps({ ...launched, otherStaff: null }))).toBe('hidden');
  });

  it('sends each step to the screen where it is done', () => {
    const intents = Object.fromEntries(launchSteps(fresh).map((step) => [step.id, step.intent]));
    expect(intents.seats).toEqual({ workspace: 'management', destination: 'halls' });
    expect(intents.pcs).toEqual({ workspace: 'network', destination: 'install' });
    expect(intents.telegram).toEqual({ workspace: 'dashboard', destination: 'schedules' });
  });
});
