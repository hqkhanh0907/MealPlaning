import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import type { DataPort } from '../../../../core/account/bound-data';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { Exercise } from '../../../../core/models/fitness.types';
import { SEED_EXERCISES } from '../../../../core/models/fitness-seed';
import {
  ExercisePlaceRepository,
  defaultExercisePlaces,
  type ExercisePlace,
} from '../../../../core/repositories/exercise-place.repository';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import WorkoutLibrary from '../../library/workout-library';
import { WorkoutNavigation } from '../../workout-navigation';
import type { FitnessCommand } from '../standalone/data';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import { openFitnessLibraryPanel } from './panel';
import type { FitnessLibraryModule } from './types';

beforeAll(installWorkoutTestElements);

describe('standalone exercise library and the original published component', () => {
  it('matches rendered rows, filters, editor saves and nested Back through both visible pages', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessLibraryModule;
    const rows: Exercise[] = SEED_EXERCISES.map((e) => ({
      ...e,
      source: 'db',
      created_at: '2026-11-29',
    }));
    const ownerId = 'libraryqa000001',
      generation = 'first';
    const auth: AccountReply = {
      identity: { id: ownerId, name: 'An', username: 'an' },
      generation,
    };
    const binding = { ownerId, generation, reason: '' };
    const originalBack = jasmine.createSpy();
    const navigated = jasmine.createSpy().and.resolveTo(true);
    const changed = jasmine.createSpy(),
      reset = jasmine.createSpy();
    let granted = true;
    interface PlaceFixture {
      rows: readonly ExercisePlace[];
      writes: ExercisePlace[];
      list(): Promise<readonly ExercisePlace[]>;
      save(place: ExercisePlace): Promise<readonly ExercisePlace[]>;
    }
    const places = (): PlaceFixture => ({
      rows: structuredClone(defaultExercisePlaces),
      writes: [] as ExercisePlace[],
      async list() {
        return this.rows;
      },
      async save(place: ExercisePlace) {
        this.writes.push(place);
        this.rows = this.rows.map((p) => (p.id === place.id ? place : p));
        return this.rows;
      },
    });
    const oldPlaces = places(),
      newPlaces = places();
    const commands: string[] = [];
    const port: DataPort<FitnessCommand> = {
      binding: async () => binding,
      async apply(args) {
        const c = args.command;
        commands.push(c.op);
        switch (c.op) {
          case 'seedFitnessExercises':
          case 'seedFitnessPlans':
            return { ...binding, value: null };
          case 'fitnessLibraryExercises':
            return { ...binding, value: rows };
          case 'fitnessPlaces':
            return { ...binding, value: await newPlaces.list() };
          case 'saveFitnessPlace':
            await newPlaces.save(c.place);
            return { ...binding, value: null };
          default:
            throw Error(c.op);
        }
      },
    };
    TestBed.configureTestingModule({
      imports: [WorkoutLibrary],
      providers: [
        provideIonicAngular({ animated: false }),
        {
          provide: FitnessStore,
          useValue: {
            exercises: signal(rows),
            errorMessage: signal(null),
            initialize: async () => undefined,
          },
        },
        { provide: WorkoutNavigation, useValue: { back: originalBack } },
        { provide: ExercisePlaceRepository, useValue: oldPlaces },
      ],
    });
    const original = TestBed.createComponent(WorkoutLibrary);
    const next = openFitnessLibraryPanel(
      wasm,
      { ownerId, generation, isCurrent: () => granted },
      async () => auth,
      navigated,
      changed,
      reset,
      undefined,
      port,
    );
    const target = document.createElement('div');
    document.body.append(target);
    const old = original.nativeElement as HTMLElement;
    const settle = async (): Promise<void> => {
      original.detectChanges();
      await original.whenStable();
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      original.detectChanges();
    };
    const elem = (el: HTMLElement, sel: string): HTMLElement => {
      const n = el.querySelector<HTMLElement>(sel);
      if (!n) throw Error('Missing ' + sel);
      return n;
    };
    const click = async (sel: string): Promise<void> => {
      elem(old, sel).click();
      elem(target, sel).click();
      await settle();
    };
    const input = async (sel: string, value: string): Promise<void> => {
      for (const el of [old, target]) {
        const n = elem(el, sel) as HTMLInputElement;
        n.value = value;
        n.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await settle();
    };
    const ids = (el: HTMLElement): (string | null | undefined)[][] =>
      Array.from(el.querySelectorAll('[data-exercise-id]'), (r) => [
        r.getAttribute('data-exercise-id'),
        r.getAttribute('data-muscle-match'),
        r.querySelector('.eps-row__name')?.textContent?.trim(),
      ]);
    try {
      original.detectChanges();
      original.componentInstance.ionViewWillEnter();
      await next.mount(target);
      await settle();
      expect(ids(old).length).toBe(40);
      expect(ids(target)).toEqual(ids(old));
      const more = (el: HTMLElement): HTMLButtonElement =>
        Array.from(el.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Xem thêm bài tập',
        )!;
      more(old).click();
      more(target).click();
      await settle();
      expect(ids(target).length).toBe(80);
      expect(ids(target)).toEqual(ids(old));
      await input('#eps-search-input', 'chong day');
      expect(ids(target)).toEqual(ids(old));
      expect(ids(old).length).toBeGreaterThan(0);
      await input('#eps-search-input', '');
      await click('[data-picker-open-filters]');
      await click('[data-muscle="chest"]');
      await click('[data-picker-show-results]');
      expect(ids(target)).toEqual(ids(old));
      expect(elem(target, '[data-filter-chip="muscle"]').getAttribute('aria-label')).toEqual(
        elem(old, '[data-filter-chip="muscle"]').getAttribute('aria-label'),
      );
      await click('[data-filter-chip="muscle"]');
      await click('[data-picker-open-filters]');
      await click('[data-place-id="' + defaultExercisePlaces[0].id + '"]');
      await click('[data-place-edit]');
      await input('#eps-place-name', '  Nhà kiểm thử  ');
      await click('[data-inventory-key="dumbbell"]');
      await click('[data-place-save]');
      expect(newPlaces.writes).toEqual(oldPlaces.writes);
      expect(newPlaces.writes.length).toBe(1);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(elem(target, 'ion-title').textContent?.trim()).toBe('Lọc bài tập');
      elem(old, '[data-picker-back]').click();
      expect(next.back()).toBeTrue();
      await settle();
      expect(ids(target)).toEqual(ids(old));
      await click('[data-filter-chip="place"]');
      await click('[data-picker-back]');
      expect(navigated).toHaveBeenCalledOnceWith('back');
      expect(originalBack).toHaveBeenCalledTimes(1);
      granted = false;
      next.refresh();
      expect(reset).not.toHaveBeenCalled();
      expect(target.childElementCount).toBe(0);
      expect(commands.filter((c) => c === 'fitnessLibraryExercises').length).toBe(1);
    } finally {
      next.free();
      target.remove();
      original.componentInstance.ionViewWillLeave();
      original.destroy();
    }
  });
});
