import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from './account-session';
import { MEAL_LOG_PORT } from './meal-log-data';
import { Database } from '../services/database/database';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { PlannedDishRepository } from '../repositories/planned-dish.repository';
import type { DeletedDishSnapshot } from '../models/meal-plan.types';

describe('planned meal edits on Android', () => {
  const owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const bound = { ownerId: owner.id, generation: 'one', reason: '' };
  const snapshot: DeletedDishSnapshot = {
    id: 'old',
    meal_slot_id: 'lunch',
    dish_id: 'dish',
    servings: 1.5,
    sort_order: 4,
    is_completed: 1,
    completed_at: '2026-11-28 10:05:00',
    created_at: '2026-11-28 10:00:00',
    calories: 100,
    protein: 10,
    carbs: 20,
    fat: 1,
    fiber: null,
  };
  const apply = jasmine.createSpy('apply');
  const binding = jasmine.createSpy('binding');
  let identity = owner;
  let generation = bound.generation;
  const db = {
    hasActiveTransaction: false,
    withTransaction: jasmine.createSpy('local transaction'),
  };
  let repo: PlannedDishRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    apply.calls.reset();
    binding.calls.reset();
    binding.and.resolveTo(bound);
    identity = owner;
    generation = bound.generation;
    db.withTransaction.calls.reset();
    db.hasActiveTransaction = false;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccountSession,
          useValue: {
            current: () => identity,
            dataBinding: () => JSON.stringify([identity.id, generation]),
            nativeGeneration: () => generation,
          },
        },
        { provide: Database, useValue: db },
        { provide: DayPlanRepository, useValue: {} },
        { provide: MEAL_LOG_PORT, useValue: { binding, apply } },
      ],
    });
    repo = TestBed.inject(PlannedDishRepository);
  });
  it('returns the full deletion snapshot, restores that row and moves the same ID', async () => {
    apply.and.returnValues(
      Promise.resolve({ ...bound, value: snapshot }),
      Promise.resolve({ ...bound, value: snapshot }),
      Promise.resolve({ ...bound, value: null }),
    );
    const deleted = await repo.delete(snapshot.id);
    expect(deleted).toEqual(snapshot);
    expect(await repo.restoreDeletedDish(snapshot)).toBe(snapshot);
    expect(await repo.moveToSlot(snapshot.id, 'dinner')).toBeUndefined();
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'deletePlannedDish', id: snapshot.id },
      { op: 'restorePlannedDish', snapshot },
      { op: 'movePlannedDish', id: snapshot.id, slotId: 'dinner' },
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('accepts a missing row for delete and rejects a receipt for the wrong restored row', async () => {
    apply.and.returnValues(
      Promise.resolve({ ...bound, value: null }),
      Promise.resolve({ ...bound, value: { ...snapshot, id: 'wrong' } }),
    );
    expect(await repo.delete('missing')).toBeNull();
    await expectAsync(repo.restoreDeletedDish(snapshot)).toBeRejectedWithError(/invalid row/i);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it('uses committed copy counts once when the device cannot confirm the session again', async () => {
    let readable = true;
    binding.and.callFake(async () => {
      if (!readable) throw Error('Binding reply lost.');
      return bound;
    });
    apply.and.callFake(async () => {
      readable = false;
      return { ...bound, value: { copiedCount: 14, daysAffected: 7 } };
    });
    expect(await repo.copyPreviousWeek('2026-01-06', '2026-01-05')).toEqual({
      copiedCount: 14,
      daysAffected: 7,
    });
    expect(apply.calls.count()).toBe(1);
    expect(binding.calls.count()).toBe(1);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it('rejects invalid counts and rejects a copy after a session change', async () => {
    apply.and.resolveTo({ ...bound, value: { copiedCount: 1, daysAffected: 8 } });
    await expectAsync(repo.copyPreviousWeek('2026-01-06', '2026-01-05')).toBeRejectedWithError(
      /invalid count/,
    );
    apply.and.callFake(async () => {
      generation = 'two';
      return { ...bound, value: 1 };
    });
    await expectAsync(repo.copyDayIntoEmpty('2026-01-05', '2026-01-06')).toBeRejectedWithError(
      /account changed/,
    );
    expect(apply.calls.count()).toBe(2);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it('restores the deleted snapshot once when binding reads keep failing after commit', async () => {
    let stored: DeletedDishSnapshot | null = snapshot;
    let readable = true;
    binding.and.callFake(async () => {
      if (!readable) throw Error('Device binding response lost.');
      return bound;
    });
    apply.and.callFake(async (request) => {
      expect(request.ownerId).toBe(bound.ownerId);
      expect(request.generation).toBe(bound.generation);
      readable = false;
      if (request.command.op === 'deletePlannedDish') {
        const value = stored;
        stored = null;
        return { ...bound, value };
      }
      expect(request.command.op).toBe('restorePlannedDish');
      expect(stored).toBeNull();
      stored = request.command.snapshot;
      return { ...bound, value: stored };
    });
    const deleted = await repo.delete(snapshot.id);
    expect(deleted).toEqual(snapshot);
    expect(stored).toBeNull();
    expect(await repo.restoreDeletedDish(deleted!)).toBe(deleted!);
    expect(stored).toEqual(snapshot);
    expect(apply.calls.count()).toBe(2);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it('withholds a snapshot when the vault changes and fences Undo to the original owner and generation', async () => {
    const next = { ...bound, generation: 'two' };
    apply.and.resolveTo({ ...bound, value: snapshot });
    let reads = 0;
    binding.and.callFake(async () => (++reads === 1 ? bound : next));
    await expectAsync(repo.delete(snapshot.id)).toBeRejectedWithError(/account changed/i);
    binding.and.resolveTo(bound);
    const deleted = (await repo.delete(snapshot.id))!;
    binding.and.resolveTo(next);
    await expectAsync(repo.restoreDeletedDish(deleted)).toBeRejectedWithError(/account changed/i);
    generation = next.generation;
    await expectAsync(repo.restoreDeletedDish(deleted)).toBeRejectedWithError(/account changed/i);
    identity = { id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' };
    binding.and.rejectWith(Error('Device unavailable.'));
    await expectAsync(repo.restoreDeletedDish(deleted)).toBeRejectedWithError(/account changed/i);
    expect(apply.calls.count()).toBe(2);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it('captures the vault generation for a local deletion and rejects a rotated session or logout before local Undo', async () => {
    db.hasActiveTransaction = true;
    db.withTransaction.and.resolveTo(snapshot);
    const deleted = (await repo.delete(snapshot.id))!;
    expect(binding).toHaveBeenCalledBefore(db.withTransaction);
    expect(deleted).toBe(snapshot);

    binding.and.resolveTo({ ...bound, generation: 'new-native-session' });
    await expectAsync(repo.restoreDeletedDish(deleted)).toBeRejectedWithError(/account changed/i);
    await expectAsync(repo.delete(snapshot.id)).toBeRejectedWithError(/account changed/i);
    binding.and.rejectWith(
      Object.assign(Error('Native login ended.'), { code: 'meals_session_required' }),
    );
    await expectAsync(repo.restoreDeletedDish(deleted)).toBeRejectedWithError(/login ended/i);
    expect(db.withTransaction.calls.count()).toBe(1);
    expect(apply).not.toHaveBeenCalled();

    binding.and.resolveTo(bound);
    expect(await repo.restoreDeletedDish(deleted)).toBe(deleted);
    expect(db.withTransaction.calls.count()).toBe(2);
    expect(apply).not.toHaveBeenCalled();
  });
});
