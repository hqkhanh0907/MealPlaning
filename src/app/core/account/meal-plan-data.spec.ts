import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from './account-session';
import { MEAL_LOG_PORT } from './meal-log-data';
import { Database } from '../services/database/database';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { PlannedDishRepository } from '../repositories/planned-dish.repository';

describe('Android meal planning', () => {
  const actor = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const active = signal(actor);
  const generation = signal('one');
  const day = {
    id: 'day-a',
    date: '2026-11-28',
    target_calories: 0,
    target_protein: 0,
    created_at: 'time',
    updated_at: null,
  };
  const dish = {
    id: 'planned-a',
    meal_slot_id: 'lunch-a',
    dish_id: 'dish',
    servings: 1.5,
    sort_order: 2,
    is_completed: 0,
    completed_at: null,
    calories: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    created_at: 'time',
  };
  const apply = jasmine.createSpy('MealPlanMeals.apply');
  const binding = jasmine.createSpy('MealPlanMeals.binding');
  let days: DayPlanRepository, dishes: PlannedDishRepository;
  const db = {
    hasActiveTransaction: false,
    getOne: jasmine.createSpy('SQL getOne'),
    execute: jasmine.createSpy('SQL execute'),
    withTransaction: <T>(write: () => Promise<T>) => write(),
  };
  const receipt = (value: unknown) => ({
    ownerId: active().id,
    generation: generation(),
    reason: '',
    value,
  });
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    apply.calls.reset();
    binding.calls.reset();
    binding.and.callFake(async () => receipt(null));
    generation.set('one');
    active.set(actor);
    db.hasActiveTransaction = false;
    db.getOne.calls.reset();
    db.getOne.and.stub();
    db.execute.calls.reset();
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: db },
        {
          provide: AccountSession,
          useValue: {
            current: active,
            dataBinding: () => JSON.stringify([active().id, generation()]),
            nativeGeneration: generation,
          },
        },
        { provide: MEAL_LOG_PORT, useValue: { binding, apply } },
      ],
    });
    days = TestBed.inject(DayPlanRepository);
    dishes = TestBed.inject(PlannedDishRepository);
  });
  it('prepares one day per generation and preserves two separate commits when adding by date', async () => {
    apply.and.callFake(async ({ command }) =>
      receipt(command.op === 'getOrCreateDay' ? day : dish),
    );
    const first = days.getOrCreateForDate(day.date),
      second = days.getOrCreateForDate(day.date);
    expect(first).toBe(second);
    expect(await first).toEqual(day);
    expect(await dishes.addToDateMealType(day.date, 'lunch', 'dish', 1.5)).toEqual(
      jasmine.objectContaining({ id: dish.id }),
    );
    expect(await dishes.addToSlot('lunch-a', 'dish', 1.5)).toEqual(
      jasmine.objectContaining({ id: dish.id }),
    );
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'getOrCreateDay', date: day.date },
      { op: 'getOrCreateDay', date: day.date },
      { op: 'addToDayMeal', dayId: day.id, mealType: 'lunch', dishId: 'dish', servings: 1.5 },
      { op: 'addToSlot', slotId: 'lunch-a', dishId: 'dish', servings: 1.5 },
    ]);
    expect(db.getOne).not.toHaveBeenCalled();
  });
  it('does not send the slot command when sign-in changes during day creation', async () => {
    apply.and.callFake(async () => {
      const oldReceipt = receipt(day);
      generation.set('two');
      return oldReceipt;
    });
    await expectAsync(dishes.addToDateMealType(day.date, 'lunch', 'dish', 1)).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply).toHaveBeenCalledTimes(1);
    expect(db.execute).not.toHaveBeenCalled();
  });

  for (const change of ['owner', 'generation']) {
    it('keeps concurrent day creation separate after a change of ' + change, async () => {
      let release!: () => void;
      let started!: () => void;
      const inNative = new Promise<void>((resolve) => (started = resolve));
      const waiting = new Promise<void>((resolve) => (release = resolve));
      let firstCall = true;
      apply.and.callFake(async () => {
        const old = firstCall;
        firstCall = false;
        const result = receipt(old ? day : { ...day, id: 'new-day' });
        if (old) {
          started();
          await waiting;
        }
        return result;
      });
      const old = days.getOrCreateForDate(day.date);
      await inNative;
      if (change === 'owner') active.set({ ...actor, id: 'bbbbbbbbbbbbbbb' });
      else generation.set('two');
      const next = days.getOrCreateForDate(day.date);
      expect(next).not.toBe(old);
      expect((await next).id).toBe('new-day');
      release();
      await expectAsync(old).toBeRejectedWithError(/account changed/i);
      expect(apply).toHaveBeenCalledTimes(2);
    });
  }

  it('stops a copied meal when a source read on the enclosing SQLite connection changes session', async () => {
    db.hasActiveTransaction = true;
    db.getOne.and.callFake(async () => {
      active.set({ ...actor, id: 'bbbbbbbbbbbbbbb' });
      return dish;
    });
    await expectAsync(dishes.copyToDate(dish.id, day.date, 'lunch')).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops before preparing another account’s day when the native source read changes session', async () => {
    apply.and.callFake(async () => {
      const source = receipt(dish);
      active.set({ ...actor, id: 'bbbbbbbbbbbbbbb' });
      return source;
    });
    await expectAsync(dishes.copyToDate(dish.id, day.date, 'lunch')).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'getCopySource', id: dish.id },
    ]);
    expect(db.getOne).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('stops after a committed day if a new sign-in takes over before append', async () => {
    spyOn(days, 'getOrCreateForDate').and.callFake(async () => {
      generation.set('two');
      return day;
    });
    await expectAsync(dishes.addToDateMealType(day.date, 'lunch', 'dish', 1)).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it('reads the slot and appends with the enclosing SQLite writer', async () => {
    db.hasActiveTransaction = true;
    db.getOne.and.callFake(async (sql: string) => {
      if (sql.includes('FROM day_plan')) return day;
      if (sql.includes('FROM meal_slot')) return { id: dish.meal_slot_id };
      if (sql.includes('MAX(')) return { max_sort: 1 };
      return dish;
    });
    expect((await dishes.addToDateMealType(day.date, 'lunch', 'dish', 1.5)).id).toBe(dish.id);
    expect(apply).not.toHaveBeenCalled();
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty row or ambiguous native failure without repeating the append in SQLite', async () => {
    apply.and.resolveTo(receipt(null));
    await expectAsync(dishes.addToSlot('slot', 'dish', 1)).toBeRejectedWithError(/invalid row/i);
    apply.and.rejectWith({ code: 'meals_data_error' });
    await expectAsync(dishes.addToSlot('slot', 'dish', 1)).toBeRejected();
    expect(db.getOne).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('never repeats an append when confirmation fails after the native write', async () => {
    binding.and.callFake(async () => {
      if (binding.calls.count() > 1) throw { code: 'meals_native_unavailable' };
      return receipt(null);
    });
    apply.and.resolveTo(receipt(dish));
    await expectAsync(dishes.addToSlot('slot', 'dish', 1)).toBeRejected();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.getOne).not.toHaveBeenCalled();
  });

  it('uses the SQLite writer when the plugin rejects an operation before dispatch', async () => {
    apply.and.rejectWith({ code: 'meals_native_unavailable' });
    db.getOne.and.resolveTo(day);
    expect(await days.getOrCreateForDate(day.date)).toEqual(day);
    expect(binding).toHaveBeenCalledTimes(2);
    expect(db.getOne).toHaveBeenCalledTimes(1);
  });
});
