import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { loadLeptosModule } from '../leptos-module';
import type { DayPlanWithSlots } from '../models/meal-plan.types';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { PlannedDishRepository } from '../repositories/planned-dish.repository';
import { CalendarStore } from './calendar.store';
import { DishStore } from './dish.store';
import { IngredientStore } from './ingredient.store';
import { LocalDay } from './local-day';
import { ProfileStore } from './profile.store';

describe('calendar day and week hydration on Android', () => {
  const date = '2026-11-23';
  const binding = signal('an#one');
  const readers = {
    findByDate: jasmine.createSpy('read day'),
    findByDateRange: jasmine.createSpy('read week'),
    getOrCreateForDate: jasmine.createSpy('create'),
  };
  const day = (id: string): DayPlanWithSlots => ({
    id,
    date,
    target_calories: 1234,
    target_protein: 0,
    created_at: date,
    updated_at: null,
    meal_slots: [],
  });
  let store: CalendarStore;
  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 100; i++) {
      TestBed.inject(ApplicationRef).tick();
      if (check()) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    throw Error('Calendar did not reach the expected state.');
  }
  beforeEach(async () => {
    const wasm = await loadLeptosModule();
    expect('hydrateAndroidCalendar' in wasm).toBeTrue();
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    binding.set('an#one');
    for (const spy of Object.values(readers)) {
      spy.calls.reset();
      spy.and.stub();
    }
    readers.findByDate.and.callFake(async () => day(binding()));
    readers.findByDateRange.and.callFake(async () => [day(binding())]);
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountSession, useValue: { dataBinding: binding } },
        { provide: DayPlanRepository, useValue: readers },
        { provide: PlannedDishRepository, useValue: {} },
        { provide: DishStore, useValue: { dishChanged: signal(0) } },
        { provide: IngredientStore, useValue: { nutritionRevision: signal(0) } },
        { provide: ProfileStore, useValue: { profile: signal({ target_calories: 1800 }) } },
      ],
    });
    TestBed.inject(LocalDay).iso.set(date);
    store = TestBed.inject(CalendarStore);
  });
  it('clears published results synchronously for a new owner or sign-in generation', async () => {
    store.setView('week');
    await until(() => store.dayPlan()?.id === 'an#one' && store.weekData()?.[0].targetCal === 1234);
    for (const next of ['an#two', 'binh#one']) {
      binding.set(next);
      expect(store.dayPlan()).toBeNull();
      expect(store.weekData()).toBeNull();
      await until(() => store.dayPlan()?.id === next && store.weekData()?.length === 7);
    }
  });
  it('does not create a missing day after the account changes during its first read', async () => {
    let release!: () => void;
    readers.findByDate.and.callFake(async () => {
      if (binding() === 'an#one')
        return new Promise<null>((resolve) => (release = () => resolve(null)));
      return day(binding());
    });
    await until(() => typeof release === 'function');
    binding.set('binh#one');
    await until(() => store.dayPlan()?.id === 'binh#one');
    release();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(readers.getOrCreateForDate).not.toHaveBeenCalled();
    expect(store.dayPlan()?.id).toBe('binh#one');
  });
});
