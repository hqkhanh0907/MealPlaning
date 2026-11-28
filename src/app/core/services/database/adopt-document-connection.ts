import type { SQLiteDBConnection } from '@capacitor-community/sqlite';

const connections = new Map<string, Promise<void>>();

export function adoptDocumentConnection(
  name: string,
  connection: Pick<SQLiteDBConnection, 'isTransactionActive' | 'execute'> | null,
): Promise<void> {
  const adopted = connections.get(name);
  if (adopted) return adopted;
  // Only the first service in this document can own an abandoned transaction from its predecessor.
  const adoption = (async () => {
    if (connection && (await connection.isTransactionActive()).result) {
      await connection.execute('ROLLBACK;', false);
    }
  })().catch((error: unknown) => {
    connections.delete(name);
    throw error;
  });
  connections.set(name, adoption);
  return adoption;
}
