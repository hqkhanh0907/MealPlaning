import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../../../core/account/account-session';
import { loadLeptosModule } from '../../../core/leptos-module';
import { ExerciseRepository } from '../../../core/repositories/exercise.repository';
import { ExercisePlaceRepository } from '../../../core/repositories/exercise-place.repository';
import { TrainingPlanRepository } from '../../../core/repositories/training-plan.repository';
import { WorkoutRepository } from '../../../core/repositories/workout.repository';
import { FitnessAi } from '../../../core/services/ai/fitness-ai';
import { ReminderCoordinator } from '../../../core/services/notifications/reminder-coordinator';
import { NetworkStore } from '../../../core/stores/network.store';
import { ProfileStore } from '../../../core/stores/profile.store';
import { FitnessStore } from '../../../core/stores/fitness.store';
import { RestTimer } from '../components/rest-timer/rest-timer';

describe('Fitness session state in the Android WebView', () => {
  let wasm: { WorkoutRestClock: { prototype: { tick(now: number): void } } };
  beforeAll(async () => {
    wasm = (await loadLeptosModule()) as unknown as typeof wasm;
  });

  it('recovers the active exercise slot after a fresh store and discards a draft that SQLite has already logged', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const actor = 'fitnessparity-a';
    const cursor = 'fitness:draft:' + actor + ':cursor:session',
      key = 'fitness:draft:' + actor + ':marked';
    const exercise = {
      id: 'marked',
      exercise_id: 'dumbbell-floor-press',
      exercise_name: 'floor press',
      equipment: null,
      category: 'strength',
      planned_rest: 90,
      sets: [] as { id: string; status: string; weight_kg: number }[],
    };
    const session = {
      id: 'session',
      exercises: [{ ...exercise, id: 'first', exercise_id: 'press' }, exercise],
    };
    const getActiveSession = async (): Promise<typeof session> => session;
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountSession, useValue: { current: () => ({ id: actor }) } },
        { provide: ExerciseRepository, useValue: {} },
        { provide: ExercisePlaceRepository, useValue: { getDefaultId: async () => null } },
        {
          provide: TrainingPlanRepository,
          useValue: {
            listPlans: async () => [],
            getActivePlan: async () => null,
            getTodayTrainingDay: async () => null,
          },
        },
        {
          provide: WorkoutRepository,
          useValue: {
            getActiveSession,
            lastSets: async () => [{ exercise_id: exercise.exercise_id, next_weight_kg: 24 }],
            progressSummary: async () => null,
          },
        },
        { provide: FitnessAi, useValue: {} },
        { provide: ProfileStore, useValue: {} },
        { provide: NetworkStore, useValue: {} },
        { provide: ReminderCoordinator, useValue: {} },
      ],
    });
    const make = (): FitnessStore => TestBed.runInInjectionContext(() => new FitnessStore());
    try {
      const live = make();
      await live.refresh();
      live.selectWorkoutExercise(exercise.id);
      expect(live.setDraft().weightKg).toBe('12');
      live.updateWeight('');
      live.updateReps('08');
      live.updateNotes(' \uD800🥢 ');
      const persisted = JSON.parse(localStorage.getItem(key)!);
      expect(persisted.slot).toMatch(/^[a-f0-9-]{36}$/);
      const reopened = make();
      await reopened.refresh();
      expect(reopened.selectedWorkoutExerciseId()).toBe(exercise.id);
      expect(reopened.setDraft()).toEqual(live.setDraft());
      expect(reopened.restSeconds()).toBe(0);
      exercise.sets.push({ id: persisted.slot, status: 'logged', weight_kg: 40 });
      const afterAck = make();
      await afterAck.refresh();
      expect(afterAck.setDraft().weightKg).toBe('20');
      expect(afterAck.setDraft().reps).toBe('');
    } finally {
      localStorage.removeItem(key);
      localStorage.removeItem(cursor);
    }
  });

  it('drives interval and visibility transitions through the real Rust clock', fakeAsync(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const rustTick = spyOn(wasm.WorkoutRestClock.prototype, 'tick').and.callThrough();
    TestBed.configureTestingModule({ imports: [RestTimer] });
    const f = TestBed.createComponent(RestTimer),
      clock = spyOn(Date, 'now').and.returnValue(10000);
    const timer = f.componentInstance;
    f.componentRef.setInput('seconds', 5);
    f.detectChanges();
    expect(timer.label()).toBe('0:05');
    clock.and.returnValue(12100);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(timer.label()).toBe('0:03');
    clock.and.returnValue(10100);
    tick(1000);
    expect(timer.label()).toBe('0:03');
    clock.and.returnValue(17000);
    tick(1000);
    expect(timer.label()).toBe('0:00');
    expect(timer.isRunning()).toBeFalse();
    f.componentRef.setInput('restartKey', 'next-set');
    f.detectChanges();
    expect(timer.label()).toBe('0:05');
    expect(timer.isRunning()).toBeTrue();
    expect(rustTick.calls.count()).toBeGreaterThanOrEqual(3);
    f.destroy();
    const remounted = TestBed.createComponent(RestTimer);
    remounted.componentRef.setInput('seconds', 5);
    remounted.componentRef.setInput('restartKey', 'next-set');
    remounted.detectChanges();
    expect(remounted.componentInstance.label()).toBe('0:05');
    expect(remounted.componentInstance.isRunning()).toBeTrue();
    remounted.destroy();
  }));
});
