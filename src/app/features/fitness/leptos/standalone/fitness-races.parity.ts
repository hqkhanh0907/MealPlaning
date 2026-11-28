import { installWorkoutTestElements } from './fitness-test-env';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { FitnessModule } from './types';
beforeAll(installWorkoutTestElements);

describe('in-flight Fitness screen effects', () => {
  it('keeps the current movement and committed set when reads settle after a write; starts rest at receipt', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const moves = ['a', 'b'].map((id) => ({
      id,
      exercise_id: 'push-up',
      exercise_name: 'Chống đẩy',
      category: 'compound',
      equipment: 'Bodyweight',
      planned_rest: 4,
      total_volume: 0,
      sets: [] as object[],
    }));
    const session = { id: 'session', mode: 'free', training_day_name: 'Session', exercises: moves };
    const state = (): unknown =>
      structuredClone({
        plan: false,
        active: session,
        defaultPlace: null,
        last: [],
        day: null,
        exercises: [],
      });
    const saved = new Map<string, string>();
    let now = 1000,
      uid = 0,
      holdHome = false;
    let finishRead!: (v: unknown) => void, finishWrite!: () => void, started!: () => void;
    const writing = new Promise<void>((resolve) => (started = resolve));
    const panel = wasm.openStandaloneFitness('a', 'g', (op, raw) => {
      const r = raw as { key: string; value: string; setId: string; op: string };
      switch (op) {
        case 'current':
          return true;
        case 'home':
          return holdHome ? new Promise((ok) => (finishRead = ok)) : state();
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'read':
          return saved.get(raw as string) ?? null;
        case 'write':
          saved.set(r.key, r.value);
          return;
        case 'remove':
          saved.delete(raw as string);
          return;
        case 'uuid':
          return 'slot-' + ++uid;
        case 'clock':
          return { millis: now, iso: '2026-11-29T00:00:00Z', date: '2026-11-29' };
        case 'command':
          return new Promise((ok) => {
            finishWrite = () => {
              const set = {
                id: r.setId,
                set_number: 1,
                status: 'logged',
                weight_kg: 0,
                reps: 8,
                legacy_unit_unknown: 0,
              };
              moves[0].sets.push(set);
              ok({ set, session: structuredClone(session) });
            };
            started();
          });
        default:
          throw Error(op);
      }
    });
    const host = document.createElement('div');
    document.body.append(host);
    try {
      panel.attach(host);
      await panel.enter('/training/session', '2026-11-29');
      const old = state();
      holdHome = true;
      const pending = panel.refresh('2026-11-29');
      await Promise.resolve();
      await panel.action('reps', '8');
      const submit = panel.action('logSet');
      await writing;
      await panel.action('selectExercise', 'b');
      await panel.action('reps', '15');
      now = 4000;
      finishWrite();
      await submit;
      panel.timer(now);
      expect(host.querySelector('.rest-timer strong')?.textContent).toBe('0:04');
      finishRead(old);
      await pending;
      const got = JSON.parse(panel.snapshot());
      expect(got.session.exercises[0].sets.length).toBe(1);
      expect(got.selected).toBe('b');
      expect(got.draft.reps).toBe('15');
      panel.suspend();
      expect(host.textContent).not.toContain('Chống đẩy');
      expect(host.querySelector('ion-modal')).toBeNull();
    } finally {
      panel.free();
      host.remove();
    }
  });
});

describe('standalone Fitness startup retry', () => {
  it('clears the initial loading banner and lets the user retry after a failed database initialization', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const root = document.createElement('div');
    document.body.append(root);
    let bad = true,
      seeds = 0;
    const h = wasm.openStandaloneFitness('me', 'g', (op) => {
      if (op === 'current') return true;
      if (op === 'seed') {
        seeds++;
        if (bad) throw Error('DB unavailable');
        return;
      }
      if (op === 'home') return { plan: false, day: null, active: null, last: [], exercises: [] };
      if (op === 'refreshWorkoutReminders') return;
      if (op === 'clock') return { date: '2026-11-29', millis: 0 };
      throw Error(op);
    });
    try {
      h.attach(root);
      await expectAsync(h.enter('/training/session', '2026-11-29')).toBeRejectedWithError(
        'DB unavailable',
      );
      const retry = root.querySelector<HTMLElement>('[data-fitness-act=retry]');
      expect(retry).not.toBeNull();
      expect(retry?.closest('[hidden]')).toBeNull();
      bad = false;
      await h.action('retry');
      expect(seeds).toBe(2);
      expect(root.querySelector('[data-fit-no-session]')?.closest('[hidden]')).toBeNull();
    } finally {
      h.free();
      root.remove();
    }
  });
});

describe('private workout projections', () => {
  it('clears the rendered screen and private snapshot when a visible lease is revoked', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const host = document.createElement('div');
    document.body.append(host);
    let current = true;
    const panel = wasm.openStandaloneFitness('An', 'g', (op) => {
      switch (op) {
        case 'current':
          return current;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return {
            plan: false,
            day: null,
            active: { id: 'An-session', training_day_name: 'Riêng của An', exercises: [] },
            last: [],
            exercises: [],
          };
        default:
          throw Error(op);
      }
    });
    try {
      panel.attach(host);
      await panel.enter('/training/today', '2026-11-29');
      expect(host.textContent).toContain('Riêng của An');
      current = false;
      expect(JSON.parse(panel.snapshot()).session).toBeNull();
      panel.timer(0);
      expect(host.textContent).not.toContain('Riêng của An');
    } finally {
      panel.free();
      host.remove();
    }
  });
});
