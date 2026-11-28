import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from './account-session';
import { WORKOUT_PORT } from './workout-data';
import { WorkoutRepository } from '../repositories/workout.repository';
import { ExercisePlaceRepository } from '../repositories/exercise-place.repository';
import { Database } from '../services/database/database';
import type { WorkoutSessionDetail } from '../models/fitness.types';

describe('Android workout creation through WorkoutRepository', () => {
  const actor = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' },
    bound = { ownerId: actor.id, generation: 'generation-1', reason: '' };
  const date = new Date(2026, 10, 29, 3, 4, 5, 123);
  const detail = {
    id: 'new-session',
    mode: 'free',
    exercises: [],
  } as unknown as WorkoutSessionDetail;
  let current = actor;
  let generation = bound.generation;
  const db = {
    hasActiveTransaction: false,
    withTransaction: jasmine.createSpy('local transaction'),
    getOne: jasmine.createSpy('local get'),
  };
  const binding = jasmine.createSpy('binding'),
    apply = jasmine.createSpy('apply');
  let repo: WorkoutRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    current = actor;
    generation = bound.generation;
    db.hasActiveTransaction = false;
    db.withTransaction.calls.reset();
    db.withTransaction.and.rejectWith(Error('Unexpected local write'));
    binding.calls.reset();
    binding.and.resolveTo(bound);
    apply.calls.reset();
    apply.and.callFake(async (opts) => ({
      ...bound,
      value: opts.command.op === 'getSession' ? detail : 'new-session',
    }));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccountSession,
          useValue: {
            current: () => current,
            nativeGeneration: () => generation,
            dataBinding: () => JSON.stringify([current.id, generation]),
          },
        },
        { provide: Database, useValue: db },
        { provide: ExercisePlaceRepository, useValue: {} },
        { provide: WORKOUT_PORT, useValue: { binding, apply } },
      ],
    });
    repo = TestBed.inject(WorkoutRepository);
  });
  it('commits the returned ID before the separate owner-bound session read', async () => {
    expect(await repo.startGuidedSession('day', date, 'gym')).toEqual(detail);
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      {
        op: 'startGuidedSession',
        dayId: 'day',
        date: '2026-11-29',
        now: date.toISOString(),
        placeId: 'gym',
      },
      { op: 'getSession', sessionId: 'new-session' },
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('propagates a failed post-commit read without another native or local start', async () => {
    apply.and.callFake(async (opts) => {
      if (opts.command.op === 'getSession') throw Error('read unavailable');
      return { ...bound, value: 'new-session' };
    });
    await expectAsync(repo.startFreeSession(date)).toBeRejectedWithError('read unavailable');
    expect(apply.calls.allArgs().map(([r]) => r.command.op)).toEqual([
      'startFreeSession',
      'getSession',
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('rejects empty composition before accessing storage and preserves optional preview shape', async () => {
    await expectAsync(repo.startComposedSession([], null, date)).toBeRejectedWithError(
      /ít nhất một bài/,
    );
    expect(binding).not.toHaveBeenCalled();
    apply.and.resolveTo({
      ...bound,
      value: { placeId: null, placeName: null, equipment: null, movements: [] },
    });
    const view = await repo.previewMovements([], null);
    expect(Object.hasOwn(view, 'prescriptionSnapshot')).toBeTrue();
    expect(view.prescriptionSnapshot).toBeUndefined();
    expect(apply.calls.mostRecent().args[0].command).toEqual({
      op: 'previewMovements',
      sources: [],
      placeId: null,
    });
  });
  it('does not read the new account after reauthentication while a start is pending', async () => {
    apply.and.callFake(async () => {
      current = { ...actor, name: 'Đã đăng nhập lại' };
      generation = 'generation-2';
      return { ...bound, value: 'new-session' };
    });
    await expectAsync(repo.startFreeSession(date)).toBeRejectedWithError(/account changed/i);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('keeps a committed start across a display name edit in the same account generation', async () => {
    apply.and.callFake(async (opts) => {
      if (opts.command.op === 'getSession') return { ...bound, value: detail };
      current = { ...actor, name: 'Tên hiển thị mới' };
      return { ...bound, value: detail.id };
    });
    expect(await repo.startFreeSession(date)).toEqual(detail);
    expect(apply.calls.allArgs().map(([r]) => r.command.op)).toEqual([
      'startFreeSession',
      'getSession',
    ]);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });
  it('keeps an outer transaction on its existing connection', async () => {
    db.hasActiveTransaction = true;
    db.withTransaction.and.callFake((work) => work());
    db.getOne.and.resolveTo({ id: 'active' });
    const read = spyOn(repo, 'getSession').and.resolveTo(detail);
    expect(await repo.replaySession('source', null, date)).toEqual(detail);
    expect(read).toHaveBeenCalledOnceWith('active');
    expect(apply).not.toHaveBeenCalled();
    expect(binding).not.toHaveBeenCalled();
  });
  it('refuses a new generation before starting and falls back when the native capability is absent', async () => {
    binding.and.resolveTo({ ...bound, generation: 'other-login' });
    await expectAsync(repo.startFreeSession(date)).toBeRejectedWithError(/account changed/i);
    expect(db.withTransaction).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    binding.and.rejectWith(
      Object.assign(Error('Older installation'), { code: 'workout_native_unavailable' }),
    );
    db.withTransaction.and.callFake((work) => work());
    db.getOne.and.resolveTo({ id: 'old' });
    const get = spyOn(repo, 'getSession').and.resolveTo(detail);
    expect(await repo.startFreeSession(date)).toEqual(detail);
    expect(get).toHaveBeenCalledOnceWith('old');
    expect(db.withTransaction).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });
});
