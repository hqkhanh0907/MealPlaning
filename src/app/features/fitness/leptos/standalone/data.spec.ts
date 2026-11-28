import { openFitnessData } from './data';
describe('independent Fitness account data', () => {
  const actor = { ownerId: 'A', generation: 'g', reason: '' };
  it('seeds each native transaction once, then performs home reads without scheduling a mutation', async () => {
    const seen: string[] = [];
    const port = {
      binding: jasmine.createSpy().and.resolveTo(actor),
      apply: jasmine.createSpy().and.callFake(async (q) => {
        seen.push(q.command.op);
        return { ...actor, value: q.command.op === 'fitnessHome' ? { plan: false } : null };
      }),
    };
    const d = openFitnessData({ ...actor, isCurrent: () => true }, port);
    await Promise.all([d.seed(), d.seed()]);
    await d.seed();
    expect(await d.command({ op: 'fitnessHome', date: '2026-11-29' })).toEqual({ plan: false });
    expect(seen).toEqual(['seedFitnessExercises', 'seedFitnessPlans', 'fitnessHome']);
  });
  it('refuses a reused owner when the native generation differs and suppresses a stale home reply', async () => {
    let current = true;
    const port = {
      binding: jasmine.createSpy().and.resolveTo({ ...actor, generation: 'new' }),
      apply: jasmine.createSpy(),
    };
    const d = openFitnessData({ ...actor, isCurrent: () => current }, port);
    await expectAsync(d.seed()).toBeRejectedWithError(/account changed/i);
    expect(port.apply).not.toHaveBeenCalled();
    port.binding.and.resolveTo(actor);
    port.apply.and.callFake(async () => {
      current = false;
      return { ...actor, value: { private: true } };
    });
    await expectAsync(d.command({ op: 'fitnessHome', date: '2026-11-29' })).toBeRejectedWithError(
      /account changed/i,
    );
  });
  it('notifies the host to hide private UI when native authority has changed independently', async () => {
    const denied = jasmine.createSpy('reset account view');
    const port = {
      binding: jasmine.createSpy().and.resolveTo({ ...actor, generation: 'reauthenticated' }),
      apply: jasmine.createSpy(),
    };
    const d = openFitnessData({ ...actor, isCurrent: () => true }, port, denied);
    await expectAsync(d.command({ op: 'fitnessHome', date: '2026-11-29' })).toBeRejectedWithError(
      /account changed/i,
    );
    expect(denied).toHaveBeenCalledTimes(1);
    expect(port.apply).not.toHaveBeenCalled();
  });
});
