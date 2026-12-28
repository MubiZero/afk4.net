import { describe, expect, it } from 'bun:test';
import { launchComplete, launchSteps, type LaunchFacts } from './launchChecklist';

const fresh: LaunchFacts = { seats: 0, connectedPcs: 0, waitingPcs: 0, tariffs: 0, products: 0, otherStaff: 0, telegramLinked: false, tariffsOnIdlePc: 0 };

describe('launch checklist', () => {
  it('starts a new club with every step open, required ones first', () => {
    const steps = launchSteps(fresh);
    expect(steps.map((step) => step.id)).toEqual(['seats', 'pcs', 'tariffs', 'staff', 'goods', 'idlePc', 'telegram']);
    expect(steps.every((step) => step.done === false)).toBe(true);
    expect(steps.filter((step) => !step.optional).map((step) => step.id)).toEqual(['seats', 'pcs', 'tariffs', 'staff']);
    expect(launchComplete(steps)).toBe(false);
  });

  it('ticks a step by the data, and leaves it unknown when the data did not load', () => {
    const steps = launchSteps({ ...fresh, seats: 12, tariffs: null, telegramLinked: null });
    expect(steps.find((step) => step.id === 'seats')?.done).toBe(true);
    expect(steps.find((step) => step.id === 'tariffs')?.done).toBeNull();
    expect(steps.find((step) => step.id === 'telegram')?.done).toBeNull();
  });

  it('hides itself once everything is done', () => {
    expect(launchComplete(launchSteps({ seats: 10, connectedPcs: 10, waitingPcs: 0, tariffs: 2, products: 5, otherStaff: 1, telegramLinked: true, tariffsOnIdlePc: 1 }))).toBe(true);
  });

  it('sends each step to the screen where it is done', () => {
    const intents = Object.fromEntries(launchSteps(fresh).map((step) => [step.id, step.intent]));
    expect(intents.seats).toEqual({ workspace: 'management', destination: 'halls' });
    expect(intents.pcs).toEqual({ workspace: 'network', destination: 'install' });
    expect(intents.telegram).toEqual({ workspace: 'dashboard', destination: 'schedules' });
  });
});
