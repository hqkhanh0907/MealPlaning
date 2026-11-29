import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { inventoryChoices } from '../../../../core/models/exercise-discovery';
import type {
  PersonalTrainingPlanDraft,
  TrainingPlanExerciseDraft,
  TrainingPlanSummary,
} from '../../../../core/models/fitness.types';
import type { ComposedWorkoutPreview } from '../../../../core/models/workout-coaching';
import type { WorkoutPreferences } from '../../../../core/models/workout-plan-recommendation';
import {
  defaultExercisePlaces,
  ExercisePlace,
  ExercisePlaceRepository,
} from '../../../../core/repositories/exercise-place.repository';
import { TrainingPlanRepository } from '../../../../core/repositories/training-plan.repository';
import { UserProfileRepository } from '../../../../core/repositories/user-profile.repository';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { localIsoDate } from '../../../../core/utils/local-date';
import { WorkoutPlanFinder } from '../../components/workout-plan-finder/workout-plan-finder';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import type { PlansModule, StandaloneFitnessPlans } from './types';

beforeAll(installWorkoutTestElements);

const today = localIsoDate();
const [home] = defaultExercisePlaces;
const presetId = 'plan_two_dumbbells_floor';
const requestId = 'b1946ac9-2b3e-4f04-9466-e985b7c1b90f';
const laterRequestId = '52d6dd69-2bfb-48d8-8c0f-650c16057255';
type Schedule = { weekdays: readonly number[]; minutes: number } | null;
type EventRecord = readonly [string, unknown];
type Plan = Pick<
  TrainingPlanSummary,
  'id' | 'name' | 'frequency' | 'source' | 'is_active' | 'planned_exercises'
>;

interface Repositories {
  writes: EventRecord[];
  flow: EventRecord[];
  setPlaces(places: readonly ExercisePlace[]): void;
  setBirthDate(date: string | null): void;
  failAt(operation: string): void;
  loseActivationReceipt(): void;
  blockPlace(promise: Promise<unknown>): void;
  profile(): Promise<{ birth_date: string | null }>;
  places(): Promise<readonly ExercisePlace[]>;
  defaultId(): Promise<string | null>;
  schedule(): Promise<Schedule>;
  savePlace(place: ExercisePlace): Promise<readonly ExercisePlace[]>;
  setDefault(id: string): Promise<void>;
  saveSchedule(days: readonly number[], minutes: number): Promise<void>;
  activeId(): string | null;
  selectExternally(id: string): void;
  apply(id: string, expected: string | null): Promise<void>;
  savePreset(
    id: string,
    draft: PersonalTrainingPlanDraft,
    expected: string | null,
    idForCopy?: string,
  ): Promise<string>;
  preview(draft: readonly TrainingPlanExerciseDraft[], id: string): Promise<ComposedWorkoutPreview>;
}

interface Pair {
  legacy: HTMLElement;
  rustHost: HTMLElement;
  rust: StandaloneFitnessPlans;
  angular: ComponentFixture<WorkoutPlanFinder>;
  angularContext(): WorkoutPreferences | null;
}

function preview(
  draft: readonly TrainingPlanExerciseDraft[],
  placeId: string,
): ComposedWorkoutPreview {
  return {
    placeId,
    placeName: home.name,
    equipment: ['dumbbell'],
    draft,
    movements: draft.map((item) => ({
      sourceId: item.exerciseId,
      exerciseId: item.exerciseId === 'dumbbell-floor-press' ? 'push-up' : item.exerciseId,
      originalExerciseId: null,
    })),
  };
}

function get<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

