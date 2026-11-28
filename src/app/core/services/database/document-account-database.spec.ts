import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { documentAccountDatabase } from './document-account-database';
import { BorrowedWriter } from './borrowed-writer';
import { createTestDatabase, teardownTestDatabase } from './__test__/create-test-database';

describe('document account database', () => {
  it('uses one writer for the same workspace and does not return it after sign-in or database changes', () => {
    const a = 'aaaaaaaaaaaaaaa',
      b = 'bbbbbbbbbbbbbbb',
      name = 'healthmate_' + a;
    const first = documentAccountDatabase(name, a, 'one');
    expect(documentAccountDatabase(name, a, 'one') === first).toBeTrue();
    expect(documentAccountDatabase(name, a, 'new') === first).toBeFalse();
    const next = documentAccountDatabase('healthmate_' + b, b, 'b-session');
    expect(documentAccountDatabase('healthmate_' + b, b, 'b-session') === next).toBeTrue();
    expect(documentAccountDatabase(name, a, 'one') === first).toBeFalse();
    const previous = documentAccountDatabase(name, a, 'one');
    documentAccountDatabase('healthmate');
    expect(documentAccountDatabase(name, a, 'one') === previous).toBeFalse();
  });
  it('reopens a closed physical account connection once and retries an unsuccessful initialize', async () => {
    const instance = documentAccountDatabase(
      'db-' + crypto.randomUUID(),
      'aaaaaaaaaaaaaaa',
      'generation',
    );
    let open = true,
      fail = true,
      opens = 0;
    const native = instance as unknown as {
      db: unknown;
      doInitialize: () => Promise<void>;
      initPromise: Promise<void> | null;
    };
    const handle = {
      isDBOpen: async () => ({ result: open }),
      isTransactionActive: async () => ({ result: false }),
    };
    spyOn(native, 'doInitialize').and.callFake(async () => {
      if (fail) {
        fail = false;
        throw Error('fixture unavailable');
      }
      opens++;
      native.db = handle;
      open = true;
    });
    await expectAsync(instance.initialize()).toBeRejectedWithError('fixture unavailable');
    await instance.initialize();
    expect((await instance.accountWriter()) === instance).toBeTrue();
    open = false;
    await Promise.all([instance.initialize(), instance.initialize()]);
    expect(opens).toBe(2);
    expect(open).toBeTrue();
  });
  it('joins a real outer SQLite write without committing it and rolls back only the failed command to its savepoint', async () => {
    const db = await createTestDatabase();
    const guards = jasmine.createSpy('guard').and.resolveTo();
    const connection = {
      isTransactionActive: async () => ({ result: db.hasActiveTransaction }),
      execute: async (sql: string) => {
        await db.execute(sql);
        return {};
      },
      run: async (sql: string, values: unknown[]) => {
        await db.execute(sql, values);
        return {};
      },
      query: async (sql: string, values: unknown[]) => ({ values: await db.query(sql, values) }),
    };
    const writer = new BorrowedWriter(connection as unknown as SQLiteDBConnection, guards);
    const insert = (id: string): Promise<void> =>
      writer.execute(
        "INSERT INTO dish(id,name,type,source) VALUES(?,?,'ingredient_based','custom')",
        [id, id],
      );
    try {
      await expectAsync(
        db.withTransaction(async () => {
          await writer.withTransaction(() => insert('kept'));
          await expectAsync(
            writer.withTransaction(async () => {
              await insert('command');
              throw Error('late failure');
            }),
          ).toBeRejectedWithError('late failure');
          expect(await writer.query('SELECT id FROM dish')).toEqual([{ id: 'kept' }]);
          expect(guards).toHaveBeenCalledTimes(1);
          throw Error('parent failed');
        }),
      ).toBeRejectedWithError('parent failed');
      expect(await db.query('SELECT id FROM dish')).toEqual([]);
      await expectAsync(insert('outside')).toBeRejectedWithError(/ended/);
    } finally {
      teardownTestDatabase();
    }
  });
});
