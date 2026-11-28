import type { SQLiteDBConnection } from '@capacitor-community/sqlite';

interface Adoption {
  generation?: string;
  pending: Promise<void>;
  schema?: { owner: string; generation: string; version: number; marker: string };
}
interface Authority {
  ownerId: string;
  generation: string;
  reason: string;
}
const connections = new Map<string, Adoption>();

export function adoptDocumentConnection(
  name: string,
  connection: Pick<SQLiteDBConnection, 'isTransactionActive' | 'execute'> | null,
  generation?: string,
  beforeRollback?: () => Promise<unknown>,
): Promise<void> {
  const previous = connections.get(name);
  if (previous && (generation === undefined || previous.generation === generation))
    return previous.pending;
  const record: Adoption = { generation, pending: Promise.resolve() };
  connections.set(name, record);
  record.pending = (async () => {
    if (previous) await previous.pending.catch(() => undefined);
    if (connection && (await connection.isTransactionActive()).result) {
      if (beforeRollback) await beforeRollback();
      if (connections.get(name) !== record) throw Error('Database account changed.');
      await connection.execute('ROLLBACK;', false);
    }
  })().catch((error: unknown) => {
    if (connections.get(name) === record) connections.delete(name);
    throw error;
  });
  return record.pending;
}

export async function recordPreparedAccountDatabase(
  name: string,
  owner: string,
  generation: string,
  version: number,
  connection: Pick<SQLiteDBConnection, 'execute'>,
): Promise<void> {
  const record = connections.get(name);
  if (!record || record.generation !== generation) throw Error('Database account changed.');
  const marker = crypto.randomUUID();
  // The TEMP view vanishes if Capacitor replaces the physical connection under the same database name.
  await connection.execute(
    `DROP VIEW IF EXISTS temp.healthmate_document_connection;
    CREATE TEMP VIEW healthmate_document_connection AS SELECT '${marker}' AS marker;`,
    false,
  );
  if (connections.get(name) !== record) throw Error('Database account changed.');
  record.schema = { owner, generation, version, marker };
}

export async function adoptAccountDatabase(
  name: string,
  owner: string,
  connection: Pick<SQLiteDBConnection, 'isTransactionActive' | 'execute' | 'query'> | null,
  version: number,
  readBinding: () => Promise<Authority>,
  expectedGeneration?: string,
): Promise<boolean> {
  const record = connections.get(name),
    proof = record?.schema;
  const verified = async (): Promise<Authority> => {
    const bound = await readBinding();
    if (
      bound.ownerId !== owner ||
      !bound.generation ||
      typeof bound.reason !== 'string' ||
      bound.reason === 'session_revoked' ||
      (expectedGeneration !== undefined && bound.generation !== expectedGeneration)
    )
      throw Error('Database account changed.');
    return bound;
  };
  let first: Authority;
  try {
    first = await verified();
  } catch (error) {
    const missing =
      error && typeof error === 'object' && 'code' in error && error.code === 'UNIMPLEMENTED';
    if (missing && !proof && (!connection || expectedGeneration === undefined)) {
      await adoptDocumentConnection(name, connection, expectedGeneration);
      return false;
    }
    throw error;
  }
  const latestRecord = connections.get(name);
  if (latestRecord !== record && latestRecord?.generation !== first.generation)
    throw Error('Database account changed.');
  if (!connection) {
    if (proof && connections.get(name) === record) connections.delete(name);
    await adoptDocumentConnection(name, null, first.generation);
    return false;
  }
  const unchanged = async (): Promise<void> => {
    if ((await verified()).generation !== first.generation)
      throw Error('Database account changed.');
  };
  await adoptDocumentConnection(name, connection, first.generation, unchanged);
  if (
    !proof ||
    proof.owner !== owner ||
    proof.generation !== first.generation ||
    proof.version !== version ||
    !(await connection.isTransactionActive()).result
  )
    return false;
  const marker = await connection.query(
    "SELECT 1 AS same_connection FROM sqlite_temp_master WHERE type='view' AND name='healthmate_document_connection' AND instr(sql, ?) > 0",
    [proof.marker],
  );
  if (marker.values?.[0]?.same_connection !== 1) return false;
  const actual = await connection.query('PRAGMA user_version');
  if (actual.values?.[0]?.user_version !== version) return false;
  const last = await verified();
  if (last.generation !== first.generation || connections.get(name) !== record)
    throw Error('Database account changed.');
  return true;
}
