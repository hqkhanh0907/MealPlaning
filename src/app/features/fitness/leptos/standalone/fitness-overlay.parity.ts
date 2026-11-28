import { installWorkoutTestElements } from './fitness-test-env';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { FitnessModule } from './types';
beforeAll(installWorkoutTestElements);
describe('standalone Fitness with a presented Ionic overlay', () => {
  it('displays privately owned guide content and safely releases an in-flight native overlay', async () => {
    const logs = spyOn(console, 'error').and.callThrough();
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const app = document.createElement('ion-app'),
      host = document.createElement('div');
    app.append(host);
    document.body.append(app);
    const panel = wasm.openStandaloneFitness('a', 'g', (op) => {
      switch (op) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return {
            plan: false,
            day: null,
            active: {
              id: 'active',
              exercises: [
                {
                  id: 'private',
                  exercise_id: 'push-up',
                  exercise_name: 'Guide privé',
                  sets: [],
                  equipment: 'Bodyweight',
                },
              ],
            },
            last: [],
            exercises: [],
          };
        case 'uuid':
          return 'slot';
        case 'read':
          return null;
        case 'write':
          return;
        case 'clock':
          return { millis: 1 };
        case 'guide':
          return null;
        default:
          throw Error(op);
      }
    });
    let freed = false;
    try {
      panel.attach(host);
      await panel.enter('/training/session', '2026-11-29');
      const modal = host.querySelector<HTMLIonModalElement>('ion-modal')!;
      modal.animated = false;
      const presented = new Promise<void>((resolve) =>
        modal.addEventListener('ionModalDidPresent', () => resolve(), { once: true }),
      );
      await panel.action('guide');
      await presented;
      await new Promise<void>((ok) =>
        requestAnimationFrame(() => requestAnimationFrame(() => ok())),
      );
      expect(modal.classList.contains('show-modal')).toBeTrue();
      expect(modal.querySelector('[data-guide-id]')?.textContent).toContain('Guide privé');
      const dismissed = modal.onDidDismiss();
      await panel.action('dismiss');
      await dismissed;
      await panel.action('guide');
      panel.free();
      freed = true;
      await new Promise<void>((rc) => setTimeout(rc, 220));
      expect(
        logs.calls
          .allArgs()
          .flat()
          .map(String)
          .filter((s) => s.includes('framework delegate is missing')),
      ).toEqual([]);
      expect(document.querySelector('ion-modal.show-modal')).toBeNull();
    } finally {
      if (!freed) panel.free();
      app.remove();
    }
  });
});
