import { openFitnessPanel } from './panel';
import type { FitnessModule, StandaloneFitness } from './types';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import type { UserProfile } from '../../../../core/models/user-profile.model';

describe('Fitness panel ownership', () => {
  it('ignores a late identity after detaching and releases each handle only once', async () => {
    const native = {
      attach: jasmine.createSpy(),
      detach: jasmine.createSpy(),
      enter: jasmine.createSpy().and.resolveTo(undefined),
      suspend: jasmine.createSpy(),
      free: jasmine.createSpy(),
    } as unknown as StandaloneFitness;
    const wasm = { openStandaloneFitness: () => native } as unknown as FitnessModule;
    let publish!: (v: AccountReply) => void;
    const identity = (): Promise<AccountReply> => new Promise<AccountReply>((r) => (publish = r));
    const lease = { ownerId: 'old', generation: 'g', isCurrent: () => true };
    const panel = openFitnessPanel(
      wasm,
      lease,
      {} as UserProfile,
      identity,
      async () => true,
      () => undefined,
      () => undefined,
      async () => undefined,
    );
    const host = document.createElement('div'),
      pending = panel.mount(host);
    panel.detach();
    panel.free();
    panel.free();
    publish({ identity: { id: 'old', username: 'actor', name: 'An' }, generation: 'g' });
    await pending;
    expect(native.free).toHaveBeenCalledTimes(1);
    expect(native.attach).not.toHaveBeenCalled();
    expect(native.enter).not.toHaveBeenCalled();
    expect(host.children.length).toBe(0);
  });
});
