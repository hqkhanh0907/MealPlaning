import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import type { PhotoMealPortion } from '../models/photo-meal';
import type { MealType } from '../models/meal-plan.types';
import { AccountSession } from '../account/account-session';
import { CameraCapture, type CapturedImage } from '../services/camera/camera-capture';
import { FoodImageAi, type FoodImageAnalysisResult } from '../services/ai/food-image-ai';
import { InsightAi } from '../services/ai/insight-ai';
import { PhotoMealRepository } from '../repositories/photo-meal.repository';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { UserProfileRepository } from '../repositories/user-profile.repository';
import { WorkoutRepository } from '../repositories/workout.repository';
import { NutritionQuery } from '../services/nutrition/nutrition-query';
import { NetworkStore } from './network.store';
import { ProfileStore } from './profile.store';
import { CalendarStore } from './calendar.store';
import { NutritionStore } from './nutrition.store';
import { DashboardStore } from './dashboard.store';
import { ZERO_TOTALS } from '../models/nutrition';
import { loadLeptosModule } from '../leptos-module';
import type { PhotoDraftEditor } from '../account/dashboard-photo-draft';

function promiseControl<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
interface Trace {
  edited: unknown;
  locked: unknown;
  keptAfterFailure: unknown;
  payload: unknown;
  revision: number;
  original: unknown;
}
async function exercise(platform: 'android' | 'web'): Promise<Trace> {
  TestBed.resetTestingModule();
  const identity = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const current = signal(identity),
    generation = signal('one'),
    invalidationTick = signal(0),
    online = signal(true);
  const captured: CapturedImage = { data: 'only-synthetic', mimeType: 'image/jpeg' };
  const analysis: FoodImageAnalysisResult = {
    overallConfidence: 'medium',
    imageQualityWarning: 'thiếu sáng',
    items: [
      {
        name: ' Bún ',
        estimatedGrams: 105,
        calories: 76.01,
        protein: 6.45,
        carbs: 15,
        fat: 2,
        fiber: 1,
        confidence: 'high',
        warning: null,
      },
      {
        name: 'Đậu phụ',
        estimatedGrams: 80,
        calories: 40,
        protein: 4.2,
        carbs: 1,
        fat: 1,
        fiber: 0,
        confidence: 'low',
        warning: 'Cân lại',
      },
    ],
  };
  const hold = promiseControl<void>();
  const write = jasmine.createSpy('write').and.rejectWith(Error('disk full'));
  const repo = jasmine.createSpyObj<PhotoMealRepository>('photo repository', ['save']);
  repo.save.and.callFake(async (_date, meal, parts, id) => {
    await write(meal, parts, id);
    return void 0;
  });
  const camera = jasmine.createSpyObj<CameraCapture>(
    'camera',
    ['captureForMeal', 'captureMealPhoto', 'pending', 'save'],
    { nativeRecovery: platform === 'android', restoreVersion: signal(0) },
  );
  camera.pending.and.resolveTo([]);
  camera.captureMealPhoto.and.resolveTo(captured);
  camera.captureForMeal.and.callFake(async (c) => ({
    ...c,
    captureId: 'original-capture-id',
    state: 'ready',
    requiresConfirmation: false,
    image: captured,
  }));
  camera.save.and.callFake(async (_owner, id, meal, parts, confirm) => {
    expect(confirm).toBeFalse();
    await write(meal, parts, id);
  });
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AccountSession,
        useValue: { current, dataBinding: () => JSON.stringify([current().id, generation()]) },
      },
      { provide: CameraCapture, useValue: camera },
      { provide: PhotoMealRepository, useValue: repo },
      { provide: FoodImageAi, useValue: { analyzeMealPhoto: async () => analysis } },
      { provide: NetworkStore, useValue: { online } },
      { provide: CalendarStore, useValue: { invalidationTick } },
      { provide: NutritionStore, useValue: { targets: signal(ZERO_TOTALS) } },
      { provide: ProfileStore, useValue: { profile: signal(null) } },
      ...[
        InsightAi,
        DayPlanRepository,
        WorkoutRepository,
        UserProfileRepository,
        NutritionQuery,
      ].map((provide) => ({ provide, useValue: {} })),
    ],
  });
  const store = TestBed.inject(DashboardStore);
  spyOn(store, 'refresh').and.resolveTo();
  await store.analyzeMealPhoto();
  const first = store.photoDraft()!,
    summarize = (): unknown =>
      store.photoDraft()?.portions.map((p) => [p.item.name, p.grams, p.included]);
  store.setPhotoName(0, ' \uFEFF Bún 🍜  ');
  store.setPhotoGrams(0, 82.25);
  store.setPhotoIncluded(1, false);
  store.setPhotoGrams(1, NaN);
  store.setPhotoMealType('snack');
  const edited = summarize();
  expect(first.portions[0].item.name).toBe(' Bún ');
  expect(store.canSavePhoto()).toBeTrue();
  online.set(false);
  await expectAsync(store.savePhoto()).toBeRejectedWithError('disk full');
  const keptAfterFailure = summarize();
  write.and.returnValue(hold.promise);
  const pending = store.savePhoto();
  expect(await store.savePhoto()).toBeFalse();
  store.setPhotoName(0, 'wrong');
  store.setPhotoGrams(0, 150);
  store.setPhotoMealType('dinner');
  store.discardPhoto();
  const locked = summarize();
  const args = write.calls.mostRecent().args as [MealType, readonly PhotoMealPortion[], string];
  expect(args[2]).toBe(first.captureId);
  expect(write.calls.allArgs().every((call) => call[2] === first.captureId)).toBeTrue();
  expect(args[0]).toBe('snack');
  expect(store.photoDraft()!.date).toBe(first.date);
  hold.resolve();
  expect(await pending).toBeTrue();
  expect(store.photoDraft()).toBeNull();
  if (platform === 'android') {
    expect(repo.save).not.toHaveBeenCalled();
    expect(camera.save).toHaveBeenCalledTimes(2);
  } else {
    expect(camera.save).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledTimes(2);
  }
  return {
    edited,
    locked,
    keptAfterFailure,
    payload: args.slice(0, 2),
    revision: invalidationTick(),
    original: analysis,
  };
}
describe('Dashboard photo edits at the Angular store entry', () => {
  it('sends the same portions and review state through the TypeScript reference and the Android implementation', async () => {
    const module = await loadLeptosModule();
    const proto = (
      module as typeof module & { DashboardPhotoDraft: { prototype: PhotoDraftEditor } }
    ).DashboardPhotoDraft.prototype;
    const edits = spyOn(proto, 'edit').and.callThrough();
    const payloads = spyOn(proto, 'beginSave').and.callThrough();
    const getPlatform = spyOn(Capacitor, 'getPlatform').and.returnValue('web');
    const old = await exercise('web');
    expect(edits).not.toHaveBeenCalled();
    getPlatform.and.returnValue('android');
    const native = await exercise('android');
    expect(native).toEqual(old);
    expect(edits).toHaveBeenCalled();
    expect(payloads).toHaveBeenCalledTimes(2);
  });
});
