import { adoptDocumentConnection } from './adopt-document-connection';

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
