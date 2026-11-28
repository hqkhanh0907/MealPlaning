import { installWorkoutTestElements } from './fitness-test-env';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { FitnessModule } from './types';
beforeAll(installWorkoutTestElements);

describe('standalone workout editing and cancellation', () => {
  it('honors confirmation and reconciles a committed set deletion and cancelled session without replay', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    let status = 'active',
      accepted = false,
      uid = 0;
    const entry = {
      id: 'move',
      exercise_id: 'push-up',
      exercise_name: 'Chống đẩy',
      equipment: 'Bodyweight',
      sets: [
        {
          id: 'set',
          set_number: 1,
          weight_kg: 0,
          status: 'logged',
          reps: 8,
          legacy_unit_unknown: 0,
        },
      ],
    };
    const session = { id: 'session', mode: 'free', training_day_name: 'Tập', exercises: [entry] };
    const writes: string[] = [];
    const home = (): unknown => ({
      plan: false,
      active: status === 'active' ? session : null,
      day: null,
      exercises: [],
      last: [],
    });
    const panel = wasm.openStandaloneFitness('me', 'g', (op, payload) => {
      const cmd = payload as { op: string; id: string };
      switch (op) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return home();
        case 'confirm':
          return accepted;
        case 'navigate':
          return true;
        case 'changed':
          return;
        case 'clock':
          return { millis: 10000, iso: '2026-11-29T00:00:00Z', date: '2026-11-29' };
        case 'uuid':
          return 'slot-' + ++uid;
        case 'read':
          return null;
        case 'write':
          return;
        case 'command':
          switch (cmd.op) {
            case 'getSession':
              return session;
            case 'workoutSessionStatus':
              return status;
            case 'getActiveSession':
              return status === 'active' ? session : null;
            case 'deleteSet':
              writes.push(cmd.op);
              entry.sets.splice(0);
              throw Error('lost after commit');
            case 'cancelSession':
              writes.push(cmd.op);
              status = 'cancelled';
              throw Error('lost after commit');
            case 'undoCancel':
              writes.push(cmd.op);
              status = 'active';
              throw Error('lost after commit');
          }
      }
      throw Error(op);
    });
    const host = document.createElement('div');
    document.body.append(host);
    try {
      panel.attach(host);
      await panel.enter('/training/session', '2026-11-29');
      await panel.action('deleteSet', 'set');
      expect(writes.length).toBe(0);
      expect(entry.sets.length).toBe(1);
      accepted = true;
      await panel.action('deleteSet', 'set');
      expect(entry.sets.length).toBe(0);
      expect(JSON.parse(panel.snapshot()).session.exercises[0].sets.length).toBe(0);
      await panel.action('cancel');
      expect(status).toBe('cancelled');
      expect(JSON.parse(panel.snapshot()).undo).toBe('session');
      await panel.enter('/training/today', '2026-11-29');
      expect(host.querySelector('.undo-snackbar')).not.toBeNull();
      await panel.action('undo');
      expect(status).toBe('active');
      expect(JSON.parse(panel.snapshot()).undo).toBeNull();
      expect(writes).toEqual(['deleteSet', 'cancelSession', 'undoCancel']);
    } finally {
      panel.free();
      host.remove();
    }
  });
});