function labels(root: HTMLElement, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((el) =>
    (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
}

function fakeRepositories(
  initial: Schedule,
  initialPlaces: readonly ExercisePlace[],
): Repositories {
  let schedule = initial;
  let places = initialPlaces;
  let placeId: string | null = initial ? home.id : null;
  const writes: EventRecord[] = [];
  const flow: EventRecord[] = [];
  let birthDate: string | null = '1988-01-01';
  let fail: string | null = null;
  let loseActivationReceipt = false;
  let activeId: string | null = null;
  let pending: Promise<unknown> | null = null;
  const record = async (operation: string, values: unknown): Promise<void> => {
    writes.push([operation, values]);
    if (operation === fail) throw new Error(operation);
    if (operation === 'place' && pending) await pending;
  };
  return {
    writes,
    flow,
    setPlaces: (next: readonly ExercisePlace[]) => (places = next),
    setBirthDate: (value: string | null) => (birthDate = value),
    failAt: (operation: string) => (fail = operation),
    loseActivationReceipt: () => (loseActivationReceipt = true),
    blockPlace: (promise: Promise<unknown>) => (pending = promise),
    profile: async () => ({ birth_date: birthDate }),
    places: async () => places,
    defaultId: async () => placeId,
    schedule: async () => schedule,
    savePlace: async (next: ExercisePlace) => {
      await record('place', next);
      places = places.map((p) => (p.id === next.id ? next : p));
      return places;
    },
    setDefault: async (id: string) => {
      await record('default', id);
      placeId = id;
    },
    saveSchedule: async (weekdays: readonly number[], minutes: number) => {
      await record('schedule', { weekdays, minutes });
      schedule = { weekdays, minutes };
    },
    activeId: () => activeId,
    selectExternally: (id: string) => (activeId = id),
    apply: async (id: string, expected: string | null) => {
      await record('apply', { id, expected });
      activeId = id;
      if (loseActivationReceipt) throw new Error('Lost activation receipt');
    },
    savePreset: async (
      id: string,
      draft: PersonalTrainingPlanDraft,
      expected: string | null,
      idForCopy = requestId,
    ) => {
      await record('adjust', { id, draft, expected });
      activeId = idForCopy;
      return idForCopy;
    },
    preview: async (draft: readonly TrainingPlanExerciseDraft[], id: string) => {
      const result = preview(draft, id);
      flow.push(['preview', result]);
      return result;
    },
  };
}

describe('Finder through the original Angular component and the Rust controller', () => {
  let fixture: ComponentFixture<WorkoutPlanFinder> | undefined;
  let host: HTMLElement | undefined;
  let ctl: StandaloneFitnessPlans | undefined;

  afterEach(() => {
    ctl?.free();
    host?.remove();
    fixture?.destroy();
    ctl = undefined;
    fixture = undefined;
    host = undefined;
  });

  async function setup(
    original: Repositories,
    native: Repositories,
    options: {
      saved?: boolean;
      current?: () => boolean;
      requestIds?: readonly string[];
      losePresetReceiptTo?: string;
    } = {},
  ): Promise<Pair> {
    const saved: Plan = {
      id: 'saved',
      name: 'Giáo án riêng',
      source: 'custom',
      frequency: 2,
      is_active: 0,
      planned_exercises: 0,
    };
    const preset: Plan = {
      id: presetId,
      name: 'Hai tạ đơn và sàn',
      frequency: 2,
      source: 'preset',
      is_active: 0,
      planned_exercises: 0,
    };
    const catalogue = (repo: Repositories): Plan[] =>
      (options.saved ? [preset, saved] : [preset]).map((plan) => ({
        ...plan,
        is_active: plan.id === repo.activeId() ? 1 : 0,
      }));
    TestBed.configureTestingModule({
      imports: [WorkoutPlanFinder],
      providers: [
        provideIonicAngular(),
        { provide: UserProfileRepository, useValue: { getProfile: original.profile } },
        {
          provide: ExercisePlaceRepository,
          useValue: {
            list: original.places,
            getDefaultId: original.defaultId,
            save: original.savePlace,
            setDefaultId: original.setDefault,
          },
        },
        {
          provide: TrainingPlanRepository,
          useValue: {
            listPlans: async () => catalogue(original),
            getFinderSchedule: original.schedule,
            saveFinderSchedule: original.saveSchedule,
            activatePlanById: original.apply,
            savePresetPreview: original.savePreset,
            getPlanDays: async () => [],
          },
        },
        { provide: FitnessStore, useValue: { previewComposed: original.preview } },
      ],
    });
    const angular = (fixture = TestBed.createComponent(WorkoutPlanFinder));
    let angularContext: WorkoutPreferences | null = null;
    angular.componentInstance.aiContextChanged.subscribe((value) => (angularContext = value));
    angular.componentInstance.planApplied.subscribe((visit) =>
      original.flow.push(['applied', visit]),
    );
    angular.detectChanges();

    const rustHost = (host = document.createElement('div'));
    rustHost.className = 'ion-page';
    document.body.append(rustHost);
    const wasm = (await loadLeptosModule()) as unknown as PlansModule;
    const committed = new Map<string, PersonalTrainingPlanDraft>();
    let nextRequest = 0;
    let lostPresetSuccessor = options.losePresetReceiptTo;
    const rust = (ctl = wasm.openStandaloneFitnessPlans('owner', 'visit', (name, arg) => {
      const command = arg as Record<string, unknown>;
      switch (name) {
        case 'current':
          return options.current?.() ?? true;
        case 'finderInputs':
          return Promise.all([native.profile(), native.places(), native.defaultId()]).then(
            ([profile, places, placeId]) => ({ profile, places, placeId, gear: inventoryChoices }),
          );
        case 'finderSavePlace':
          return native.savePlace(arg as ExercisePlace);
        case 'finderDefaultPlace':
          return native.setDefault(arg as string);
        case 'finderPreviewComposed':
          return native.preview(
            command['draft'] as TrainingPlanExerciseDraft[],
            command['placeId'] as string,
          );
        case 'command':
          switch (command['op']) {
            case 'fitnessHome':
              return { active: null, day: null, plan: false, exercises: [] };
            case 'fitnessPlans': {
              const plans = catalogue(native);
              const active = plans.find((plan) => plan.is_active === 1);
              return { plans, activePlan: active ? { ...active, days: [] } : null };
            }
            case 'fitnessHistoryTrend':
              return { stats: {}, weeks: [] };
            case 'fitnessFinderSchedule':
              return native.schedule();
            case 'saveFitnessFinderSchedule':
              return native.saveSchedule(
                command['weekdays'] as number[],
                command['minutes'] as number,
              );
            case 'activateFitnessPlan':
              return native.apply(
                command['id'] as string,
                command['expectedActiveId'] as string | null,
              );
            case 'fitnessPlanSummary': {
              const id = command['id'] as string;
              const draft = committed.get(id);
              const isActive = id === native.activeId();
              return draft || isActive
                ? { id, is_active: Number(isActive), source: 'custom', name: draft?.name }
                : null;
            }
            case 'saveFitnessPlan': {
              const id = command['requestId'] as string;
              const draft = command['draft'] as PersonalTrainingPlanDraft;
              const expected = command['expectedActiveId'] as string | null;
              native.flow.push(['adjustRequest', { id, expected }]);
              if (committed.has(id)) throw new Error('Plan already exists');
              return native
                .savePreset(command['sourceId'] as string, draft, expected, id)
                .then((result) => {
                  committed.set(id, draft);
                  if (lostPresetSuccessor) {
                    native.selectExternally(lostPresetSuccessor);
                    lostPresetSuccessor = undefined;
                    throw new Error('Lost preset receipt');
                  }
                  return result;
                });
            }
            case 'fitnessPlanDays':
              native.flow.push(['details', command['id']]);
              return [];
          }
          break;
        case 'navigate':
          native.flow.push(['navigate', arg]);
          break;
        case 'clock':
          return { date: today, iso: today + 'T01:00:00Z' };
        case 'uuid':
          return options.requestIds?.[nextRequest++] ?? requestId;
      }
      return null;
    }));
    rust.attach(rustHost);
    await rust.enter(today);
    await settle(angular);
    return {
      legacy: angular.nativeElement as HTMLElement,
      rustHost,
      rust,
      angular,
      angularContext: () => angularContext,
    };
  }

  async function settle(fixture: ComponentFixture<WorkoutPlanFinder>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  function compareText(legacy: HTMLElement, rust: HTMLElement, selector: string): void {
    expect(labels(rust, selector)).toEqual(labels(legacy, selector));
  }

  it('writes venue, default and schedule before showing the same substituted session', async () => {
    const original = fakeRepositories(null, defaultExercisePlaces);
    const native = fakeRepositories(null, defaultExercisePlaces);
    const { legacy, rustHost, rust, angular, angularContext } = await setup(original, native);
    const click = async (selector: string, op: string, value?: string): Promise<void> => {
      get(legacy, selector).click();
      angular.detectChanges();
      await rust.action(op, value);
    };
    await click('[data-finder-day="3"]', 'finderDay', '3');
    await click('[data-finder-day="6"]', 'finderDay', '6');
    const field = get<HTMLInputElement>(legacy, '#finder-minutes');
    field.value = '25';
    field.dispatchEvent(new Event('input'));
    await rust.action('finderMinutes', '25');
    await click('[data-finder-place="Nhà"]', 'finderPlace', home.id);
    await click('[data-finder-gear="dumbbell"]', 'finderGear', 'dumbbell');
    await click('[data-finder-avoid="none"]', 'finderAvoid', 'none');
    expect(angularContext()).toBeNull();
    await click('[data-finder-submit]', 'finderSubmit');
    await settle(angular);
    expect(native.writes).toEqual(original.writes);
    expect(native.writes.map(([operation]) => operation)).toEqual(['place', 'default', 'schedule']);
    expect(native.flow.slice(0, 1)).toEqual(original.flow);
    compareText(legacy, rustHost, '.preview li');
    expect(labels(rustHost, '.preview h3')).toEqual(['Buổi gợi ý hôm nay']);
    expect(JSON.parse(rust.snapshot()).finder.context).toEqual(angularContext());
    expect(get(rustHost, '[data-finder-start-composed]').textContent?.trim()).toBe(
      'Bắt đầu buổi này',
    );
  });

  it('checks confirmation before activating and clears review after equipment changes', async () => {
    const schedule = { weekdays: [2, 5], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    const { legacy, rustHost, rust, angular } = await setup(original, native, { saved: true });
    compareText(legacy, rustHost, '.saved strong');
    expect(native.flow).toEqual([]);
    await rust.action('finderDetails', 'saved');
    expect(native.flow).toEqual([['details', 'saved']]);
    get(legacy, '[data-finder-avoid="none"]').click();
    await rust.action('finderAvoid', 'none');
    get(legacy, '[data-finder-submit]').click();
    await rust.action('finderSubmit');
    await settle(angular);
    compareText(legacy, rustHost, '.preview h4');
    await rust.action('finderApply', 'regular:plan_two_dumbbells_floor');
    expect(native.writes.length).toBe(3);
    await angular.componentInstance.refreshPreview();
    await rust.action('finderRefresh');
    await settle(angular);
    compareText(legacy, rustHost, '.preview h4');
    const changed = [{ ...home, equipment: [] }];
    original.setPlaces(changed);
    native.setPlaces(changed);
    await angular.componentInstance.refreshPreview();
    await rust.action('finderRefresh');
    await settle(angular);
    expect(rustHost.querySelector('[data-finder-submit]')).not.toBeNull();
    compareText(legacy, rustHost, '.finder [role="alert"]');
    expect(JSON.parse(rust.snapshot()).finder.context).toBeNull();
  });

  it('preserves the first write when setting the default place fails', async () => {
    const schedule = { weekdays: [2, 5], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    original.failAt('default');
    native.failAt('default');
    const { legacy, rustHost, rust, angular } = await setup(original, native);
    get(legacy, '[data-finder-avoid="none"]').click();
    await rust.action('finderAvoid', 'none');
    get(legacy, '[data-finder-submit]').click();
    await rust.action('finderSubmit');
    await settle(angular);
    expect(native.writes).toEqual(original.writes);
    expect(native.writes.map(([operation]) => operation)).toEqual(['place', 'default']);
    compareText(legacy, rustHost, '.finder [role="alert"]');
  });

  it('uses confirmation to save identical shifted days as a personal plan', async () => {
    const schedule = { weekdays: [1, 4], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    const { legacy, rustHost, rust, angular } = await setup(original, native);
    get(legacy, '[data-finder-avoid="none"]').click();
    await rust.action('finderAvoid', 'none');
    get(legacy, '[data-finder-submit]').click();
    await rust.action('finderSubmit');
    await settle(angular);
    compareText(legacy, rustHost, '.preview summary');
    const originalApply = get<HTMLIonButtonElement>(legacy, '.preview ion-button');
    const rustApply = get<HTMLIonButtonElement>(rustHost, '.preview ion-button');
    expect(originalApply.disabled).toBeTrue();
    expect(rustApply.disabled).toBeTrue();
    get(legacy, '.confirm-option input').click();
    await rust.action('finderConfirm', presetId);
    await settle(angular);
    expect(rustApply.disabled).toBeFalse();
    originalApply.click();
    await rust.action('finderApply', 'regular:' + presetId);
    await settle(angular);
    expect(native.writes).toEqual(original.writes);
    expect(native.writes.map(([operation]) => operation)).toEqual([
      'place',
      'default',
      'schedule',
      'adjust',
    ]);
    expect(original.flow).toContain(['applied', 0]);
    expect(native.flow).toContain(['navigate', '/training/today']);
  });

  it('reads back a lost activation receipt without submitting the activation again', async () => {
    const schedule = { weekdays: [2, 5], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    native.loseActivationReceipt();
    const { rust, legacy, angular } = await setup(original, native);
    get(legacy, '[data-finder-avoid="none"]').click();
    await rust.action('finderAvoid', 'none');
    get(legacy, '[data-finder-submit]').click();
    await rust.action('finderSubmit');
    await settle(angular);
    get(legacy, '.confirm-option input').click();
    angular.detectChanges();
    await rust.action('finderConfirm', presetId);
    get(legacy, '.preview ion-button').click();
    await rust.action('finderApply', 'regular:' + presetId);
    await settle(angular);
    expect(native.writes).toEqual(original.writes);
    expect(native.writes.filter(([operation]) => operation === 'apply').length).toBe(1);
    expect(native.flow).toContain(['navigate', '/training/today']);
  });

  it('uses a new request when the same adjustment is confirmed against a new active plan', async () => {
    const schedule = { weekdays: [1, 4], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    const { rust, rustHost } = await setup(original, native, {
      saved: true,
      requestIds: [requestId, laterRequestId],
      losePresetReceiptTo: 'saved',
    });
    await rust.action('finderAvoid', 'none');
    const apply = async (): Promise<void> => {
      await rust.action('finderSubmit');
      await rust.action('finderConfirm', presetId);
      await rust.action('finderApply', 'regular:' + presetId);
    };
    await apply();
    expect(get(rustHost, '[data-finder-submit]')).toBeTruthy();
    expect(native.activeId()).toBe('saved');
    expect(native.flow).not.toContain(['navigate', '/training/today']);
    await apply();
    expect(native.activeId()).toBe(laterRequestId);
    expect(native.flow.filter(([operation]) => operation === 'adjustRequest')).toEqual([
      ['adjustRequest', { id: requestId, expected: null }],
      ['adjustRequest', { id: laterRequestId, expected: 'saved' }],
    ]);
    expect(native.flow).toContain(['navigate', '/training/today']);
  });

  it('drops a delayed place receipt when the account changes', async () => {
    const schedule = { weekdays: [2, 5], minutes: 35 };
    const configured = [{ ...home, equipment: ['hex-dumbbell'] }];
    const original = fakeRepositories(schedule, configured);
    const native = fakeRepositories(schedule, configured);
    let current = true;
    const { rust } = await setup(original, native, { current: () => current });
    let release!: () => void;
    native.blockPlace(new Promise<void>((resolve) => (release = resolve)));
    await rust.action('finderAvoid', 'none');
    const pending = rust.action('finderSubmit').catch((error: unknown) => error);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(native.writes.map(([operation]) => operation)).toEqual(['place']);
    current = false;
    release();
    expect(await pending).toBeTruthy();
    expect(native.writes.map(([operation]) => operation)).toEqual(['place']);
    expect(rust.snapshot()).toBe('{}');
  });

  it('keeps free training available without a birth date', async () => {
    const original = fakeRepositories(null, defaultExercisePlaces);
    const native = fakeRepositories(null, defaultExercisePlaces);
    original.setBirthDate(null);
    native.setBirthDate(null);
    const { legacy, rustHost } = await setup(original, native);
    expect(rustHost.querySelector('[data-finder-submit]')).toBeNull();
    compareText(legacy, rustHost, '.finder p');
    compareText(legacy, rustHost, '[data-finder-free]');
  });
});
