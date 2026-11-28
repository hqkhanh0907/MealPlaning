import {
  createTestDatabase,
  teardownTestDatabase,
} from '../services/database/__test__/create-test-database';
import { seedOnDevice, seedFromLocalAssets } from './native-catalog';
import { loadLeptosModule } from '../leptos-module';
import {
  acquireSignedInDocument,
  type SignedInPolicy,
  type SignedInHost,
} from './document-runtime';

describe('Cold account food catalog compatibility', () => {
  const account = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' },
    binding = { ownerId: account.id, generation: 'one', reason: '' };
  const check = (): Promise<void> => Promise.resolve();
  afterEach(teardownTestDatabase);
  it('fills an empty SQLite catalog during the cold session and transfers an already completed seed to Angular', async () => {
    const db = await createTestDatabase();
    const original = await loadLeptosModule();
    if (
      !('createSignedInRuntime' in original) ||
      typeof original.createSignedInRuntime !== 'function'
    )
      throw Error('Missing actual WASM runtime');
    const create = original.createSignedInRuntime as () => SignedInPolicy;
    const count = async (): Promise<number> =>
      (await db.getOne<{ n: number }>('SELECT count(*) n FROM seed_artifact'))!.n;
    expect(await count()).toBe(0);
    let success!: () => void, fail!: (err: unknown) => void;
    const seeded = new Promise<void>((resolve, reject) => {
      success = resolve;
      fail = reject;
    });
    const apply = jasmine.createSpy('apply').and.rejectWith({ code: 'UNIMPLEMENTED' }),
      local = jasmine
        .createSpy('packaged catalog')
        .and.callFake(() => seedFromLocalAssets(db, check));
    const saves = spyOn(db, 'withTransaction').and.callThrough();
    const noop = (): void => undefined;
    const key = JSON.stringify([account.id, binding.generation]);
    const host: SignedInHost = {
      binding: () => key,
      reminders: noop,
      day: noop,
      status: noop,
      splash: noop,
      statusBar: noop,
      network: { start: check, stop: check },
      cleanAi: noop,
      seed: () =>
        void seedOnDevice(
          account,
          binding.generation,
          { binding: async () => binding, apply },
          check,
          local,
        ).then(success, fail),
    };
    const runtime = acquireSignedInDocument(document, key, host, create);
    const start = performance.now();
    let release = (): void => runtime.dispose();
    try {
      runtime.databaseReady();
      runtime.start();
      await seeded;
      expect(performance.now() - start).toBeGreaterThanOrEqual(2950);
      expect(await count()).toBe(67);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(local).toHaveBeenCalledTimes(1);
      expect(saves).toHaveBeenCalledTimes(1);
      const second = jasmine.createSpy('Angular seed');
      const timers = spyOn(window, 'setTimeout').and.callThrough();
      const angular = acquireSignedInDocument(document, key, { ...host, seed: second }, create);
      release = () => angular.dispose();
      runtime.dispose();
      angular.databaseReady();
      angular.start();
      expect(timers.calls.allArgs().some(([, ms]) => ms === 3000)).toBeFalse();
      expect(await count()).toBe(67);
      expect(second).not.toHaveBeenCalled();
    } finally {
      release();
    }
  }, 15000);
  it('rolls back all four tables when authority is lost before catalog commit', async () => {
    const db = await createTestDatabase();
    let verifies = 0;
    await expectAsync(
      seedFromLocalAssets(db, async () => {
        if (++verifies === 3) throw Error('Account changed');
      }),
    ).toBeRejectedWithError('Account changed');
    for (const table of ['ingredient', 'dish', 'dish_ingredient', 'seed_artifact'])
      expect((await db.getOne<{ n: number }>('SELECT count(*) n FROM ' + table))?.n).toBe(0);
  });
  it('does not fall back or repeat an operation if confirmation failed after apply', async () => {
    const apply = jasmine
      .createSpy('native apply')
      .and.resolveTo({ ...binding, value: { ingredients: 47, dishes: 20 } });
    const local = jasmine.createSpy('local catalog');
    let reads = 0;
    await expectAsync(
      seedOnDevice(
        account,
        binding.generation,
        {
          binding: async () => {
            if (++reads === 2) throw { code: 'UNIMPLEMENTED' };
            return binding;
          },
          apply,
        },
        check,
        local,
      ),
    ).toBeRejected();
    expect(local).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
