import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession, type AccountIdentity } from '../account/account-session';
import { ZERO_TOTALS } from '../models/nutrition';
import {
  CameraCapture,
  type PendingPhoto,
  type RecoverablePhoto,
} from '../services/camera/camera-capture';
import { DashboardStore } from './dashboard.store';
import { CalendarStore } from './calendar.store';
import { ProfileStore } from './profile.store';
import { NutritionStore } from './nutrition.store';
import { NetworkStore } from './network.store';
import { NutritionQuery } from '../services/nutrition/nutrition-query';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { UserProfileRepository } from '../repositories/user-profile.repository';
import { WorkoutRepository } from '../repositories/workout.repository';
import { PhotoMealRepository } from '../repositories/photo-meal.repository';
import { FoodImageAi, type FoodImageAnalysisResult } from '../services/ai/food-image-ai';
import { InsightAi } from '../services/ai/insight-ai';

const an = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' },
  binh = { id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' };
const meta: PendingPhoto = {
  captureId: 'synthetic-photo',
  ownerId: an.id,
  date: '2026-11-23',
  mealType: 'lunch',
  state: 'ready',
  requiresConfirmation: true,
};
const captured: RecoverablePhoto = {
  ...meta,
  image: { mimeType: 'image/jpeg', data: 'synthetic' },
};
const result: FoodImageAnalysisResult = {
  items: [
    {
      name: ' Bún ',
      estimatedGrams: 100,
      calories: 150,
      protein: 8,
      carbs: 12,
      fat: 4,
      fiber: 2,
      confidence: 'high',
      warning: null,
    },
  ],
  overallConfidence: 'high',
  imageQualityWarning: null,
};
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { resolve, reject, promise };
}
describe('Dashboard native photo ownership', () => {
  let owner = signal<AccountIdentity | null>(an),
    camera: jasmine.SpyObj<CameraCapture>,
    ai: jasmine.SpyObj<FoodImageAi>,
    repo: jasmine.SpyObj<PhotoMealRepository>,
    store: DashboardStore;
  let version = signal(0),
    tick = signal(0);
  let generation = signal('first-login');
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    owner = signal<AccountIdentity | null>(an);
    version = signal(0);
    generation = signal('first-login');
    tick = signal(0);
    camera = jasmine.createSpyObj<CameraCapture>(
      'CameraCapture',
      ['captureForMeal', 'pending', 'read', 'save', 'discard'],
      { nativeRecovery: true, restoreVersion: version },
    );
    ai = jasmine.createSpyObj<FoodImageAi>('FoodImageAi', ['analyzeMealPhoto']);
    ai.analyzeMealPhoto.and.resolveTo(result);
    repo = jasmine.createSpyObj<PhotoMealRepository>('PhotoMealRepository', ['save']);
    camera.pending.and.callFake(async (id) => (id === an.id ? [meta] : []));
    camera.read.and.resolveTo(captured);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccountSession,
          useValue: {
            current: owner,
            dataBinding: () => owner() && JSON.stringify([owner()!.id, generation()]),
          },
        },
        { provide: CameraCapture, useValue: camera },
        { provide: FoodImageAi, useValue: ai },
        { provide: PhotoMealRepository, useValue: repo },
        { provide: CalendarStore, useValue: { invalidationTick: tick } },
        { provide: ProfileStore, useValue: { profile: signal(null) } },
        { provide: NutritionStore, useValue: { targets: signal(ZERO_TOTALS) } },
        { provide: NetworkStore, useValue: { online: signal(true) } },
        ...[
          DayPlanRepository,
          UserProfileRepository,
          NutritionQuery,
          InsightAi,
          WorkoutRepository,
        ].map((provide) => ({ provide, useValue: {} })),
      ],
    });
    store = TestBed.inject(DashboardStore);
    spyOn(store, 'refresh').and.resolveTo();
  });
  it('keeps an edited portion across a rename and drops it after reauthentication', async () => {
    await store.refreshPendingPhotos();
    await store.resumePhoto(meta.captureId);
    store.setPhotoGrams(0, 75);
    owner.set({ ...an, name: 'An mới' });
    expect(store.photoDraft()?.portions[0].grams).toBe(75);
    generation.set('new-login');
    expect(store.photoDraft()).toBeNull();
  });
  it('handles restored events as metadata updates and never analyzes an unfinished capture', async () => {
    let items: readonly PendingPhoto[] = [];
    camera.pending.and.callFake(async (id) => (id === an.id ? items : []));
    TestBed.tick();
    await Promise.resolve();
    const waiting: PendingPhoto = { ...meta, state: 'waiting' };
    items = [waiting];
    version.update((value) => value + 1);
    TestBed.tick();
    await Promise.resolve();
    expect(store.photoRecovery()).toEqual([waiting]);
    expect(await store.resumePhoto(waiting.captureId)).toBeFalse();
    expect(camera.read).not.toHaveBeenCalled();
    expect(ai.analyzeMealPhoto).not.toHaveBeenCalled();
    camera.discard.and.callFake(async () => {
      items = [];
    });
    await store.discardPendingPhoto(waiting.captureId);
    expect(camera.discard).toHaveBeenCalledOnceWith(an.id, waiting.captureId);
    expect(store.photoRecovery()).toEqual([]);
    owner.set(null);
    version.update((value) => value + 1);
    TestBed.tick();
    await Promise.resolve();
    expect(camera.pending.calls.allArgs().every(([id]) => id === an.id)).toBeTrue();
  });
  it('keeps the native operation ID and original meal context in ordinary capture and ignores a second save', async () => {
    camera.captureForMeal.and.callFake(async (ctx) => ({
      ...ctx,
      captureId: 'normal-capture',
      state: 'ready',
      requiresConfirmation: false,
      image: captured.image,
    }));
    const analysis = await store.analyzeMealPhoto();
    expect(analysis).toBe(result);
    const context = camera.captureForMeal.calls.mostRecent().args[0];
    expect(context.ownerId).toBe(an.id);
    expect(context.date).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(store.photoDraft()?.date).toBe(context.date);
    expect(store.photoDraft()?.mealType).toBe(context.mealType);
    expect(ai.analyzeMealPhoto).toHaveBeenCalledOnceWith(captured.image, 'bữa ăn hôm nay');
    const write = deferred<void>();
    camera.save.and.returnValue(write.promise);
    const first = store.savePhoto();
    expect(await store.savePhoto()).toBeFalse();
    write.resolve();
    expect(await first).toBeTrue();
    expect(camera.save).toHaveBeenCalledTimes(1);
    expect(camera.save.calls.first().args.slice(0, 3)).toEqual([
      an.id,
      'normal-capture',
      context.mealType,
    ]);
    expect(camera.save.calls.first().args[4]).toBeFalse();
    expect(repo.save).not.toHaveBeenCalled();
    expect(tick()).toBe(1);
  });
  it('lists metadata only and requires the returned owner to explicitly resume, retry and save', async () => {
    await store.refreshPendingPhotos();
    expect(store.photoRecovery().map((i) => i.captureId)).toEqual([meta.captureId]);
    expect(camera.read).not.toHaveBeenCalled();
    expect(ai.analyzeMealPhoto).not.toHaveBeenCalled();
    owner.set(binh);
    expect(store.photoRecovery()).toEqual([]);
    await store.refreshPendingPhotos();
    await store.resumePhoto(meta.captureId);
    expect(camera.read).not.toHaveBeenCalled();
    owner.set({ ...an });
    await store.refreshPendingPhotos();
    await store.resumePhoto(meta.captureId);
    expect(camera.read).toHaveBeenCalledOnceWith(an.id, meta.captureId, true);
    expect(store.photoDraft()?.date).toBe(meta.date);
    expect(store.photoDraft()?.mealType).toBe('lunch');
    store.discardPhoto();
    expect(camera.discard).not.toHaveBeenCalled();
    await store.refreshPendingPhotos();
    await store.resumePhoto(meta.captureId);
    store.setPhotoMealType('dinner');
    store.setPhotoGrams(0, 125);
    camera.save.and.rejectWith(new Error('storage'));
    await expectAsync(store.savePhoto()).toBeRejected();
    expect(store.photoDraft()?.portions[0].grams).toBe(125);
    camera.save.and.resolveTo();
    expect(await store.savePhoto()).toBeTrue();
    expect(tick()).toBe(1);
    expect(repo.save).not.toHaveBeenCalled();
    expect(camera.save.calls.mostRecent().args).toEqual([
      an.id,
      meta.captureId,
      'dinner',
      [{ item: { ...result.items[0], name: 'Bún' }, grams: 125 }],
      false,
    ]);
  });
  it('drops both late image data and late AI failures without showing notes to the new owner', async () => {
    const picker = deferred<RecoverablePhoto>();
    camera.captureForMeal.and.returnValue(picker.promise);
    const pending = store.analyzeMealPhoto();
    owner.set(binh);
    expect(store.foodImageLoading()).toBeFalse();
    expect(store.photoDraft()).toBeNull();
    picker.resolve(captured);
    await expectAsync(pending).toBeRejected();
    expect(ai.analyzeMealPhoto).not.toHaveBeenCalled();
    owner.set({ ...an });
    await store.refreshPendingPhotos();
    const response = deferred<FoodImageAnalysisResult>();
    ai.analyzeMealPhoto.and.returnValue(response.promise);
    const analysis = store.resumePhoto(meta.captureId);
    await Promise.resolve();
    owner.set(binh);
    response.reject(Error('An-only diagnostic'));
    await expectAsync(analysis).toBeRejected();
    expect(store.photoDraft()).toBeNull();
    expect(store.photoRecovery()).toEqual([]);
    expect(store.foodImageLoading()).toBeFalse();
  });
  it('does not publish stale metadata, discard a foreign capture, or report a late save to another account', async () => {
    const listing = deferred<readonly PendingPhoto[]>();
    camera.pending.and.returnValue(listing.promise);
    const loading = store.refreshPendingPhotos();
    owner.set(binh);
    listing.resolve([meta]);
    await loading;
    expect(store.photoRecovery()).toEqual([]);
    await store.discardPendingPhoto(meta.captureId);
    expect(camera.discard).not.toHaveBeenCalled();
    owner.set({ ...an });
    camera.pending.and.resolveTo([meta]);
    await store.refreshPendingPhotos();
    await store.resumePhoto(meta.captureId);
    const saving = deferred<void>();
    camera.save.and.returnValue(saving.promise);
    const confirmed = store.savePhoto();
    owner.set(binh);
    expect(store.photoDraft()).toBeNull();
    saving.resolve();
    expect(await confirmed).toBeFalse();
    expect(tick()).toBe(0);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
