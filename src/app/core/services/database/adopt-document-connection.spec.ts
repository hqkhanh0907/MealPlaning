import {
  adoptDocumentConnection,
  adoptAccountDatabase,
  recordPreparedAccountDatabase,
} from './adopt-document-connection';

describe('shared document ownership of a native SQLite connection', () => {
  it('shares an in-flight adoption and never probes an already owned connection again', async () => {
    let finish!: (value: { result: boolean }) => void;
    const check = jasmine
      .createSpy('isTransactionActive')
      .and.returnValue(new Promise((r) => (finish = r)));
    const rollback = jasmine.createSpy('execute').and.resolveTo({});
    const bridge = { isTransactionActive: check, execute: rollback };
    const name = crypto.randomUUID();
    const a = adoptDocumentConnection(name, bridge);
    const b = adoptDocumentConnection(name, bridge);
    finish({ result: true });
    await Promise.all([a, b]);
    await adoptDocumentConnection(name, bridge);
    expect(check).toHaveBeenCalledTimes(1);
    expect(rollback).toHaveBeenCalledOnceWith('ROLLBACK;', false);
  });

  it('leaves a later writer untouched when the database was originally closed', async () => {
    const name = crypto.randomUUID();
    await adoptDocumentConnection(name, null);
    const live = {
      isTransactionActive: jasmine.createSpy('active').and.resolveTo({ result: true }),
      execute: jasmine.createSpy('rollback'),
    };
    await adoptDocumentConnection(name, live);
    expect(live.isTransactionActive).not.toHaveBeenCalled();
    expect(live.execute).not.toHaveBeenCalled();
  });
});

