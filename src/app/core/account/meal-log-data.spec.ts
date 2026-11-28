import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { PlannedDishRepository } from '../repositories/planned-dish.repository';
import { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { MEAL_LOG_PORT, type MealLogCommand } from './meal-log-data';
import type { DataPort } from './bound-data';

describe('logged meals on Android', () => {
  const identity = { id: 'aaaaaaaaaaaaaaa', name: 'An', username: 'an' };
  const bound = { ownerId: identity.id, generation: 'one', reason: '' };
  const binding = jasmine.createSpy<DataPort<MealLogCommand>['binding']>('binding');
  const apply = jasmine.createSpy<DataPort<MealLogCommand>['apply']>('apply');
  const local = {
    hasActiveTransaction: false,
    execute: jasmine.createSpy('execute'),
    withTransaction: <T>(fn: () => Promise<T>) => fn(),
  };
  let repo: PlannedDishRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    local.hasActiveTransaction = false;
    local.execute.calls.reset();
    binding.calls.reset();
    apply.calls.reset();
    binding.and.resolveTo(bound);
    apply.and.resolveTo({ ...bound, value: null });
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: local },
        { provide: DayPlanRepository, useValue: {} },
        {
          provide: AccountSession,
          useValue: {
            current: () => identity,
            dataBinding: () => bound.generation,
            nativeGeneration: () => bound.generation,
          },
        },
        { provide: MEAL_LOG_PORT, useValue: { binding, apply } },
      ],
    });
    repo = TestBed.inject(PlannedDishRepository);
  });
  it('sends consumed status and fractional servings through the current native account', async () => {
    expect(await repo.markCompleted('planned')).toBeUndefined();
    expect(await repo.editServings('planned', 1.5)).toBeUndefined();
    expect(await repo.unmarkCompleted('planned')).toBeUndefined();
    expect(apply.calls.allArgs().map(([value]) => value.command)).toEqual([
      { op: 'markCompleted', id: 'planned' },
      { op: 'editServings', id: 'planned', servings: 1.5 },
      { op: 'unmarkCompleted', id: 'planned' },
    ]);
    expect(local.execute).not.toHaveBeenCalled();
  });
  it('accepts a verified empty commit receipt without a second bridge call', async () => {
    let reads = 0;
    binding.and.callFake(async () => {
      if (++reads > 1) throw Error('Bridge no longer available');
      return bound;
    });
    await repo.editServings('planned', 2);
    expect(binding).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(local.execute).not.toHaveBeenCalled();
  });
  it('keeps the operation on the existing writer when an enclosing photo transaction is active', async () => {
    local.hasActiveTransaction = true;
    await repo.unmarkCompleted('planned');
    expect(local.execute).toHaveBeenCalledTimes(1);
    expect(binding).not.toHaveBeenCalled();
  });
  it('rejects an older sign-in and does not repeat a write after an unknown native result', async () => {
    binding.and.resolveTo({ ...bound, generation: 'another' });
    await expectAsync(repo.markCompleted('planned')).toBeRejectedWithError(/account changed/i);
    expect(apply).not.toHaveBeenCalled();
    binding.and.resolveTo(bound);
    apply.and.rejectWith({ code: 'meals_data_error' });
    await expectAsync(repo.unmarkCompleted('planned')).toBeRejected();
    expect(local.execute).not.toHaveBeenCalled();
  });
});
