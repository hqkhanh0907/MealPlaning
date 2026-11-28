import { installWorkoutTestElements } from './fitness-test-env';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../../../../core/account/account-session';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { ExerciseRepository } from '../../../../core/repositories/exercise.repository';
import { ExercisePlaceRepository } from '../../../../core/repositories/exercise-place.repository';
import { TrainingPlanRepository } from '../../../../core/repositories/training-plan.repository';
import { WorkoutRepository } from '../../../../core/repositories/workout.repository';
import { FitnessAi } from '../../../../core/services/ai/fitness-ai';
import { ReminderCoordinator } from '../../../../core/services/notifications/reminder-coordinator';
import { NetworkStore } from '../../../../core/stores/network.store';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { WorkoutSummaryModal } from '../../../../shared/components/workout-summary-modal/workout-summary-modal';
import type { FitnessModule } from './types';

interface FixtureSet {
  id: string;
  set_number: number;
  weight_kg: number;
  reps: number;
  status: string;
}
interface FixtureSession {
  id: string;
  mode: string;
  training_day_name: string;
  place_id: string;
  total_volume: number;
  duration_minutes: number;
  exercises: { id: string; exercise_id: string; sets: FixtureSet[]; total_volume: number }[];
}
interface FixtureWrite {
  set: FixtureSet;
  session: FixtureSession;
}
interface FixtureBackend {
  operations: string[];
  home(): unknown;
  current(): FixtureSession | null;
  add(id: string, input: { weightKg: number; reps: number }, slot: string): FixtureWrite;
  skip(id: string, kg: number, reps: number, slot: string): FixtureWrite;
  finish(): void;
  summary(): FixtureSession;
}
beforeAll(installWorkoutTestElements);