describe('Adoption of a schema prepared by the current Dashboard document', () => {
  const lease = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'first', reason: '' };
  function connection(): {
    isTransactionActive: jasmine.Spy;
    execute: jasmine.Spy;
    query: jasmine.Spy;
  } {
    return {
      isTransactionActive: jasmine.createSpy('active writer').and.resolveTo({ result: true }),
      execute: jasmine.createSpy('SQL').and.resolveTo({}),
      query: jasmine.createSpy('user version').and.callFake(async (sql: string) => ({
        values: [
          sql.includes('sqlite_temp_master') ? { same_connection: 1 } : { user_version: 13 },
        ],
      })),
    };
  }
  it('preserves the same document writer only after the matching vault binding and schema check', async () => {
    const name = crypto.randomUUID(),
      db = connection();
    await adoptDocumentConnection(name, null, lease.generation);
    await recordPreparedAccountDatabase(name, lease.ownerId, lease.generation, 13, db);
    db.execute.calls.reset();
    expect(await adoptAccountDatabase(name, lease.ownerId, db, 13, async () => lease)).toBeTrue();
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.query).toHaveBeenCalledWith('PRAGMA user_version');
    expect(await adoptAccountDatabase(name, lease.ownerId, db, 14, async () => lease)).toBeFalse();
  });
  it('reclaims a different generation or a previous document and requires the full initialize path', async () => {
    const name = crypto.randomUUID(),
      db = connection();
    await adoptDocumentConnection(name, null, lease.generation);
    await recordPreparedAccountDatabase(name, lease.ownerId, lease.generation, 13, db);
    db.execute.calls.reset();
    expect(
      await adoptAccountDatabase(name, lease.ownerId, db, 13, async () => ({
        ...lease,
        generation: 'two',
      })),
    ).toBeFalse();
    expect(db.execute).toHaveBeenCalledOnceWith('ROLLBACK;', false);
    db.execute.calls.reset();
    expect(
      await adoptAccountDatabase(crypto.randomUUID(), lease.ownerId, db, 13, async () => lease),
    ).toBeFalse();
    expect(db.execute).toHaveBeenCalledOnceWith('ROLLBACK;', false);
  });
  it('rejects revocation or foreign binding before touching the live transaction, permitting an expired local session', async () => {
    const name = crypto.randomUUID(),
      db = connection();
    await adoptDocumentConnection(name, null, lease.generation);
    await recordPreparedAccountDatabase(name, lease.ownerId, lease.generation, 13, db);
    db.execute.calls.reset();
    for (const reply of [
      { ...lease, reason: 'session_revoked' },
      { ...lease, ownerId: 'bbbbbbbbbbbbbbb' },
    ]) {
      await expectAsync(
        adoptAccountDatabase(name, lease.ownerId, db, 13, async () => reply),
      ).toBeRejected();
    }
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.isTransactionActive).not.toHaveBeenCalled();
    expect(
      await adoptAccountDatabase(name, lease.ownerId, db, 13, async () => ({
        ...lease,
        reason: 'session_expired',
      })),
    ).toBeTrue();
  });
  it('denies stale or revoked sessions even when no schema marker exists', async () => {
    const db = connection();
    for (const denied of [
      { ...lease, reason: 'session_revoked' },
      { ...lease, ownerId: 'bbbbbbbbbbbbbbb' },
      { ...lease, generation: 'stale' },
    ]) {
      await expectAsync(
        adoptAccountDatabase(
          crypto.randomUUID(),
          lease.ownerId,
          db,
          13,
          async () => denied,
          lease.generation,
        ),
      ).toBeRejected();
    }
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.isTransactionActive).not.toHaveBeenCalled();
  });
  it('allows an absent optional authority to proceed to normal initialization only without a borrowed handle', async () => {
    const missing = async (): Promise<never> => {
      throw { code: 'UNIMPLEMENTED' };
    };
    expect(
      await adoptAccountDatabase(
        crypto.randomUUID(),
        lease.ownerId,
        null,
        13,
        missing,
        lease.generation,
      ),
    ).toBeFalse();
    const db = connection();
    await expectAsync(
      adoptAccountDatabase(crypto.randomUUID(), lease.ownerId, db, 13, missing, lease.generation),
    ).toBeRejected();
    expect(db.execute).not.toHaveBeenCalled();
  });
  it('does not let an older delayed authority response reclaim the newer transaction', async () => {
    const name = crypto.randomUUID(),
      db = connection();
    await adoptDocumentConnection(name, null, 'one');
    await recordPreparedAccountDatabase(name, lease.ownerId, 'one', 13, db);
    let resume!: () => void;
    const delayed = new Promise<void>((done) => (resume = done));
    const arrived = adoptAccountDatabase(
      name,
      lease.ownerId,
      db,
      13,
      async () => {
        await delayed;
        return { ...lease, generation: 'one' };
      },
      'one',
    );
    await adoptAccountDatabase(
      name,
      lease.ownerId,
      db,
      13,
      async () => ({ ...lease, generation: 'two' }),
      'two',
    );
    db.execute.calls.reset();
    resume();
    await expectAsync(arrived).toBeRejected();
    expect(db.execute).not.toHaveBeenCalled();
  });
  it('refuses schema reuse for a replacement connection even with the same identity and version', async () => {
    const name = crypto.randomUUID(),
      original = connection(),
      replacement = connection();
    await adoptDocumentConnection(name, null, lease.generation);
    await recordPreparedAccountDatabase(name, lease.ownerId, lease.generation, 13, original);
    replacement.query.and.callFake(async (sql: string) => ({
      values: sql.includes('sqlite_temp_master') ? [] : [{ user_version: 13 }],
    }));
    expect(
      await adoptAccountDatabase(
        name,
        lease.ownerId,
        replacement,
        13,
        async () => lease,
        lease.generation,
      ),
    ).toBeFalse();
    expect(replacement.execute).not.toHaveBeenCalled();
  });
  it('rechecks the vault immediately before recovering an abandoned writer', async () => {
    const db = connection();
    let reads = 0;
    await expectAsync(
      adoptAccountDatabase(
        crypto.randomUUID(),
        lease.ownerId,
        db,
        13,
        async () => (++reads === 1 ? lease : { ...lease, reason: 'session_revoked' }),
        lease.generation,
      ),
    ).toBeRejected();
    expect(db.isTransactionActive).toHaveBeenCalledTimes(1);
    expect(db.execute).not.toHaveBeenCalled();
  });
});
