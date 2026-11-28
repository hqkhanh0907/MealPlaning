import { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { NativeDatabase } from './native-database';

interface ServiceProbe {
  db: NativeDatabase;
  bootstrap: jasmine.Spy<() => Promise<boolean>>;
}

describe('NativeDatabase after a document reload', () => {
  function scenario(
    owner: string,
    held: boolean,
  ): {
    service: () => ServiceProbe;
    active: jasmine.Spy<SQLiteDBConnection['isTransactionActive']>;
    execute: jasmine.Spy<SQLiteDBConnection['execute']>;
    failNextRollback: () => void;
  } {
    const database = `healthmate_${owner}`;
    const handle = SQLiteDBConnection.prototype;
    let rejectRollback = false;
    spyOn(handle, 'isDBOpen').and.resolveTo({ result: true });
    const active = spyOn(handle, 'isTransactionActive').and.callFake(async () => ({
      result: held,
    }));
    const execute = spyOn(handle, 'execute').and.callFake(async (sql, transaction) => {
      if (sql === 'ROLLBACK;' && transaction === false && rejectRollback) {
        rejectRollback = false;
        throw Error('rollback failed');
      }
      if (sql === 'ROLLBACK;' || sql === 'COMMIT;') held = false;
      if (sql === 'BEGIN TRANSACTION;') held = true;
      return { changes: { changes: 0 } };
    });
    function service(): ServiceProbe {
      const db = new NativeDatabase(database, owner);
      const bootstrap = spyOn(
        db as unknown as { prepareRustDatabase(): Promise<boolean> },
        'prepareRustDatabase',
      ).and.callFake(async () => {
        if (held) throw Error('database is locked');
        return true;
      });
      return { db, bootstrap };
    }
    return { service, active, execute, failNextRollback: () => (rejectRollback = true) };
  }

  it('rolls back an abandoned transaction on its own open connection before calling Rust', async () => {
    const s = scenario('reloadtest00001', true);
    const { db, bootstrap } = s.service();
    await db.initialize();
    expect(s.execute).toHaveBeenCalledWith('ROLLBACK;', false);
    expect(s.active).toHaveBeenCalledBefore(bootstrap);
    expect(bootstrap).toHaveBeenCalledOnceWith();
    expect(db.workspaceSchemaReady).toBeTrue();
  });

  it('preserves a live transaction when a second service in the same document opens the same database', async () => {
    const s = scenario('reloadtest00002', false);
    const first = s.service().db;
    await first.initialize();
    await first.withTransaction(async () => {
      await expectAsync(s.service().db.initialize()).toBeRejectedWithError(/database is locked/);
    });
    expect(s.execute).not.toHaveBeenCalledWith('ROLLBACK;', false);
    expect(s.execute).toHaveBeenCalledWith('COMMIT;', false);
  });

  it('leaves a writer on another connection alone', async () => {
    const s = scenario('reloadtest00003', true);
    s.active.and.resolveTo({ result: false });
    await expectAsync(s.service().db.initialize()).toBeRejectedWithError(/database is locked/);
    expect(s.execute).not.toHaveBeenCalledWith('ROLLBACK;', false);
  });

  it('retries a failed rollback before allowing Rust to open the database', async () => {
    const s = scenario('reloadtest00004', true);
    const { db, bootstrap } = s.service();
    s.failNextRollback();
    await expectAsync(db.initialize()).toBeRejectedWithError(/rollback failed/);
    expect(bootstrap).not.toHaveBeenCalled();
    await db.initialize();
    expect(s.active).toHaveBeenCalledTimes(2);
    expect(s.execute.calls.allArgs().filter(([sql]) => sql === 'ROLLBACK;').length).toBe(2);
  });
});
