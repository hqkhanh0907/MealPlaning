import { openFitnessPanel, type FitnessPanel } from './panel';
import { installWorkoutTestElements } from './fitness-test-env';
import type { FitnessModule, StandaloneFitness } from './types';
import type { UserProfile } from '../../../../core/models/user-profile.model';

interface DelayedEntry {
  started: Promise<void>;
  fail(error: Error): void;
}

describe('Fitness mount failures', () => {
  const host = document.createElement('div');
  beforeAll(installWorkoutTestElements);

  function fixture(): {
    panel: FitnessPanel;
    enter: jasmine.Spy<StandaloneFitness['enter']>;
    snapshot: jasmine.Spy<StandaloneFitness['snapshot']>;
    reset: jasmine.Spy;
    delayEntry(): DelayedEntry;
    revoke(): void;
  } {
    let current = true;
    const enter = jasmine.createSpy<StandaloneFitness['enter']>('enter').and.resolveTo();
    const snapshot = jasmine
      .createSpy<StandaloneFitness['snapshot']>('snapshot')
      .and.returnValue('{}');
    const reset = jasmine.createSpy('reset');
    const controller: StandaloneFitness = {
      attach: () => undefined,
      detach: () => undefined,
      suspend: () => undefined,
      enter,
      refresh: async () => undefined,
      action: async () => undefined,
      snapshot,
      timer: () => undefined,
      back: () => false,
      overlay: () => false,
      free: () => undefined,
    };
    const wasm: FitnessModule = {
      createFitnessIndex: () => {
        throw Error('Unexpected fitness index');
      },
      openStandaloneFitness: () => controller,
    };
    const panel = openFitnessPanel(
      wasm,
      { ownerId: 'owner', generation: 'generation', isCurrent: () => current },
      {} as UserProfile,
      async () => ({
        identity: { id: 'owner', username: 'actor', name: 'An' },
        generation: 'generation',
      }),
      async () => true,
      () => undefined,
      reset,
      async () => undefined,
    );
    const delayEntry = (): DelayedEntry => {
      let rejectEntry!: (error: Error) => void;
      const started = new Promise<void>((resolve) => {
        enter.and.callFake(
          () =>
            new Promise<void>((_done, reject) => {
              rejectEntry = reject;
              resolve();
            }),
        );
      });
      return { started, fail: (error: Error) => rejectEntry(error) };
    };
    return {
      panel,
      enter,
      snapshot,
      reset,
      delayEntry,
      revoke: () => {
        current = false;
      },
    };
  }

  it('consumes a late rejection after the owner becomes stale', async () => {
    const { panel, snapshot, reset, delayEntry, revoke } = fixture();
    try {
      const startup = delayEntry();
      const mounted = panel.mount(host);
      await startup.started;
      revoke();
      startup.fail(Error('Workout account changed.'));
      await expectAsync(mounted).toBeResolved();
      expect(snapshot).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
    } finally {
      panel.free();
    }
  });

  it('keeps the new page when a suspended startup rejects', async () => {
    const { panel, enter, snapshot, reset, delayEntry } = fixture();
    try {
      const startup = delayEntry();
      const old = panel.mount(host);
      await startup.started;
      panel.suspend();
      enter.and.resolveTo();
      await panel.mount(host, '/training/session');

      startup.fail(Error('Workout account changed.'));
      await expectAsync(old).toBeResolved();
      expect(host.querySelector('[data-fitness-route="/training/session"]')).not.toBeNull();
      expect(snapshot).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
    } finally {
      panel.free();
    }
  });

  it('keeps the current page open when the startup error is already displayed', async () => {
    const { panel, enter, snapshot, reset } = fixture();
    try {
      enter.and.rejectWith(Error('DB unavailable'));
      snapshot.and.returnValue(
        JSON.stringify({ route: '/training/today', error: 'DB unavailable' }),
      );

      await expectAsync(panel.mount(host)).toBeResolved();
      expect(host.querySelector('[data-fitness-route="/training/today"]')).not.toBeNull();
      expect(reset).not.toHaveBeenCalled();
    } finally {
      panel.free();
    }
  });

  it('propagates an unexpected rejection even when older error text is still displayed', async () => {
    const { panel, enter, snapshot, reset } = fixture();
    try {
      const error = Error('Workout frame failed');
      enter.and.rejectWith(error);
      snapshot.and.returnValue(
        JSON.stringify({ route: '/training/today', error: 'DB unavailable' }),
      );

      await expectAsync(panel.mount(host)).toBeRejectedWith(error);
      expect(reset).not.toHaveBeenCalled();
    } finally {
      panel.free();
    }
  });
});
