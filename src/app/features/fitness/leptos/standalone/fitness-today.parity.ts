import { installWorkoutTestElements } from './fitness-test-env';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import WorkoutToday from '../../today/workout-today';
import { WorkoutNavigation } from '../../workout-navigation';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { exercisePurpose } from '../../../../core/models/exercise-guides';
import type { FitnessModule } from './types';

beforeAll(installWorkoutTestElements);

describe('standalone Fitness Today against the published Angular screen', () => {
  it('matches the four entry states and uses the plan shown on the start button', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule,
      owner = 'qa-today';
    const move = {
      exercise_id: 'push-up',
      exercise_name: 'Push up',
      exercise_name_vi: 'Chống đẩy',
      muscle_group: 'chest',
      sets: 3,
      reps_min: 8,
      reps_max: 12,
      rest_seconds: 60,
      notes: 'Chậm',
    };
    const day = {
      id: 'planned',
      day_of_week: 0,
      name: 'Buổi chủ nhật',
      is_rest_day: 0,
      exercises: [move],
    };
    const session = {
      id: 'session',
      training_day_name: 'Buổi đang tập',
      place_id: 'gym',
      exercises: [],
      mode: 'free',
    };
    const old = {
      loading: signal(false),
      errorMessage: signal(null),
      successMessage: signal(null),
      activeSession: signal<typeof session | null>(null),
      activePlan: signal<object | null>(null),
      todayDay: signal<typeof day | null>(null),
      progress: signal({}),
      lastCancelledSessionId: signal(null),
      lastPerformance: () => '',
      initialize: async () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [WorkoutToday],
      providers: [
        provideRouter([]),
        { provide: FitnessStore, useValue: old },
        { provide: WorkoutNavigation, useValue: { back: jasmine.createSpy() } },
      ],
    });
    const original = TestBed.createComponent(WorkoutToday);
    const host = document.createElement('div');
    document.body.append(host);
    const issued: unknown[] = [];
    let refreshReminders = 0;
    let active = false,
      plan = false,
      source: typeof day | null = null;
    const next = wasm.openStandaloneFitness(owner, 'g', (key, data) => {
      switch (key) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
          refreshReminders++;
          return;
        case 'seed':
          return;
        case 'home':
          return {
            plan,
            day: source,
            active: active ? session : null,
            defaultPlace: 'previous-place',
            last: [],
            exercises: [],
          };
        case 'purpose':
          return exercisePurpose(data as Parameters<typeof exercisePurpose>[0]);
        case 'clock':
          return { date: '2026-11-29', iso: '2026-11-28T22:00:00Z', millis: 14 };
        case 'defaultPlace':
          return 'gym';
        case 'lastSets':
          expect(data).toBe('gym');
          return [];
        case 'command': {
          const c = data as { op: string };
          issued.push(c);
          return c.op === 'startGuidedSession' ? 'session' : session;
        }
        case 'navigate':
          issued.push(data);
          return true;
        case 'read':
          return null;
        case 'write':
          return;
        case 'uuid':
          return 'unused';
        default:
          throw Error('unexpected ' + key);
      }
    });
    const capture = (r: HTMLElement): string[] =>
      Array.from(
        r.querySelectorAll(
          '.today-workout h2,.today-plan strong,.empty-workout strong,.planned-exercise strong,.today-workout ion-button',
        ),
      )
        .filter((n) => !n.closest('[hidden]'))
        .map((n) => n.textContent!.replace(/\s+/g, ' ').trim());
    try {
      next.attach(host);
      for (const mode of ['none', 'rest', 'planned', 'active']) {
        plan = mode !== 'none';
        active = mode === 'active';
        source = plan ? { ...day, is_rest_day: mode === 'rest' ? 1 : 0 } : null;
        old.activePlan.set(plan ? {} : null);
        old.activeSession.set(active ? session : null);
        old.todayDay.set(source);
        original.detectChanges();
        await next.enter('/training/today', '2026-11-29');
        expect(capture(host)).withContext(mode).toEqual(capture(original.nativeElement));
        if (mode === 'planned') {
          await next.action('guided');
          expect(issued).toEqual([
            {
              op: 'startGuidedSession',
              placeId: 'gym',
              date: '2026-11-29',
              now: '2026-11-28T22:00:00Z',
              dayId: 'planned',
            },
            { op: 'getSession', sessionId: 'session' },
            '/training/session',
          ]);
        }
      }
      expect(refreshReminders).toBe(1);
    } finally {
      next.free();
      original.destroy();
      host.remove();
    }
  });
  it('withholds late data after the lease changes or the host detaches', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    let current = true;
    let answer!: (v: unknown) => void, ready!: () => void;
    const wait = new Promise<void>((r) => (ready = r));
    const next = wasm.openStandaloneFitness('A', 'g', (op) => {
      if (op === 'current') return current;
      if (op === 'seed') return;
      if (op === 'home') {
        ready();
        return new Promise((r) => (answer = r));
      }
      throw Error('unexpected ' + op);
    });
    const host = document.createElement('div');
    document.body.append(host);
    try {
      next.attach(host);
      const opening = next.enter('/training/today', '2026-11-29');
      await wait;
      current = false;
      next.detach();
      answer({ active: { id: 'secret' }, plan: false, exercises: [] });
      await expectAsync(opening).toBeRejected();
      expect(JSON.parse(next.snapshot()).session).toBeNull();
      expect(host.textContent).toBe('');
    } finally {
      next.free();
      host.remove();
    }
  });
});
