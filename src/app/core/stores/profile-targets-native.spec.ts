import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { PROFILE_PORT } from '../account/profile-data';
import { Database } from '../services/database/database';
import { ProfileStore } from './profile.store';

describe('Profile target refresh on Android', () => {
  const identity = { id: 'aaaaaaaaaaaaaaa', name: 'An', username: 'an' };
  const generation = signal('one');
  const profile = {
    id: 'profile-a',
    birth_date: '1992-06-11',
    bmr: 1400,
    tdee: 2100,
    target_calories: 2123.25,
    calorie_target_mode: 'manual',
  };
  const binding = (): { ownerId: string; generation: string; reason: string } => ({
    ownerId: identity.id,
    generation: generation(),
    reason: '',
  });
  const apply = jasmine.createSpy('apply');
  let store: ProfileStore;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    generation.set('one');
    apply.calls.reset();
    apply.and.callFake(async () => ({ ...binding(), value: { ...profile } }));
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: {} },
        {
          provide: AccountSession,
          useValue: {
            current: () => identity,
            nativeGeneration: generation,
            dataBinding: generation,
          },
        },
        { provide: PROFILE_PORT, useValue: { binding: async () => binding(), apply } },
      ],
    });
    store = TestBed.inject(ProfileStore);
  });
  it('sends only the local date, publishes the Rust value and keeps the existing signal for an ordinary rollover', async () => {
    await store.refreshTargets(new Date(2027, 5, 10));
    expect(apply).not.toHaveBeenCalled();
    await store.loadProfile(new Date(2027, 5, 11, 0, 1));
    const previous = store.profile();
    expect(previous?.target_calories).toBe(2123.25);
    await store.refreshTargets(new Date(2027, 5, 12, 23, 59));
    expect(store.profile()).toBe(previous);
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'refreshTargets', today: '2027-06-11' },
      { op: 'refreshTargets', today: '2027-06-12' },
    ]);
  });
  it('clears a published profile at an account switch before the next rollover', async () => {
    await store.loadProfile();
    expect(store.profile()?.id).toBe(profile.id);
    generation.set('two');
    expect(store.profile()).toBeNull();
    await store.refreshTargets();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('does not start a TypeScript update after an unconfirmed native refresh', async () => {
    await store.loadProfile();
    const old = store.profile();
    apply.and.rejectWith({ code: 'profile_data_error' });
    await expectAsync(store.refreshTargets()).toBeRejected();
    expect(store.profile()).toBe(old);
    expect(apply.calls.allArgs().map(([r]) => r.command.op)).toEqual([
      'refreshTargets',
      'refreshTargets',
    ]);
  });

  it('drops an older queued refresh and never publishes its row after a new sign-in', async () => {
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((r) => (release = r));
    const started = new Promise<void>((r) => (entered = r));
    apply.and.callFake(async () => {
      const reply = { ...binding(), value: profile };
      entered();
      await waiting;
      return reply;
    });
    const first = store.loadProfile(),
      second = store.loadProfile();
    await started;
    generation.set('two');
    release();
    await expectAsync(first).toBeRejectedWithError(/account changed/i);
    await expectAsync(second).toBeRejectedWithError(/account changed/i);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(store.profile()).toBeNull();
  });
});
