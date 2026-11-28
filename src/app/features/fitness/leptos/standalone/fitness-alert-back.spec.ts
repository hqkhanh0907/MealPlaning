import { openFitnessPanel } from './panel';
import { installWorkoutTestElements } from './fitness-test-env';
import type { FitnessModule, StandaloneFitness } from './types';
import type { UserProfile } from '../../../../core/models/user-profile.model';

describe('Fitness confirmation Back', () => {
  beforeAll(installWorkoutTestElements);

  it('dismisses the confirmation before handing Back to the workout controller', async () => {
    let effects!: Parameters<FitnessModule['openStandaloneFitness']>[2];
    const nativeBack = jasmine.createSpy('nativeBack').and.returnValue(true);
    const controller: StandaloneFitness = {
      attach: () => undefined,
      detach: () => undefined,
      suspend: () => undefined,
      enter: async () => undefined,
      refresh: async () => undefined,
      action: async () => undefined,
      snapshot: () => '{}',
      timer: () => undefined,
      back: nativeBack,
      overlay: () => false,
      free: () => undefined,
    };
    const wasm: FitnessModule = {
      createFitnessIndex: () => {
        throw Error('Unexpected fitness index');
      },
      openStandaloneFitness: (_owner, _generation, callback) => {
        effects = callback;
        return controller;
      },
    };
    const panel = openFitnessPanel(
      wasm,
      { ownerId: 'owner', generation: 'generation', isCurrent: () => true },
      {} as UserProfile,
      async () => ({
        identity: { id: 'owner', username: 'actor', name: 'An' },
        generation: 'generation',
      }),
      async () => true,
      () => undefined,
      () => undefined,
      async () => undefined,
    );
    const host = document.createElement('div');
    document.body.append(host);
    let alert: HTMLIonAlertElement | undefined;
    try {
      await panel.mount(host, '/training/session');
      const presented = new Promise<HTMLIonAlertElement>((resolve) => {
        document.addEventListener(
          'ionAlertDidPresent',
          (event) => {
            resolve(event.target as HTMLIonAlertElement);
          },
          { once: true },
        );
      });
      const decision = effects('confirm', {
        title: 'Hủy buổi tập?',
        message: 'Buổi này sẽ dừng.',
        cancel: 'Giữ lại',
        accept: 'Hủy buổi',
      }) as Promise<boolean>;
      alert = await presented;

      expect(panel.overlay()).toBeTrue();
      expect(panel.back()).toBeTrue();
      expect(nativeBack).not.toHaveBeenCalled();
      if (nativeBack.calls.any()) return;

      expect(await decision).toBeFalse();
      expect(alert.isConnected).toBeFalse();
      expect(panel.overlay()).toBeFalse();
      expect(panel.back()).toBeTrue();
      expect(nativeBack).toHaveBeenCalledTimes(1);
    } finally {
      if (alert?.isConnected) await alert.dismiss(undefined, 'cancel');
      panel.free();
      host.remove();
    }
  });
});
