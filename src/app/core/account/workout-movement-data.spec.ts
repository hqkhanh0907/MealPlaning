import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from './account-session';
import { WORKOUT_PORT } from './workout-data';
import { WorkoutRepository } from '../repositories/workout.repository';
import { ExercisePlaceRepository } from '../repositories/exercise-place.repository';
import { Database } from '../services/database/database';

describe('WorkoutRepository native movements', () => {
  const actor = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const bound = { ownerId: actor.id, generation: 'first', reason: '' };
  let current: typeof actor | null = actor,
    generation = bound.generation;
  const binding = jasmine.createSpy('binding'),
    apply = jasmine.createSpy('apply');
  const db = {
    hasActiveTransaction: false,
    withTransaction: jasmine.createSpy('local write'),
    getOne: jasmine.createSpy('local read'),
  };
  let repo: WorkoutRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    current = actor;
    generation = bound.generation;
    db.hasActiveTransaction = false;
    db.withTransaction.calls.reset();
    db.withTransaction.and.throwError('unexpected local write');
    db.getOne.calls.reset();
    db.getOne.and.throwError('unexpected local read');
    binding.calls.reset();
    binding.and.resolveTo(bound);
    apply.calls.reset();
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: db },
        { provide: ExercisePlaceRepository, useValue: {} },
        { provide: WORKOUT_PORT, useValue: { binding, apply } },
        {
          provide: AccountSession,
          useValue: {
            current: () => current,
            dataBinding: () => current && JSON.stringify([current.id, generation]),
            nativeGeneration: () => generation,
          },
        },
      ],
    });
    repo = TestBed.inject(WorkoutRepository);
  });
  it('adds a movement and reads the same row after the write', async () => {
    apply.and.callFake(async (r) => ({
      ...bound,
      value: r.command.op === 'getWorkoutExercise' ? { id: 'new' } : 'new',
    }));
    expect((await repo.addExerciseToSession('workout', 'press', 0.5)).id).toBe('new');
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'addExerciseToSession', sessionId: 'workout', exerciseId: 'press', sortOrder: 0.5 },
      { op: 'getWorkoutExercise', id: 'new' },
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('leaves a committed replacement alone when its later session read fails', async () => {
    apply.and.callFake(async (r) => {
      if (r.command.op === 'getSession') throw Error('Read failed after commit');
      return { ...bound, value: 'session' };
    });
    await expectAsync(repo.replaceMovement('movement', 'press', true)).toBeRejectedWithError(
      'Read failed after commit',
    );
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'replaceMovement', id: 'movement', replacement: 'press', atPlace: true },
      { op: 'getSession', sessionId: 'session' },
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('rejects a concurrent reauthentication before exposing the exercise ID', async () => {
    apply.and.callFake(async () => {
      generation = 'second';
      return { ...bound, value: 'old-generation-move' };
    });
    await expectAsync(repo.addExerciseToSession('session', 'press')).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply).toHaveBeenCalledTimes(1);
    expect(db.getOne).not.toHaveBeenCalled();
  });
  it('allows a display name edit while the session generation stays valid', async () => {
    apply.and.callFake(async (r) => {
      current = { ...actor, name: 'Tên mới' };
      return { ...bound, value: r.command.op === 'getWorkoutExercise' ? { id: 'row' } : 'row' };
    });
    expect((await repo.addExerciseToSession('session', 'press')).id).toBe('row');
  });
  it('rejects a logout during hydration without sending a second mutation', async () => {
    apply.and.callFake(async (r) => {
      if (r.command.op === 'getSession') {
        current = null;
        return { ...bound, value: { id: 'session', exercises: [] } };
      }
      return { ...bound, value: 'session' };
    });
    await expectAsync(repo.replaceMovement('move', 'press', true)).toBeRejectedWithError(
      /account changed/i,
    );
    expect(apply.calls.allArgs().map(([r]) => r.command.op)).toEqual([
      'replaceMovement',
      'getSession',
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('skips an already queued mutation after the account changes', async () => {
    let deliver!: () => void;
    const ready = new Promise<void>((done) => (deliver = done));
    let resume!: () => void;
    const committed = new Promise<void>((done) => (resume = done));
    apply.and.callFake(async () => {
      deliver();
      await committed;
      return { ...bound, value: 'first' };
    });
    const first = repo.addExerciseToSession('session', 'press');
    const second = repo.addExerciseToSession('session', 'curl');
    const checkFirst = expectAsync(first).toBeRejectedWithError(/account changed/i);
    const checkSecond = expectAsync(second).toBeRejectedWithError(/account changed/i);
    await ready;
    current = { ...actor, id: 'bbbbbbbbbbbbbbb' };
    generation = 'new-owner';
    resume();
    await Promise.all([checkFirst, checkSecond]);
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it('keeps an existing outer transaction on the same connection', async () => {
    db.hasActiveTransaction = true;
    db.withTransaction.and.callFake((work) => work());
    db.getOne.and.resolveTo(null);
    await expectAsync(repo.addExerciseToSession('inactive', 'press')).toBeRejectedWithError(
      'Buổi tập này đã kết thúc.',
    );
    expect(binding).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });
  it('accepts a committed note once without a second binding read or a local rewrite', async () => {
    binding.and.returnValues(
      Promise.resolve(bound),
      Promise.resolve({ ...bound, generation: 'lost' }),
    );
    apply.and.callFake(async () => {
      db.hasActiveTransaction = true;
      return { ...bound, value: null };
    });
    expect(await repo.recordCompletionNote('move', '  Tốt 🎂 ')).toBeUndefined();
    expect(apply.calls.mostRecent().args[0].command).toEqual({
      op: 'recordCompletionNote',
      id: 'move',
      note: '  Tốt 🎂 ',
    });
    expect(binding).toHaveBeenCalledTimes(1);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('passes an invalid numeric increase distinctly from removing an increase', async () => {
    apply.and.callFake(async (r) => {
      if (r.command.kg === 'invalid') throw Error('Kiểm tra mức tăng và các hiệp đã ghi.');
      return { ...bound, value: null };
    });
    await expectAsync(repo.confirmNextLoad('move', Infinity)).toBeRejectedWithError(
      'Kiểm tra mức tăng và các hiệp đã ghi.',
    );
    expect(await repo.confirmNextLoad('move', null)).toBeUndefined();
    expect(apply.calls.allArgs().map(([r]) => r.command.kg)).toEqual(['invalid', null]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('reads a complete summary in one native request and rejects the prior login result', async () => {
    apply.and.resolveTo({ ...bound, value: { id: 'session', exercises: [] } });
    expect((await repo.completionSummary('session'))?.id).toBe('session');
    expect(apply.calls.mostRecent().args[0].command).toEqual({
      op: 'completionSummary',
      id: 'session',
    });
    apply.and.callFake(async () => {
      generation = 'new';
      return { ...bound, value: { id: 'old', exercises: [] } };
    });
    await expectAsync(repo.completionSummary('session')).toBeRejectedWithError(/account changed/i);
  });
});
