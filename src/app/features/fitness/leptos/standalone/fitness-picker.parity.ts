import { installWorkoutTestElements } from './fitness-test-env';
import { TestBed } from '@angular/core/testing';
import { ExercisePickerSheet } from '../../../../shared/components/exercise-picker-sheet/exercise-picker-sheet';
import { ExercisePlaceRepository } from '../../../../core/repositories/exercise-place.repository';
import { SEED_EXERCISES } from '../../../../core/repositories/fitness-seed';
import type { Exercise } from '../../../../core/models/fitness.types';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { fitnessCatalog } from './catalog-platform';
import type { FitnessModule } from './types';
beforeAll(installWorkoutTestElements);

describe('standalone workout exercise selection', () => {
  it('compares published search and place filters, and recovers a saved place by reading it once more', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessModule,
      catalog = fitnessCatalog(wasm);
    const rows: Exercise[] = SEED_EXERCISES.map((e) => ({
      ...e,
      source: 'db',
      created_at: '2026-11-29',
    }));
    const place = { id: 'home', name: 'Nhà', equipment: [] as string[] };
    let places = [place];
    let saved = 0,
      fail = false;
    TestBed.configureTestingModule({
      imports: [ExercisePickerSheet],
      providers: [{ provide: ExercisePlaceRepository, useValue: { list: async () => places } }],
    });
    const original = TestBed.createComponent(ExercisePickerSheet);
    original.componentRef.setInput('exercises', rows);
    const ref = original.componentInstance;
    ref['profiles'].set(places);
    const host = document.createElement('div');
    document.body.append(host);
    const next = wasm.openStandaloneFitness('a', 'g', (op, raw) => {
      const c = raw as { op: string; place: typeof place };
      switch (op) {
        case 'current':
          return true;
        case 'refreshWorkoutReminders':
        case 'seed':
          return;
        case 'home':
          return {
            active: { id: 'session', exercises: [], mode: 'free' },
            day: null,
            plan: false,
            exercises: rows,
            last: [],
          };
        case 'catalogOpen':
          return catalog.load(raw as Exercise[]);
        case 'catalogQuery':
          return catalog.query(raw as Parameters<typeof catalog.query>[0]);
        case 'inventory':
          return catalog.inventory(raw as string);
        case 'clock':
          return { millis: 0, date: '2026-11-29' };
        case 'write':
          return;
        case 'read':
          return null;
        case 'uuid':
          return 'slot';
        case 'focus':
          return;
        case 'command':
          if (c.op === 'fitnessPlaces') {
            if (fail) {
              fail = false;
              throw Error('Read lost');
            }
            return places;
          }
          if (c.op === 'saveFitnessPlace') {
            saved++;
            places = [structuredClone(c.place)];
            fail = true;
            return null;
          }
          throw Error(c.op);
        default:
          throw Error(op);
      }
    });
    const shown = (): (string | null)[] =>
      Array.from(host.querySelectorAll('[data-fit-exercises] [data-exercise-id]')).map((e) =>
        e.getAttribute('data-exercise-id'),
      );
    const expected = (): string[] => ref['results']().map((x) => x.exercise.id);
    try {
      next.attach(host);
      await next.enter('/training/session', '2026-11-29');
      await next.action('picker');
      await next.action('pickerQuery', 'chong day');
      ref['query'].set('chong day');
      expect(shown()).toEqual(expected());
      expect(shown().length).toBeGreaterThan(0);
      await next.action('pickerFilters');
      await next.action('pickerPlace', 'home');
      await next.action('pickerMuscle', 'chest');
      ref['placeId'].set('home');
      ref['muscle'].set('chest');
      await next.action('pickerResults');
      expect(shown()).toEqual(expected());
      await next.action('pickerFilters');
      await next.action('pickerEdit');
      await next.action('pickerName', 'Nhà mới');
      await next.action('pickerGearToggle', 'dumbbell');
      await expectAsync(next.action('pickerSave')).toBeRejectedWithError(/Read lost/);
      await next.action('pickerSave');
      expect(saved).toBe(1);
      expect(places[0]).toEqual({ id: 'home', name: 'Nhà mới', equipment: ['dumbbell'] });
      const modal = host.querySelector<HTMLIonModalElement>('ion-modal')!;
      expect(typeof modal.canDismiss).toBe('function');
      if (typeof modal.canDismiss !== 'function') throw Error('Missing native modal gate');
      expect(await modal.canDismiss(undefined, 'gesture')).toBeFalse();
      expect(next.overlay()).toBeTrue();
      await next.action('dismiss');
      expect(next.overlay()).toBeFalse();
    } finally {
      next.free();
      host.remove();
      catalog.free();
      original.destroy();
    }
  });
});
