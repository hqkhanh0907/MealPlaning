import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { of } from 'rxjs';
import { AccountSession } from '../../account/account-session';
import { SEED_PORT, type FoodSeedCommand } from '../../account/seed-data';
import type { DataPort } from '../../account/bound-data';
import { Database } from '../database/database';
import { SeedLoader } from './seed-loader';

describe('Food seeds on authenticated Android', () => {
  const owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const session = { ownerId: owner.id, generation: 'one', reason: '' };
  let current = signal(owner),
    scope = signal<string | null>('a-one');
  let native: jasmine.SpyObj<DataPort<FoodSeedCommand>>, http: jasmine.Spy, loader: SeedLoader;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    current = signal(owner);
    scope = signal<string | null>('a-one');
    native = jasmine.createSpyObj('MealPlanSeed', ['binding', 'apply']);
    native.binding.and.resolveTo(session);
    http = jasmine.createSpy('get').and.returnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccountSession,
          useValue: { current, dataBinding: scope, nativeGeneration: () => session.generation },
        },
        { provide: SEED_PORT, useValue: native },
        {
          provide: Database,
          useValue: { withTransaction: async (work: () => Promise<void>) => work() },
        },
        { provide: HttpClient, useValue: { get: http } },
      ],
    });
    loader = TestBed.inject(SeedLoader);
  });
  it('enters the native operation with no asset requests and invalidates only changed food content', async () => {
    native.apply.and.resolveTo({ ...session, value: { ingredients: 47, dishes: 20 } });
    expect(await loader.run()).toEqual({ ingredients: 47, dishes: 20 });
    expect(loader.dataRevision()).toBe(1);
    expect(native.apply).toHaveBeenCalledOnceWith({
      ...session,
      command: { op: 'seedFoodCatalog' },
    });
    native.apply.and.resolveTo({ ...session, value: { ingredients: 0, dishes: 0 } });
    expect(await loader.run()).toEqual({ ingredients: 0, dishes: 0 });
    expect(loader.dataRevision()).toBe(1);
    expect(http).not.toHaveBeenCalled();
  });
  it('rejects a delayed job from a replaced session before dispatch', async () => {
    current.set({ id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' });
    scope.set('b-one');
    await expectAsync(loader.run()).toBeRejected();
    expect(native.apply).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });
  it('never falls back after a returned mutation and skips a revision for a stale reply', async () => {
    native.apply.and.callFake(async () => {
      scope.set('a-new');
      return { ...session, value: { ingredients: 47, dishes: 20 } };
    });
    await expectAsync(loader.run()).toBeRejected();
    expect(loader.dataRevision()).toBe(0);
    expect(http).not.toHaveBeenCalled();
  });
  it('publishes for the same generation after a rename and never replays a committed seed on verification failure', async () => {
    native.apply.and.callFake(async () => {
      current.set({ ...owner, name: 'An Nguyễn' });
      return { ...session, value: { ingredients: 1, dishes: 0 } };
    });
    expect(await loader.run()).toEqual({ ingredients: 1, dishes: 0 });
    expect(loader.dataRevision()).toBe(1);
    let calls = 0;
    native.binding.and.callFake(async () => {
      if (++calls === 2) throw { code: 'UNIMPLEMENTED' };
      return session;
    });
    await expectAsync(loader.run()).toBeRejected();
    expect(native.apply).toHaveBeenCalledTimes(2);
    expect(loader.dataRevision()).toBe(1);
    expect(http).not.toHaveBeenCalled();
  });
  it('keeps the local Oracle for a missing native module and rejects data errors', async () => {
    native.apply.and.rejectWith({ code: 'seed_native_unavailable' });
    expect(await loader.run()).toEqual({ ingredients: 0, dishes: 0 });
    expect(http).toHaveBeenCalledTimes(3);
    native.apply.and.rejectWith({ code: 'seed_data_error' });
    await expectAsync(loader.run()).toBeRejected();
    native.apply.and.rejectWith({ code: 'seed_native_unavailable' });
    await expectAsync(loader.run()).toBeRejected();
    expect(http).toHaveBeenCalledTimes(3);
  });
  for (const loss of ['apply', 'verification'] as const) {
    it('notifies once after an uncertain ' + loss + ' and a later confirmed no-op', async () => {
      let read = 0;
      native.binding.and.callFake(async () => {
        if (loss === 'verification' && ++read === 2) throw Error('lost verification');
        return session;
      });
      if (loss === 'apply') native.apply.and.rejectWith(Error('reply lost after commit'));
      else native.apply.and.resolveTo({ ...session, value: { ingredients: 47, dishes: 20 } });
      await expectAsync(loader.run()).toBeRejected();
      expect(loader.dataRevision()).toBe(0);
      native.binding.and.resolveTo(session);
      native.apply.and.resolveTo({ ...session, value: { ingredients: 0, dishes: 0 } });
      expect(await loader.run()).toEqual({ ingredients: 0, dishes: 0 });
      expect(loader.dataRevision()).toBe(1);
      await loader.run();
      expect(loader.dataRevision()).toBe(1);
      scope.set('new-generation');
      await expectAsync(loader.run()).toBeRejected();
      expect(loader.dataRevision()).toBe(1);
      expect(http).not.toHaveBeenCalled();
    });
  }
  it('does not notify when binding failed before the first mutation was sent', async () => {
    native.binding.and.rejectWith(Error('could not read session'));
    await expectAsync(loader.run()).toBeRejected();
    expect(native.apply).not.toHaveBeenCalled();
    native.binding.and.resolveTo(session);
    native.apply.and.resolveTo({ ...session, value: { ingredients: 0, dishes: 0 } });
    await loader.run();
    expect(loader.dataRevision()).toBe(0);
  });
  it('automatically retries an uncertain startup once and publishes the verified zero counts', async () => {
    let attempts = 0;
    native.apply.and.callFake(async () => {
      if (++attempts === 1) throw Error('lost response after commit');
      return { ...session, value: { ingredients: 0, dishes: 0 } };
    });
    expect(await loader.run({ retryUnconfirmed: true })).toEqual({ ingredients: 0, dishes: 0 });
    expect(attempts).toBe(2);
    expect(loader.dataRevision()).toBe(1);
    await loader.run();
    expect(loader.dataRevision()).toBe(1);
  });
  it('does not issue the write if Android changed the generation behind the same signed-in owner', async () => {
    native.binding.and.resolveTo({ ...session, generation: 'newer' });
    await expectAsync(loader.run({ retryUnconfirmed: true })).toBeRejected();
    expect(native.apply).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
    expect(loader.dataRevision()).toBe(0);
  });
  it('bounds startup recovery and never retries a revoked post-commit binding', async () => {
    let reads = 0;
    native.binding.and.callFake(async () => {
      if (++reads === 2) throw { code: 'seed_session_revoked' };
      return session;
    });
    native.apply.and.resolveTo({ ...session, value: { ingredients: 47, dishes: 20 } });
    await expectAsync(loader.run({ retryUnconfirmed: true })).toBeRejected();
    expect(native.apply).toHaveBeenCalledTimes(1);
    expect(loader.dataRevision()).toBe(0);
    native.binding.and.resolveTo(session);
    native.apply.and.rejectWith(Error('connection interrupted'));
    await expectAsync(loader.run({ retryUnconfirmed: true })).toBeRejected();
    expect(native.apply).toHaveBeenCalledTimes(3);
    expect(loader.dataRevision()).toBe(0);
    expect(http).not.toHaveBeenCalled();
  });
});
