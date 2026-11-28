import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import type { UserProfile } from '../models/user-profile.model';
import { loadLeptosModule } from '../leptos-module';
import { acquireSignedInDocument, type SignedInPolicy } from './document-runtime';
import type { NativeSignedInPlatform } from './native-platform';
import { openSignedInRuntime, type NativeSignedInRuntime } from './native-runtime';

describe('Cold Dashboard account runtime', () => {
  const ownerId = 'aaaaaaaaaaaaaaa',
    generation = 'one';
  const row: UserProfile = {
    id: 'p',
    birth_date: '1994-02-02',
    height_cm: 170,
    weight_kg: 65,
    gender: 'male',
    goal: 'maintain',
    activity_factor: 1.55,
    fitness_level: 'beginner',
    bmr: 1560,
    tdee: 2418,
    target_calories: 2418,
    target_protein: 104,
    target_carbs: null,
    target_fat: null,
    theme: 'light',
    notif_morning: 0,
    notif_lunch: 0,
    notif_evening: 0,
    notif_weekly: 0,
    onboarding_completed: 1,
    created_at: '2026-11-28',
    updated_at: null,
  };
  const input = { ownerId, generation, profile: row, preparedByOnboarding: false };
  let create: () => SignedInPolicy;
  beforeAll(async () => {
    const m = await loadLeptosModule();
    if (!('createSignedInRuntime' in m) || typeof m.createSignedInRuntime !== 'function')
      throw Error('Missing actual WASM runtime');
    create = m.createSignedInRuntime as () => SignedInPolicy;
  });
  function platform(): {
    actor: { ownerId: string; generation: string; revision: number };
    callbacks: Record<'day' | 'profile' | 'online' | 'restored' | 'changed' | 'reset', jasmine.Spy>;
    io: NativeSignedInPlatform;
    calls: string[];
    photo(): void;
    network(value: boolean): void;
  } {
    const calls: string[] = [],
      callbacks = {
        day: jasmine.createSpy('day'),
        profile: jasmine.createSpy('profile'),
        online: jasmine.createSpy('online'),
        restored: jasmine.createSpy('restored'),
        changed: jasmine.createSpy('changed'),
        reset: jasmine.createSpy('reset'),
      };
    const actor = { ownerId, generation, revision: 4 };
    let photo: () => void = () => undefined,
      network: (on: boolean) => void = () => undefined;
    const io: NativeSignedInPlatform = {
      authority: async () => ({ ownerId: actor.ownerId, generation: actor.generation, reason: '' }),
      identity: async () => ({
        identity: { id: actor.ownerId, name: 'An', username: 'an' },
        generation: actor.generation,
      }),
      database: async () => {
        calls.push('db');
        return {
          cleanAi: async () => {
            calls.push('cleanup');
          },
          workoutDays: async () => [],
        };
      },
      profile: async () => ({ ...row }),
      status: async () => ({ status: 'saved', remoteRevision: actor.revision }),
      onPhoto: async (fn) => {
        calls.push('listen photo');
        photo = fn;
        return {
          remove: async () => {
            calls.push('unlisten photo');
          },
        };
      },
      network: (fn) => {
        network = fn;
        return {
          start: async () => {
            calls.push('network');
          },
          stop: async () => {
            calls.push('stop network');
          },
        };
      },
      seed: async () => {
        calls.push('seed');
      },
      reminders: async (_owner, _row, _db, verify) => {
        if (await verify()) calls.push('reminders');
      },
      splash: () => calls.push('splash'),
      statusBar: () => calls.push('style'),
    };
    return {
      actor,
      callbacks,
      io,
      calls,
      photo: () => photo(),
      network: (on: boolean) => network(on),
    };
  }
  it('establishes the remote revision and bound profile before mount, then publishes live data once', fakeAsync(() => {
    const x = platform();
    let handle!: NativeSignedInRuntime;
    void openSignedInRuntime(input, x.callbacks, x.io).then((h) => {
      handle = h;
    });
    flushMicrotasks();
    expect(x.calls).toEqual(['listen photo', 'db']);
    expect(x.callbacks.profile).toHaveBeenCalledOnceWith(row);
    x.photo();
    expect(x.callbacks.restored).not.toHaveBeenCalled();
    handle.start();
    handle.start();
    flushMicrotasks();
    expect(x.callbacks.restored).toHaveBeenCalledTimes(1);
    expect(x.callbacks.changed).not.toHaveBeenCalled();
    x.actor.revision++;
    x.network(true);
    tick(5000);
    flushMicrotasks();
    expect(x.callbacks.online).toHaveBeenCalledOnceWith(true);
    expect(x.callbacks.changed).toHaveBeenCalledTimes(1);
    expect(x.calls.filter((v) => v === 'seed').length).toBe(1);
    expect(x.calls.filter((v) => v === 'cleanup').length).toBe(1);
    handle.dispose();
    x.photo();
    x.network(false);
    tick(6000);
    expect(x.callbacks.restored).toHaveBeenCalledTimes(1);
    expect(x.callbacks.online).toHaveBeenCalledTimes(1);
    expect(x.calls.filter((v) => v === 'unlisten photo').length).toBe(1);
  }));
  it('keeps a newly saved reminder preference when an earlier profile refresh finishes', fakeAsync(() => {
    const x = platform();
    let handle!: NativeSignedInRuntime;
    void openSignedInRuntime(input, x.callbacks, x.io).then((value) => (handle = value));
    flushMicrotasks();
    let finishRead!: (value: UserProfile) => void;
    x.io.profile = () => new Promise((resolve) => (finishRead = resolve));
    const schedules = spyOn(x.io, 'reminders').and.resolveTo();
    handle.start();
    flushMicrotasks();
    expect(finishRead).toBeDefined();
    const saved = { ...row, notif_morning: 1 };
    handle.profileSaved(saved);
    finishRead({ ...row });
    flushMicrotasks();
    void handle.refreshReminders(true);
    flushMicrotasks();
    expect(x.callbacks.profile.calls.mostRecent().args).toEqual([saved]);
    expect(schedules.calls.mostRecent().args[1]).toBe(saved);
    expect(schedules.calls.mostRecent().args[4]).toBeTrue();
    const count = schedules.calls.count();
    handle.handoff();
    void handle.refreshReminders();
    flushMicrotasks();
    expect(schedules.calls.count()).toBe(count);
    handle.dispose();
    flushMicrotasks();
  }));
  it('revokes callbacks and stops a queued owner A publication when the secure identity changes', fakeAsync(() => {
    const x = platform();
    let handle!: NativeSignedInRuntime;
    void openSignedInRuntime(input, x.callbacks, x.io).then((h) => (handle = h));
    flushMicrotasks();
    handle.start();
    flushMicrotasks();
    const count = x.callbacks.profile.calls.count();
    x.actor.ownerId = 'bbbbbbbbbbbbbbb';
    x.actor.generation = 'another';
    x.network(false);
    x.photo();
    flushMicrotasks();
    tick(6000);
    expect(x.callbacks.reset).toHaveBeenCalledTimes(1);
    expect(x.callbacks.profile).toHaveBeenCalledTimes(count);
    expect(x.callbacks.restored).not.toHaveBeenCalled();
    expect(x.callbacks.online).not.toHaveBeenCalled();
    expect(x.calls).not.toContain('seed');
    expect(x.calls).toContain('stop network');
    handle.dispose();
  }));
  it('resets a revoked account even when identity and generation still match, while allowing an expired offline session', fakeAsync(() => {
    const x = platform();
    let handle!: NativeSignedInRuntime;
    x.io.status = async () => ({ status: 'expired', reason: 'session_expired' });
    void openSignedInRuntime(input, x.callbacks, x.io).then((value) => (handle = value));
    flushMicrotasks();
    handle.start();
    flushMicrotasks();
    expect(x.callbacks.reset).not.toHaveBeenCalled();
    x.io.status = async () => ({ status: 'expired', reason: 'session_revoked' });
    tick(5000);
    flushMicrotasks();
    expect(x.callbacks.reset).toHaveBeenCalledTimes(1);
    x.photo();
    x.network(false);
    flushMicrotasks();
    expect(x.callbacks.restored).not.toHaveBeenCalled();
    expect(x.callbacks.online).not.toHaveBeenCalled();
    handle.dispose();
  }));
  it('does not open SQLite on a revoked vault that still reports the original identity', fakeAsync(() => {
    const x = platform();
    x.io.authority = async () => ({ ownerId, generation, reason: 'session_revoked' });
    let error: unknown;
    void openSignedInRuntime(input, x.callbacks, x.io).catch((e) => {
      error = e;
    });
    flushMicrotasks();
    expect(error).toBeTruthy();
    expect(x.calls).not.toContain('db');
    expect(x.calls).not.toContain('listen photo');
    expect(x.callbacks.reset).toHaveBeenCalledTimes(1);
  }));
  it('transfers the original delayed seed and watcher to the next same-document host', fakeAsync(() => {
    const x = platform();
    let handle!: NativeSignedInRuntime;
    void openSignedInRuntime(input, x.callbacks, x.io).then((h) => (handle = h));
    flushMicrotasks();
    handle.start();
    flushMicrotasks();
    tick(1000);
    handle.handoff();
    x.photo();
    x.network(true);
    flushMicrotasks();
    const binding = JSON.stringify([ownerId, generation]);
    const seed = jasmine.createSpy('Angular seed');
    const next = acquireSignedInDocument(
      document,
      binding,
      {
        binding: () => binding,
        day: () => undefined,
        reminders: () => undefined,
        status: () => undefined,
        splash: () => undefined,
        statusBar: () => undefined,
        network: { start: async () => undefined, stop: async () => undefined },
        cleanAi: () => undefined,
        seed,
      },
      create,
    );
    next.databaseReady();
    next.start();
    handle.dispose();
    tick(2000);
    expect(seed).toHaveBeenCalledTimes(1);
    expect(x.calls).not.toContain('seed');
    expect(x.callbacks.restored).not.toHaveBeenCalled();
    expect(x.callbacks.online).not.toHaveBeenCalled();
    next.dispose();
  }));
});
