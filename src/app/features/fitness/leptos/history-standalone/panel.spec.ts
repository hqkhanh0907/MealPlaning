import { openFitnessHistoryPanel, type FitnessHistoryPanel } from './panel';
import type { StandaloneFitnessHistory, FitnessHistoryModule } from './types';
import type { AccountReply } from '../../../../core/account/account-auth-port';

describe('History panel ownership', () => {
  const account: AccountReply = {
    identity: { id: 'a', username: 'an', name: 'An' },
    generation: 'g',
  };
  function fixture(
    enter: () => Promise<void>,
    identity: () => Promise<AccountReply> = async () => account,
  ): { app: FitnessHistoryPanel; native: StandaloneFitnessHistory } {
    const native = {
      attach: jasmine.createSpy(),
      detach: jasmine.createSpy(),
      free: jasmine.createSpy(),
      enter: jasmine.createSpy().and.callFake(enter),
      refresh: jasmine.createSpy(),
      snapshot: () => JSON.stringify({ groups: [], error: null }),
      back: () => false,
      overlay: () => false,
    } as unknown as StandaloneFitnessHistory;
    const app = openFitnessHistoryPanel(
      { openStandaloneFitnessHistory: () => native } as FitnessHistoryModule,
      { ownerId: 'a', generation: 'g', isCurrent: () => true },
      identity,
      async () => true,
      () => undefined,
      () => undefined,
    );
    return { app, native };
  }
  it('does not reattach after a deferred identity check when the host was freed', async () => {
    let done!: (v: AccountReply) => void;
    const { app, native } = fixture(
      async () => undefined,
      () => new Promise((r) => (done = r)),
    );
    const root = document.createElement('div'),
      open = app.mount(root);
    app.free();
    done(account);
    await open;
    app.free();
    expect(native.attach).not.toHaveBeenCalled();
    expect(native.free).toHaveBeenCalledTimes(1);
    expect(root.childElementCount).toBe(0);
  });
  it('consumes the rejected read of an already detached view while preserving a current unexpected error', async () => {
    let deny!: (e: Error) => void, started!: () => void;
    const ready = new Promise<void>((r) => (started = r));
    const { app } = fixture(() => {
      started();
      return new Promise((_, r) => (deny = r));
    });
    const root = document.createElement('div');
    try {
      const open = app.mount(root);
      await ready;
      app.detach();
      deny(Error('Workout account changed.'));
      await expectAsync(open).toBeResolved();
    } finally {
      app.free();
    }
    const second = fixture(async () => {
      throw Error('Unknown renderer error');
    });
    try {
      await expectAsync(second.app.mount(root)).toBeRejectedWithError('Unknown renderer error');
    } finally {
      second.app.free();
    }
  });
});

describe('History panel identity failures', () => {
  it('ignores an obsolete identity failure and never masks the active identity error', async () => {
    const wasm = {
      openStandaloneFitnessHistory: () => ({ detach: () => undefined, free: () => undefined }),
    } as unknown as FitnessHistoryModule;
    const root = document.createElement('div');
    let reject!: (e: Error) => void;
    const a = openFitnessHistoryPanel(
      wasm,
      { ownerId: 'a', generation: 'g', isCurrent: () => true },
      () => new Promise((_, r) => (reject = r)),
      async () => true,
      () => undefined,
      () => undefined,
    );
    const first = a.mount(root);
    a.free();
    reject(Error('old identity read'));
    await expectAsync(first).toBeResolved();
    const b = openFitnessHistoryPanel(
      wasm,
      { ownerId: 'a', generation: 'g', isCurrent: () => true },
      async () => {
        throw Error('active identity read');
      },
      async () => true,
      () => undefined,
      () => undefined,
    );
    try {
      await expectAsync(b.mount(root)).toBeRejectedWithError('active identity read');
    } finally {
      b.free();
    }
  });
  it('discards an old view without resetting a newer owner after identity resolves', async () => {
    let current = true,
      resolve!: (v: AccountReply) => void;
    const reset = jasmine.createSpy('reset');
    const wasm = {
      openStandaloneFitnessHistory: () => ({ detach: () => undefined, free: () => undefined }),
    } as unknown as FitnessHistoryModule;
    const h = openFitnessHistoryPanel(
      wasm,
      { ownerId: 'a', generation: 'g', isCurrent: () => current },
      () => new Promise((r) => (resolve = r)),
      async () => true,
      () => undefined,
      reset,
    );
    const opening = h.mount(document.createElement('div'));
    current = false;
    resolve({ identity: { id: 'b', username: 'b', name: 'Bình' }, generation: 'b' });
    await opening;
    expect(reset).not.toHaveBeenCalled();
    h.free();
  });
});
