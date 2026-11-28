import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { dashboardTransport } from '../account/dashboard-refresh';
import type { NativeDashboardSummary } from '../account/dashboard-read';
import { ZERO_TOTALS } from '../models/nutrition';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { PhotoMealRepository } from '../repositories/photo-meal.repository';
import { UserProfileRepository } from '../repositories/user-profile.repository';
import { WorkoutRepository } from '../repositories/workout.repository';
import { FoodImageAi } from '../services/ai/food-image-ai';
import { InsightAi } from '../services/ai/insight-ai';
import { CameraCapture } from '../services/camera/camera-capture';
import { NutritionQuery } from '../services/nutrition/nutrition-query';
import { CalendarStore } from './calendar.store';
import { DashboardStore } from './dashboard.store';
import { NetworkStore } from './network.store';
import { NutritionStore } from './nutrition.store';
import { ProfileStore } from './profile.store';
const owner = 'aaaaaaaaaaaaaaa';
const first = '2026-11-28',
  second = '2026-11-29';
const date = (iso: string): Date => new Date(iso + 'T08:00:00');
function snapshot(day: string, calories: number): NativeDashboardSummary {
  return {
    ownerId: owner,
    date: day,
    totals: { ...ZERO_TOTALS, calories },
    loggedTotals: { ...ZERO_TOTALS, calories: calories / 2 },
    weight: { currentKg: 70, source: 'weight_log', date: day, deltaKg: 0, negativeZeroDelta: true },
    pendingMeal: null,
    streakDays: 3,
    workout: {
      currentWeekVolume: 150,
      previousWeekVolume: 25,
      workoutStreakWeeks: 3,
      weeklyAvgWeightKg: null,
      weightSource: null,
      volumeByMuscle: [],
      strength: [],
    },
    lastSession: { date: day, total_volume: 150.125 },
  };
}
describe('Android dashboard repository on its normal refresh entry', () => {
  let store: DashboardStore;
  let coordinator: jasmine.Spy<typeof dashboardTransport.refresh>;
  let native: jasmine.Spy<typeof dashboardTransport.read>;
  let ai: jasmine.Spy<InsightAi['generateDailyInsight']>;
  let daily: jasmine.Spy<NutritionQuery['dailyTotals']>;
  let bound = signal('first');
  let identity = signal({ id: owner, name: 'An', username: 'an' });
  beforeEach(async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    bound = signal('first');
    coordinator = spyOn(dashboardTransport, 'refresh').and.callThrough();
    identity = signal({ id: owner, name: 'An', username: 'an' });
    ai = jasmine.createSpy('generateDailyInsight');
    daily = jasmine.createSpy('dailyTotals').and.resolveTo({ ...ZERO_TOTALS, calories: 101 });
    native = spyOn(dashboardTransport, 'read').and.callFake(async ({ date }) => snapshot(date, 60));
    const progress = snapshot(first, 1).workout;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccountSession,
          useValue: {
            current: identity,
            dataBinding: () => JSON.stringify([identity().id, bound()]),
          },
        },
        {
          provide: NutritionQuery,
          useValue: { dailyTotals: daily, loggedTotalsForDates: async () => [] },
        },
        {
          provide: WorkoutRepository,
          useValue: { progressSummary: async () => progress, recentSessions: async () => [] },
        },
        { provide: DayPlanRepository, useValue: { findByDate: async () => null } },
        { provide: UserProfileRepository, useValue: { getLatestWeightLog: async () => null } },
        { provide: CameraCapture, useValue: { nativeRecovery: false } },
        { provide: CalendarStore, useValue: { invalidationTick: signal(0) } },
        { provide: NutritionStore, useValue: { targets: signal(ZERO_TOTALS) } },
        { provide: ProfileStore, useValue: { profile: signal(null) } },
        { provide: NetworkStore, useValue: { online: signal(true) } },
        {
          provide: InsightAi,
          useValue: {
            generateDailyInsight: (...args: Parameters<InsightAi['generateDailyInsight']>) =>
              ai(...args),
          },
        },
        ...[PhotoMealRepository, FoodImageAi].map((provide) => ({
          provide,
          useValue: {},
        })),
      ],
    });
    store = TestBed.inject(DashboardStore);
    TestBed.flushEffects();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await store.refresh(date(first));
    native.calls.reset();
    daily.calls.reset();
  });
  it('publishes both calorie series, signed zero and the formatted workout, then preserves them on failure', async () => {
    native.and.resolveTo(snapshot(first, 207));
    await store.refresh(date(first));
    await expectAsync(coordinator.calls.mostRecent().returnValue).toBeResolvedTo(true);
    expect(store.totals().calories).toBe(207);
    expect(store.loggedTotals().calories).toBe(103.5);
    expect(Object.is(store.weightSummary().deltaKg, -0)).toBeTrue();
    expect(store.workoutSummary().lastSessionLabel).toContain('150,13 kg');
    native.and.rejectWith({ code: 'dashboard_database_unavailable' });
    await store.refresh(date(first));
    expect(store.refreshFailed()).toBeTrue();
    expect(store.loading()).toBeFalse();
    expect(store.totals().calories).toBe(207);
    expect(daily).not.toHaveBeenCalled();
    native.and.rejectWith({ code: 'UNIMPLEMENTED' });
    await store.refresh(date(first));
    expect(store.refreshFailed()).toBeFalse();
    expect(store.totals().calories).toBe(101);
    expect(daily).toHaveBeenCalledOnceWith(first);
  });
  it('immediately hides the previous metrics on reauthentication and another owner, before another read', async () => {
    for (const next of ['generation', 'owner']) {
      native.and.resolveTo(snapshot(first, 207));
      await store.refresh(date(first));
      expect(store.totals().calories).toBe(207);
      if (next === 'generation') bound.set('re-authenticated');
      else identity.set({ id: 'bbbbbbbbbbbbbbb', name: 'Bình', username: 'binh' });
      expect(store.totals().calories).toBe(0);
      expect(store.loggedTotals().calories).toBe(0);
      expect(store.weightSummary().currentKg).toBeNull();
      expect(store.nutritionStreakDays()).toBeNull();
      expect(store.workoutSummary().currentWeekVolume).toBe(0);
      expect(store.pendingMeal()).toBeNull();
      expect(store.loading()).toBeTrue();
      expect(store.refreshFailed()).toBeFalse();
    }
  });
  it('expires another owner’s insight despite identical inputs and drops an AI response from the prior login', async () => {
    const answer = {
      tone: 'success' as const,
      title: 'Nhận xét của An',
      body: 'Kiểm thử',
      action: 'Ghi bữa',
    };
    ai.and.resolveTo(answer);
    native.and.callFake(async ({ date }) => ({ ...snapshot(date, 207), ownerId: identity().id }));
    await store.refresh(date(first));
    await store.generateDailyAiInsight();
    expect(store.dailyAiInsight()).toEqual(answer);
    identity.set({ id: 'bbbbbbbbbbbbbbb', name: 'Bình', username: 'binh' });
    expect(store.dailyAiInsight()).toBeNull();
    await store.refresh(date(first));
    expect(store.dailyAiInsight()).toBeNull();
    let end!: (v: typeof answer) => void;
    ai.and.callFake(
      () =>
        new Promise((r) => {
          end = r;
        }),
    );
    const previous = store.generateDailyAiInsight();
    expect(store.dailyAiLoading()).toBeTrue();
    bound.set('second-login');
    expect(store.dailyAiLoading()).toBeFalse();
    await store.refresh(date(first));
    end(answer);
    expect(await previous).toBeNull();
    expect(store.dailyAiInsight()).toBeNull();
  });
  it('ignores yesterday after tomorrow completes, and reauthentication before the old result arrives', async () => {
    let release!: (v: NativeDashboardSummary) => void, started!: () => void;
    let entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    native.and.callFake(async ({ date }) => {
      if (date === second) return snapshot(second, 200);
      started();
      return new Promise<NativeDashboardSummary>((resolve) => {
        release = resolve;
      });
    });
    const late = store.refresh(date(first));
    await entered;
    await store.refresh(date(second));
    release(snapshot(first, 100));
    await late;
    expect(store.todayIso()).toBe(second);
    expect(store.totals().calories).toBe(200);
    entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const stale = store.refresh(date(first));
    await entered;
    bound.set('second');
    release(snapshot(first, 999));
    await stale;
    expect(store.totals().calories).toBe(0);
    native.and.resolveTo(snapshot(first, 56));
    await store.refresh(date(first));
    expect(store.totals().calories).toBe(56);
    expect(store.loading()).toBeFalse();
  });
});
