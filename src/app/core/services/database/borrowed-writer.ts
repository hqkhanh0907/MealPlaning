import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { isWorkspaceWrite } from '../../account/workspace-snapshot';
import { Database } from './database';

type Param = string | number | null | Uint8Array;
export class BorrowedWriter extends Database {
  readonly hasActiveTransaction = true;
  private guarded = false;
  private nested = false;
  constructor(
    private readonly connection: SQLiteDBConnection,
    private readonly armGuard: () => Promise<void>,
  ) {
    super();
  }
  async initialize(): Promise<void> {
    if (!(await this.connection.isTransactionActive()).result)
      throw Error('Enclosing database transaction ended.');
  }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    await this.initialize();
    return ((await this.connection.query(sql, params as Param[])).values ?? []) as T[];
  }
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await this.initialize();
    if (!this.guarded && isWorkspaceWrite(sql)) {
      await this.armGuard();
      this.guarded = true;
      await this.initialize();
    }
    await this.connection.run(sql, params as Param[], false);
  }
  async withTransaction<T>(work: () => Promise<T>): Promise<T> {
    await this.initialize();
    if (this.nested) return work();
    const key = 'calendar_' + crypto.randomUUID().replaceAll('-', '');
    await this.connection.execute('SAVEPOINT ' + key, false);
    this.nested = true;
    try {
      const value = await work();
      await this.connection.execute('RELEASE SAVEPOINT ' + key, false);
      return value;
    } catch (error) {
      if ((await this.connection.isTransactionActive()).result) {
        await this.connection.execute('ROLLBACK TO SAVEPOINT ' + key, false);
        await this.connection.execute('RELEASE SAVEPOINT ' + key, false);
      }
      throw error;
    } finally {
      this.nested = false;
    }
  }
}