describe('standalone workout with the published fitness store', () => {
  it('agrees on selected exercise, stored set identity, timed rest, skip and finished summary', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    expect(typeof wasm.openStandaloneFitness).toBe('function');
    const place = 'gym',
      date = '2026-11-29',
      actor = 'qa-fit-compare';
    function backend(): FixtureBackend {
      const exercise = {
        id: 'row',
        workout_session_id: 'session',
        exercise_id: 'dumbbell-floor-press',
        exercise_name: 'Press',
        exercise_name_vi: 'Đẩy sàn',
        category: 'compound',
        equipment: 'dumbbell',
        planned_sets: 3,
        planned_min: 6,
        planned_max: 10,
        planned_rest: 4,
        total_volume: 0,
        sets: [] as {
          id: string;
          set_number: number;
          reps: number;
          weight_kg: number;
          status: string;
        }[],
      };
      let active: {
        id: string;
        mode: string;
        training_day_name: string;
        place_id: string;
        exercises: (typeof exercise)[];
        total_volume: number;
        duration_minutes: number;
      } | null = {
        id: 'session',
        mode: 'free',
        training_day_name: 'Thử',
        place_id: place,
        exercises: [exercise],
        total_volume: 0,
        duration_minutes: 4,
      };
      const finished = structuredClone(active);
      const operations: string[] = [];
      function save(op: string, id: string, w: number, n: number): FixtureWrite {
        const s = {
          id,
          set_number: exercise.sets.length + 1,
          reps: n,
          weight_kg: w,
          status: op === 'addSet' ? 'logged' : 'skipped',
        };
        exercise.sets.push(s);
        if (s.status === 'logged') {
          exercise.total_volume += w * n;
          active!.total_volume += w * n;
        }
        operations.push(op);
        return { set: s, session: structuredClone(active!) };
      }
      return {
        operations,
        home: () => ({
          plan: false,
          day: null,
          active: structuredClone(active),
          defaultPlace: place,
          last: [],
          exercises: [],
        }),
        current: () => structuredClone(active),
        add: (_m: string, i: { weightKg: number; reps: number }, id: string) =>
          save('addSet', id, i.weightKg, i.reps),
        skip: (_m: string, w: number, n: number, id: string) => save('skipSet', id, w, n),
        finish: () => {
          operations.push('completeSession');
          Object.assign(finished, structuredClone(active));
          active = null;
        },
        summary: () => structuredClone(finished),
      };
    }
    const old = backend(),
      next = backend();
    TestBed.configureTestingModule({
      imports: [WorkoutSummaryModal],
      providers: [
        { provide: AccountSession, useValue: { current: () => ({ id: actor }) } },
        { provide: ExerciseRepository, useValue: { list: async () => [] } },
        { provide: ExercisePlaceRepository, useValue: { getDefaultId: async () => place } },
        {
          provide: TrainingPlanRepository,
          useValue: {
            ensurePresetPlans: async () => [],
            listPlans: async () => [],
            getActivePlan: async () => null,
            getTodayTrainingDay: async () => null,
          },
        },
        {
          provide: WorkoutRepository,
          useValue: {
            getActiveSession: old.current,
            progressSummary: async () => ({}),
            lastSets: async () => [],
            addSet: old.add,
            skipSet: old.skip,
            completeSession: old.finish,
            completionSummary: old.summary,
          },
        },
        { provide: FitnessAi, useValue: {} },
        { provide: NetworkStore, useValue: {} },
        { provide: ProfileStore, useValue: {} },
        { provide: ReminderCoordinator, useValue: {} },
      ],
    });
    const store = TestBed.inject(FitnessStore),
      kv = new Map<string, string>(),
      host = document.createElement('div');
    document.body.append(host);
    await store.initialize();
    store.updateWeight('12.5');
    store.updateReps('8');
    await store.logSet();
    await store.repeatLastSet();
    await store.skipSet();
    await store.completeWorkout();
    expect(old.operations).toEqual(['addSet', 'addSet', 'skipSet', 'completeSession']);
    let time = 10000,
      seq = 0;
    const handle = wasm.openStandaloneFitness(actor, 'generation', (name, raw) => {
      const c = raw as {
        op: string;
        id: string;
        exerciseId: string;
        setId: string;
        weightKg: number;
        reps: number;
        input: { weightKg: number; reps: number };
        key: string;
        value: string;
      };
      switch (name) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return next.home();
        case 'read':
          return kv.get(raw as string) ?? null;
        case 'write':
          kv.set(c.key, c.value);
          return;
        case 'remove':
          kv.delete(raw as string);
          return;
        case 'uuid':
          return 'slot-' + ++seq;
        case 'clock':
          return { millis: time, iso: '2026-11-29T10:00:00Z', date };
        case 'navigate':
          return true;
        case 'changed':
          return;
        case 'purpose':
          return 'Mục đích tập';
        case 'command':
          if (c.op === 'addSet') return next.add(c.exerciseId, c.input, c.setId);
          if (c.op === 'skipSet') return next.skip(c.exerciseId, c.weightKg, c.reps, c.setId);
          if (c.op === 'completeSession') return next.finish() ?? null;
          if (c.op === 'completionSummary') return next.summary();
          throw Error('Unexpected command ' + c.op);
        default:
          throw Error('Unexpected effect ' + name);
      }
    });
    try {
      handle.attach(host);
      await handle.enter('/training/session', date);
      expect(host.querySelector('#weight-kg')).not.toBeNull();
      expect(host.querySelector('#reps')).not.toBeNull();
      const input = (selector: string, value: string): void => {
        const el = host.querySelector<HTMLInputElement>(selector)!;
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      input('#weight-kg', '12.5');
      input('#reps', '8');
      await handle.action('logSet');
      expect(next.current()?.exercises[0].sets[0].weight_kg).toBe(
        old.summary().exercises[0].sets[0].weight_kg,
      );
      expect(next.current()?.exercises[0].sets[0].reps).toBe(8);
      expect(host.querySelector('.rest-timer strong')?.textContent).toBe('0:04');
      time += 4400;
      handle.timer(time);
      expect(host.querySelector('.rest-timer strong')?.textContent).toBe('0:00');
      await handle.action('repeatLastSet');
      expect(next.current()?.exercises[0].sets.length).toBe(2);
      await handle.action('skipSet');
      expect(next.current()?.exercises[0].sets.map((s) => s.status)).toEqual([
        'logged',
        'logged',
        'skipped',
      ]);
      await handle.action('finish');
      expect(next.operations).toEqual(old.operations);
      expect(JSON.parse(handle.snapshot()).summary.total_volume).toBe(
        store.lastCompletedSession()!.total_volume,
      );
      expect(host.textContent).toContain('Hoàn tất buổi tập');
      const summary = TestBed.createComponent(WorkoutSummaryModal);
      try {
        summary.componentRef.setInput('session', store.lastCompletedSession());
        const reference = summary.componentInstance;
        expect(host.querySelector('[data-fit-count]')?.textContent).toBe(
          String(reference['totalSets']()),
        );
        expect(host.querySelector('[data-fit-kg]')?.textContent).toBe(
          reference['totalVolume']() + ' kg',
        );
        expect(host.querySelector('[data-fit-duration]')?.textContent).toBe(
          reference['durationLabel'](),
        );
        expect(host.querySelector('.wsm-row__top')?.textContent).toBe(
          reference['exerciseRows']()[0].topSet,
        );
        expect(host.querySelector('#reason-row')).not.toBeNull();
      } finally {
        summary.destroy();
      }
    } finally {
      handle.free();
      host.remove();
      for (const k of Object.keys(localStorage))
        if (k.startsWith('fitness:draft:' + actor + ':')) localStorage.removeItem(k);
    }
  });
});
