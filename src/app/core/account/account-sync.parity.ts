import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../leptos-module';
import { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { AccountSync, SYNC_TRANSPORT } from './account-sync';
import type { NativeSyncState } from './native-account';
import { openSyncController, type SyncTransport, type SyncView } from './sync-controller';

const A = 'aaaaaaaaaaaaaaa';
describe('Settings sync uses the current Android account generation', () => {
  const actor = signal({ id: A, name: 'An' }),
    generation = signal('first');
  let service: AccountSync;
  let native: jasmine.SpyObj<SyncTransport>;
  beforeEach(async () => {
    const wasm = await loadLeptosModule();
    expect('openAccountSync' in wasm).toBeTrue();
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    generation.set('first');
    actor.set({ id: A, name: 'An' });
    native = jasmine.createSpyObj<SyncTransport>('MealPlanSync', [
      'status',
      'syncNow',
      'resolveConflict',
      'resolveWorkoutConflict',
    ]);
    native.status.and.resolveTo({ status: 'saved', lastSync: 'first-sync' });
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: { workspaceSchemaReady: true } },
        {
          provide: AccountSession,
          useValue: {
            required: true,
            current: actor,
            dataBinding: () => JSON.stringify([actor().id, generation()]),
            nativeGeneration: generation,
          },
        },
        { provide: SYNC_TRANSPORT, useValue: native },
      ],
    });
    service = TestBed.inject(AccountSync);
    TestBed.inject(ApplicationRef).tick();
    await service.initialize(false);
  });
  it('passes the generation before dispatch and discards a late reply after reauthentication', async () => {
    let release!: (value: NativeSyncState) => void;
    native.syncNow.and.callFake(() => new Promise((resolve) => (release = resolve)));
    const first = service.sync();
    expect(service.status()).toBe('working');
    expect(service.sync()).toBe(first);
    expect(native.syncNow.calls.allArgs()).toEqual([[{ ownerId: A, generation: 'first' }]]);
    generation.set('second');
    expect(service.lastSync()).toBeNull();
    expect(service.status()).toBe('idle');
    native.status.and.resolveTo({ status: 'offline', reason: 'network' });
    await service.initialize(false);
    release({ status: 'saved', lastSync: 'must stay private', remoteRevision: 10 });
    await first;
    expect(service.status()).toBe('offline');
    expect(service.reason()).toBe('network');
    expect(service.lastSync()).toBeNull();
  });
  it('keeps the in-flight operation after a display name change', async () => {
    let release!: (value: NativeSyncState) => void;
    native.syncNow.and.callFake(() => new Promise((resolve) => (release = resolve)));
    const pending = service.sync();
    actor.set({ id: A, name: 'An Nguyễn' });
    TestBed.inject(ApplicationRef).tick();
    expect(service.sync()).toBe(pending);
    release({ status: 'saved', lastSync: 'after rename' });
    await pending;
    expect(service.status()).toBe('saved');
    expect(service.lastSync()).toBe('after rename');
  });
  it('ignores an outstanding status response after the standalone host has closed', async () => {
    let release!: (value: NativeSyncState) => void;
    native.status.and.callFake(() => new Promise((resolve) => (release = resolve)));
    const views: SyncView[] = [];
    const reload = jasmine.createSpy('reload');
    const h = openSyncController(
      {
        binding: () => ({ ownerId: A, key: 'key', generation: 'first' }),
        required: () => true,
        schemaReady: () => true,
        prepare: async () => undefined,
        online: () => true,
        publish: (v) => views.push(v),
        reload,
      },
      native,
    )!;
    const init = h.initialize(false);
    h.free();
    release({ status: 'saved', remoteRevision: 9 });
    await init;
    expect(views.every((v) => v.status === 'idle')).toBeTrue();
    expect(reload).not.toHaveBeenCalled();
  });
});
