/**
 * Native implementation of DatabaseService using @capacitor-community/sqlite.
 *
 * Persists to the native Android/iOS SQLite file in app-private storage
 * (no WebView localStorage involvement), so data survives WebView cache
 * clears and respects native app-data lifecycle.
 *
 * Initialization is idempotent and safe against repeat-calls caused by
 * hot-reload, Angular zone reruns, or Capacitor app resume.
 */
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { Database, type DatabaseStatement } from './database';
import { BorrowedWriter } from './borrowed-writer';
import { adoptAccountDatabase } from './adopt-document-connection';
import { databaseAuthority } from '../../account/native-profile';
import { SCHEMA_DDL, SCHEMA_VERSION } from './schema';
import {
  shouldResetLegacyManagementSchema,
  type ManagementSchemaSnapshot,
} from './schema-compatibility';
import { environment } from '../../../../environments/environment';
import { MigrationRunner } from './migration-runner';
import { MIGRATION_REGISTRY } from './migrations';
import { nativeAccount } from '../../account/native-account';
import { isWorkspaceWrite } from '../../account/workspace-snapshot';

const DB_NAME = environment.dbName.replace(/\.db$/, '');
const DB_ENCRYPTED = false;
const DB_MODE = 'no-encryption';
const DB_READONLY = false;

type Primitive = string | number | boolean | null;
type SqlParam = Primitive | Uint8Array;

export class NativeDatabase extends Database {
  private readonly sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private initPromise: Promise<void> | null = null;
  private transactionDepth = 0;
  override get hasActiveTransaction(): boolean {
    return this.transactionDepth > 0;
  }
  private workspaceTransaction = false;

  constructor(
    private readonly name = DB_NAME,
    private readonly ownerId?: string,
    private readonly generation?: string,
    private readonly sharedInDocument = false,
  ) {
    super();
  }

  override initialize(): Promise<void> {
    if (!this.initPromise) return this.beginInitialization();
    return this.sharedInDocument ? this.checkOpen(this.initPromise) : this.initPromise;
  }

  private beginInitialization(): Promise<void> {
    const pending = this.doInitialize().catch((error: unknown) => {
      if (this.initPromise === pending) {
        this.db = null;
        this.initPromise = null;
      }
      throw error;
    });
    this.initPromise = pending;
    return pending;
  }

