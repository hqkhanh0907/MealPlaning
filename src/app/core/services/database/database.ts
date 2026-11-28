/**
 * Abstract Database Service — HealthMate AI
 *
 * Provides a platform-agnostic interface for SQLite operations.
 * Two concrete implementations:
 *   - WebDatabaseService  — sql.js WASM (web / tests)
 *   - NativeDatabaseService — @capacitor-community/sqlite (Android)
 */
export interface DatabaseStatement {
  statement: string;
  values: (string | number | null)[];
}

export abstract class Database {
  abstract readonly hasActiveTransaction: boolean;
  accountWriter(): Promise<Database> {
    return Promise.resolve(this);
  }
  protected workspacePrepared = false;
  get workspaceSchemaReady(): boolean {
    return this.workspacePrepared;
  }

  /**
   * Initialize the database: open connection, run schema DDL + migrations.
   * Must be called once at app startup before any queries.
   */
  abstract initialize(): Promise<void>;

  /**
   * Execute a write statement (INSERT, UPDATE, DELETE, DDL).
   * @param sql   SQL string with `?` placeholders
   * @param params  Ordered parameter values
   */
  abstract execute(sql: string, params?: unknown[]): Promise<void>;

  /**
   * Run multiple statements atomically when the underlying engine supports it.
   */
  abstract withTransaction<T>(callback: () => Promise<T>): Promise<T>;

  executeAtomically(statements: DatabaseStatement[]): Promise<void> {
    return this.withTransaction(async () => {
      for (const { statement, values } of statements) await this.execute(statement, values);
    });
  }

  /**
   * Query rows and return them as an array of T.
   * Returns empty array if no rows match.
   */
  abstract query<T>(sql: string, params?: unknown[]): Promise<T[]>;

  /**
   * Query a single row. Returns null if no row matches.
   */
  async getOne<T>(sql: string, params?: unknown[]): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }
}
