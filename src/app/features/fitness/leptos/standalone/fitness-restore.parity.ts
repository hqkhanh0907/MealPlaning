import { installWorkoutTestElements } from './fitness-test-env';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { FitnessModule } from './types';

beforeAll(installWorkoutTestElements);

describe('standalone workout recovery', () => {
  it('persists the draft before dispatch, reuses its UUID on lost acknowledgement, then recovers the committed row', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const store = new Map<string, string>(),
      ids: string[] = [],
      sets: {
        id: string;
        status: string;
        set_number: number;
        reps: number;
        weight_kg: number;
        legacy_unit_unknown: number;
        rest_seconds: number;
      }[] = [];
    const row = {
      id: 'move',
      exercise_id: 'push-up',
      exercise_name_vi: 'Chống đẩy',
      category: 'compound',
      equipment: 'Bodyweight',
      planned_rest: 90,
      sets,
      total_volume: 0,
    };
    const session = {
      id: 'run',
      mode: 'free',
      training_day_name: 'Tự do',
      place_id: null,
      exercises: [row],
    };
    let seq = 0,
      fail = true;
    const effect = (op: string, data?: unknown): unknown => {
      const d = data as {
        key: string;
        value: string;
        op: string;
        setId: string;
        input: { weightKg: number; reps: number };
      };
      switch (op) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return { active: session, plan: false, day: null, exercises: [], last: [] };
        case 'read':
          return store.get(data as string) ?? null;
        case 'write':
          store.set(d.key, d.value);
          return;
        case 'remove':
          store.delete(data as string);
          return;
        case 'uuid':
          return 'slot-' + ++seq;
        case 'clock':
          return { millis: 0, iso: '2026-11-29T00:00:00Z', date: '2026-11-29' };
        case 'command':
          if (d.op === 'addSet') {
            expect(JSON.parse(store.get('fitness:draft:me:move')!).slot).toBe(d.setId);
            ids.push(d.setId);
            if (!sets.some((s) => s.id === d.setId))
              sets.push({
                id: d.setId,
                status: 'logged',
                set_number: sets.length + 1,
                reps: d.input.reps,
                weight_kg: d.input.weightKg,
                legacy_unit_unknown: 0,
                rest_seconds: 90,
              });
            if (fail) {
              fail = false;
              throw Error('lost after commit');
            }
            return { set: sets[0], session };
          }
          throw Error(d.op);
        default:
          throw Error(op);
      }
    };
    const host = document.createElement('div');
    document.body.append(host);
    let panel = wasm.openStandaloneFitness('me', 'g', effect);
    try {
      panel.attach(host);
      await panel.enter('/training/session', '2026-11-29');
      await panel.action('weight', '3');
      await panel.action('reps', '8');
      await expectAsync(panel.action('logSet')).toBeRejectedWithError(/lost after commit/);
      expect(sets.length).toBe(1);
      expect(JSON.parse(panel.snapshot()).draft.reps).toBe('8');
      await panel.action('logSet');
      expect(ids).toEqual([ids[0], ids[0]]);
      expect(sets.length).toBe(1);
      await panel.action('reps', '9');
      const previous = JSON.parse(panel.snapshot());
      panel.free();
      panel = wasm.openStandaloneFitness('me', 'g', effect);
      panel.attach(host);
      await panel.enter('/training/session', '2026-11-29');
      const recovered = JSON.parse(panel.snapshot());
      expect(recovered.selected).toBe('move');
      expect(recovered.slot).toBe(previous.slot);
      expect(recovered.draft.reps).toBe('9');
      expect(recovered.session.exercises[0].sets.length).toBe(1);
    } finally {
      panel.free();
      host.remove();
    }
  });
});
