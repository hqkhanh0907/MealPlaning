import { TestBed } from '@angular/core/testing';
import type { PluginListenerHandle } from '@capacitor/core';

import { NETWORK_PLUGIN, NetworkStore, type NetworkPluginLike } from './network.store';

describe('NETWORK_PLUGIN', () => {
  it('wraps the Capacitor proxy without exposing Angular destroy hooks', () => {
    TestBed.configureTestingModule({});
    const plugin = TestBed.inject(NETWORK_PLUGIN);

    expect('ngOnDestroy' in plugin).toBeFalse();
  });
});

describe('NetworkStore', () => {
  let store: NetworkStore;
  let getStatusSpy: jasmine.Spy;
  let addListenerSpy: jasmine.Spy;
  let removeSpy: jasmine.Spy;
  let listenerCallback: ((status: { connected: boolean }) => void) | undefined;

  beforeEach(() => {
    listenerCallback = undefined;
    removeSpy = jasmine.createSpy('remove').and.resolveTo();

    getStatusSpy = jasmine
      .createSpy('getStatus')
      .and.resolveTo({ connected: true, connectionType: 'wifi' });
    addListenerSpy = jasmine
      .createSpy('addListener')
      .and.callFake(async (_event: string, cb: (status: { connected: boolean }) => void) => {
        listenerCallback = cb;
        return { remove: removeSpy } as unknown as PluginListenerHandle;
      });

    const fakePlugin: NetworkPluginLike = {
      getStatus: getStatusSpy as unknown as NetworkPluginLike['getStatus'],
      addListener: addListenerSpy as unknown as NetworkPluginLike['addListener'],
    };

    TestBed.configureTestingModule({
      providers: [NetworkStore, { provide: NETWORK_PLUGIN, useValue: fakePlugin }],
    });
    store = TestBed.inject(NetworkStore);
  });

  afterEach(async () => {
    await store.stop();
  });

  it('seeds online from getStatus()', async () => {
    await store.start();
    expect(store.online()).toBe(true);
    expect(getStatusSpy).toHaveBeenCalledTimes(1);
  });

  it('updates signal when networkStatusChange fires', async () => {
    await store.start();
    expect(listenerCallback).toBeDefined();
    listenerCallback!({ connected: false });
    expect(store.online()).toBe(false);
    listenerCallback!({ connected: true });
    expect(store.online()).toBe(true);
  });

  it('start() is idempotent — second call does NOT add a second listener', async () => {
    await store.start();
    await store.start();
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
  });

  it('stop() removes the listener', async () => {
    await store.start();
    await store.stop();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it('shares a pending registration and removes its handle if the shell is destroyed first', async () => {
    let entered!: () => void;
    let finish!: () => void;
    const registering = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    addListenerSpy.and.callFake(
      async (_event: string, callback: (status: { connected: boolean }) => void) => {
        listenerCallback = callback;
        entered();
        await waiting;
        return { remove: removeSpy };
      },
    );
    const first = store.start();
    const second = store.start();
    await registering;
    const stopped = store.stop();
    finish();
    await Promise.all([first, second, stopped]);
    listenerCallback!({ connected: false });
    expect(store.online()).toBeTrue();
    expect(getStatusSpy).toHaveBeenCalledTimes(1);
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to online=true when getStatus throws (web env)', async () => {
    const warnSpy = spyOn(console, 'warn');
    getStatusSpy.and.rejectWith(new Error('not available'));
    await store.start();
    expect(store.online()).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      '[NetworkStore] start failed, defaulting online:',
      jasmine.any(Error),
    );
  });
});
