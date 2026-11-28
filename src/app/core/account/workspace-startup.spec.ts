import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccountSession } from './account-session';
import { AccountSync } from './account-sync';
import { Database } from '../services/database/database';

describe('account workspace startup', () => {
  const actor = signal<{ id: string } | null>(null);
  const executeAtomically = jasmine.createSpy('executeAtomically');
  function load(workspaceSchemaReady: boolean): AccountSync {
    actor.set({ id: 'aaaaaaaaaaaaaaa' });
    executeAtomically.calls.reset();
    executeAtomically.and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: { workspaceSchemaReady, executeAtomically } },
        { provide: AccountSession, useValue: { required: true, current: actor } },
      ],
    });
    return TestBed.inject(AccountSync);
  }
  it('uses the workspace prepared by Rust and still loads its status', async () => {
    const sync = load(true);
    const status = spyOn(sync, 'refreshStatus').and.resolveTo();
    await sync.initialize(false);
    expect(executeAtomically).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledOnceWith(false);
  });
  it('initializes the workspace if the platform did not install tracking', async () => {
    const sync = load(false);
    const status = spyOn(sync, 'refreshStatus').and.resolveTo();
    await sync.initialize(false);
    expect(executeAtomically).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledOnceWith(false);
  });
  it('discards initialization after sign-out while waiting for the fallback', async () => {
    const sync = load(false);
    const status = spyOn(sync, 'refreshStatus').and.resolveTo();
    executeAtomically.and.callFake(async () => actor.set(null));
    await sync.initialize(true);
    expect(status).not.toHaveBeenCalled();
  });
});
