import { installWorkoutTestElements } from './fitness-test-env';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { WorkoutSubstitution } from '../../components/workout-substitution/workout-substitution';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { ExercisePlaceRepository } from '../../../../core/repositories/exercise-place.repository';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { SEED_EXERCISES } from '../../../../core/repositories/fitness-seed';
import { exerciseGuide } from '../../../../core/models/exercise-guides';
import { catalogEntry, catalogReviewedFacts } from '../../../../core/models/exercise-catalog';
import { exerciseEquipmentLabel } from '../../../../core/models/exercise-discovery';
import type { FitnessModule } from './types';
beforeAll(installWorkoutTestElements);

describe('workout guide and venue substitutions', () => {
  it('renders the real exercise guide and offers the same venue choices as the published component', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule;
    const id = 'push-up',
      place = { id: 'gym', name: 'Phòng thử', equipment: ['dumbbell', 'bench'] };
    const ex = {
      id: 'movement',
      exercise_id: id,
      exercise_name_vi: 'Chống đẩy',
      equipment: 'Bodyweight',
      sets: [],
    };
    const session = { id: 'session', mode: 'free', place_id: 'gym', exercises: [ex] };
    const stable = signal(ex);
    const old = {
      selectedWorkoutExercise: stable,
      activeSession: signal(session),
      exercises: signal(SEED_EXERCISES),
      lastPerformance: () => '',
    };
    TestBed.configureTestingModule({
      imports: [WorkoutSubstitution],
      providers: [
        { provide: FitnessStore, useValue: old },
        { provide: ExercisePlaceRepository, useValue: { list: async () => [place] } },
      ],
    });
    const original = TestBed.createComponent(WorkoutSubstitution);
    await original.componentInstance['show']();
    original.componentInstance['changeReason']('other');
    original.detectChanges();
    const wanted = original.componentInstance['choices']().map((x) => x.id);
    const host = document.createElement('div');
    document.body.append(host);
    const next = wasm.openStandaloneFitness('a', 'g', (op, data) => {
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
            active: session,
            last: [],
            defaultPlace: 'gym',
            exercises: SEED_EXERCISES,
          };
        case 'read':
          return null;
        case 'uuid':
          return 'slot';
        case 'write':
          return;
        case 'clock':
          return { date: '2026-11-29', millis: 0 };
        case 'guide':
          return exerciseGuide(data as string) ?? null;
        case 'catalogFacts':
          return SEED_EXERCISES.flatMap((ex) => {
            const entry = catalogEntry(ex.id);
            if (!entry) return [];
            const f = catalogReviewedFacts(entry);
            return [
              {
                id: ex.id,
                name: ex.name_vi || ex.name,
                ...f,
                equipmentLabel:
                  f.required?.map(exerciseEquipmentLabel).join(', ') || 'Không cần dụng cụ',
              },
            ];
          });
        case 'equipmentLabel':
          return exerciseEquipmentLabel(data as string);
        case 'command':
          if ((data as { op: string }).op === 'fitnessPlaces') return [place];
          throw Error('unexpected command');
        default:
          throw Error(op);
      }
    });
    try {
      next.attach(host);
      await next.enter('/training/session', '2026-11-29');
      await next.action('guide');
      expect(host.querySelector('[data-guide-id="push-up"] h2')?.textContent).toBe(
        ex.exercise_name_vi,
      );
      expect(host.querySelector('[data-guide-id="push-up"] .start')?.textContent).toBe(
        exerciseGuide(id)?.startPosition,
      );
      await next.action('dismiss');
      await next.action('substitute');
      await next.action('subReason', 'other');
      expect(
        Array.from(host.querySelectorAll('[data-fit-substitution] .choice')).map((el) =>
          el.getAttribute('data-replacement'),
        ),
      ).toEqual(wanted);
      expect(wanted.length).toBeGreaterThan(0);
      await next.action('subReason', 'pain');
      expect(host.querySelectorAll('[data-fit-substitution] .choice').length).toBe(0);
    } finally {
      next.free();
      host.remove();
      original.destroy();
    }
  });
});