  private async checkOpen(pending: Promise<void>): Promise<void> {
    await pending;
    if (this.initPromise !== pending) return this.initialize();
    const existing = this.db!;
    const state = await existing.isDBOpen().catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'UNIMPLEMENTED')
        return null;
      throw error;
    });
    if (state && !state.result && this.initPromise === pending) {
      if (this.hasActiveTransaction) throw Error('Database closed during the active transaction.');
      this.db = null;
      return this.beginInitialization();
    }
    await (this.initPromise ?? this.beginInitialization());
  }

  override async accountWriter(): Promise<Database> {
    await this.initialize();
    if (this.hasActiveTransaction) return this;
    const connection = this.db!;
    if (!this.hasActiveTransaction && (await connection.isTransactionActive()).result) {
      return new BorrowedWriter(connection, () => this.scheduleWorkspace(true));
    }
    return this;
  }

  private async doInitialize(): Promise<void> {
    try {
      const nativeConnection = new SQLiteDBConnection(this.name, DB_READONLY, CapacitorSQLite);
      const nativeState = await nativeConnection.isDBOpen().catch(() => null);
      const owner = this.ownerId;
      if (
        owner &&
        (await adoptAccountDatabase(
          this.name,
          owner,
          nativeState?.result ? nativeConnection : null,
          SCHEMA_VERSION,
          () => databaseAuthority(owner),
          this.generation,
        ))
      ) {
        this.db = nativeConnection;
        this.workspacePrepared = true;
        return;
      }
      const prepared = await this.prepareRustDatabase();
      this.db = nativeState
        ? nativeConnection
        : await this.sqlite.createConnection(
            this.name,
            DB_ENCRYPTED,
            DB_MODE,
            SCHEMA_VERSION,
            DB_READONLY,
          );

      if (!nativeState?.result) await this.db.open();
      await this.db.execute('PRAGMA foreign_keys = ON;', false);
      if (prepared) {
        this.workspacePrepared = true;
        return;
      }
      if (!nativeState) {
        try {
          await this.db.query('PRAGMA journal_mode = WAL;');
        } catch (err) {
          console.warn('[NativeDatabaseService] WAL not enabled:', err);
        }
      }

      const currentVersion = await this.readUserVersion();
      if (currentVersion === 0 && (await this.isDatabaseEmpty())) {
        // F-013 fix: applySchema() installs the v1 base DDL only. We must NOT
        // jump user_version straight to SCHEMA_VERSION — the v2/v3/v4 ALTER
        // migrations would never run on a fresh install, leaving the DB at v1
        // shape with user_version lying about it. Set version to 1 here, then
        // let MigrationRunner replay v2..vN.
        await this.applySchema();
        await this.setUserVersion(1);
      }

      await this.resetLegacyManagementSchemaIfNeeded(await this.readUserVersion());
      await new MigrationRunner(this, MIGRATION_REGISTRY).run();
    } catch (err) {
      console.error('[NativeDatabaseService] initialize failed', err);
      throw new Error(
        `Native database initialization failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async prepareRustDatabase(): Promise<boolean> {
    if (!this.ownerId) return false;
    try {
      const reply = await nativeAccount.initializeDatabase({
        ownerId: this.ownerId,
        database: this.name,
      });
      if (
        reply.ownerId !== this.ownerId ||
        reply.database !== this.name ||
        reply.version !== SCHEMA_VERSION
      ) {
        throw new Error('Unexpected database initialization result.');
      }
      return true;
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'UNIMPLEMENTED' || code === 'database_native_unavailable') return false;
      throw error;
    }
  }

  private async readUserVersion(): Promise<number> {
    const [{ user_version = 0 } = { user_version: 0 }] = await this.query<{ user_version: number }>(
      'PRAGMA user_version;',
    );
    return user_version;
  }

  private async isDatabaseEmpty(): Promise<boolean> {
    const [{ count = 0 } = { count: 0 }] = await this.query<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM sqlite_master
       WHERE type IN ('table', 'view', 'index', 'trigger')
         AND name NOT LIKE 'sqlite_%'
         AND name != 'android_metadata'`,
    );
    return count === 0;
  }

  private async applySchema(): Promise<void> {
    const statements = SCHEMA_DDL.map((ddl) => ({ statement: ddl, values: [] as SqlParam[] }));
    const res = await this.db!.executeSet(statements);
    if ((res.changes?.changes ?? 0) < 0) {
      throw new Error('Schema application returned error code');
    }
  }

  private async setUserVersion(version: number): Promise<void> {
    await this.db!.execute(`PRAGMA user_version = ${version};`, false);
  }

  private async resetLegacyManagementSchemaIfNeeded(currentVersion: number): Promise<void> {
    const snapshot = await this.readManagementSchemaSnapshot(currentVersion);
    if (!shouldResetLegacyManagementSchema(snapshot)) {
      return;
    }

    console.warn('[NativeDatabaseService] resetting legacy management schema before applying v1');
    await this.db!.execute('DROP VIEW IF EXISTS dish_with_totals;', false);
    await this.db!.execute('DROP TABLE IF EXISTS dish_ingredient;', false);
    await this.db!.execute('DROP TABLE IF EXISTS dish;', false);
    await this.db!.execute('DROP TABLE IF EXISTS ingredient;', false);
  }

  private async readManagementSchemaSnapshot(
    userVersion: number,
  ): Promise<ManagementSchemaSnapshot> {
    return {
      userVersion,
      ingredientColumns: await this.readTableColumns('ingredient'),
      dishColumns: await this.readTableColumns('dish'),
      dishIngredientColumns: await this.readTableColumns('dish_ingredient'),
    };
  }

  private async readTableColumns(tableName: string): Promise<string[]> {
    const rows = await this.query<{ name?: string }>(`PRAGMA table_info(${tableName});`);
    return rows.map((row) => row.name).filter((name): name is string => typeof name === 'string');
  }

  override async execute(sql: string, params?: unknown[]): Promise<void> {
    this.ensureDb();
    const changesWorkspace = !!this.ownerId && isWorkspaceWrite(sql);
    const outsideTransaction = this.transactionDepth === 0;
    if (changesWorkspace && (outsideTransaction || !this.workspaceTransaction)) {
      if (!outsideTransaction) this.workspaceTransaction = true;
      await this.scheduleWorkspace(true);
    }
    await this.db!.run(sql, (params as SqlParam[]) ?? [], this.transactionDepth === 0);
    if (changesWorkspace && outsideTransaction) await this.scheduleWorkspace(false);
  }

  override async executeAtomically(statements: DatabaseStatement[]): Promise<void> {
    this.ensureDb();
    if (this.transactionDepth !== 0) throw new Error('Database is busy.');
    const changesWorkspace =
      !!this.ownerId && statements.some(({ statement }) => isWorkspaceWrite(statement));
    if (changesWorkspace) await this.scheduleWorkspace(true);
    await this.db!.executeSet(statements, true);
    if (changesWorkspace) await this.scheduleWorkspace(false);
  }

  override async withTransaction<T>(callback: () => Promise<T>): Promise<T> {
    this.ensureDb();
    const isOuterTransaction = this.transactionDepth === 0;
    // BUG FIX: pass `transaction=false` for BEGIN/COMMIT/ROLLBACK so the
    // capacitor-sqlite plugin does NOT auto-wrap them in its own implicit
    // transaction (which would auto-commit BEGIN immediately, leaving no
    // active transaction for subsequent INSERTs and breaking COMMIT/ROLLBACK
    // with "no current transaction").
    this.transactionDepth += 1;
    try {
      if (isOuterTransaction) {
        await this.db!.execute('BEGIN TRANSACTION;', false);
      }
      const result = await callback();
      if (isOuterTransaction) {
        await this.db!.execute('COMMIT;', false);
      }
      this.transactionDepth -= 1;
      if (isOuterTransaction && this.workspaceTransaction) {
        this.workspaceTransaction = false;
        await this.scheduleWorkspace(false);
      }
      return result;
    } catch (error) {
      if (isOuterTransaction) {
        try {
          await this.db!.execute('ROLLBACK;', false);
        } catch {
          // ROLLBACK can fail if BEGIN never took effect; swallow so
          // the original error propagates.
        }
      }
      this.transactionDepth = Math.max(0, this.transactionDepth - 1);
      if (isOuterTransaction) this.workspaceTransaction = false;
      throw error;
    }
  }

  override async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
    this.ensureDb();
    const res = await this.db!.query(sql, (params as SqlParam[]) ?? []);
    return (res.values ?? []) as T[];
  }

  private async scheduleWorkspace(guard: boolean): Promise<void> {
    if (!this.ownerId) return;
    await nativeAccount.enqueue({ guard, ownerId: this.ownerId }).catch(() => {
      console.warn('[Sync] Could not schedule work. The periodic task will retry.');
    });
  }

  private ensureDb(): void {
    if (!this.db) {
      throw new Error('NativeDatabaseService: not initialized. Call initialize() first.');
    }
  }
}
