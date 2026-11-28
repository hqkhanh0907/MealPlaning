import { accountData } from '../../../../core/account/bound-data';
import type { CatalogDataCommand } from '../../../../core/account/native-catalog-port';
import type { Database } from '../../../../core/services/database/database';
import { androidManagementPlatform, type ManagementLease } from '../standalone/data';

interface EditorDatabase {
  guard(): void;
  verify(): Promise<void>;
  writer(): Promise<Database>;
  query<T>(cmd: CatalogDataCommand, local: (db: Database) => Promise<T>): Promise<T>;
  write<T>(
    cmd: CatalogDataCommand,
    confirmation: 'binding' | 'empty-receipt',
    local: (db: Database) => Promise<T>,
  ): Promise<T>;
}
export function editorDatabase(
  lease: ManagementLease,
  platform = androidManagementPlatform,
): EditorDatabase {
  const owner = { id: lease.ownerId };
  const current = (): { id: string } | null => (lease.isCurrent() ? owner : null);
  function guard(): void {
    if (!current()) throw Error('Catalog account changed.');
  }
  async function verify(): Promise<void> {
    guard();
    const b = await platform.authority(lease.ownerId);
    guard();
    if (
      b.ownerId !== lease.ownerId ||
      b.generation !== lease.generation ||
      typeof b.reason !== 'string' ||
      b.reason === 'session_revoked'
    )
      throw Error('Catalog account changed.');
  }
  async function writer(): Promise<Database> {
    await verify();
    const db = await platform.writer(lease);
    guard();
    return db;
  }
  async function query<T>(
    cmd: CatalogDataCommand,
    local: (db: Database) => Promise<T>,
  ): Promise<T> {
    const db = await writer();
    if (!db.hasActiveTransaction) {
      const result = await accountData<T, CatalogDataCommand>(
        current,
        cmd,
        platform.catalog,
        'catalog',
        lease.generation,
      );
      await verify();
      if (result.native && !(await db.accountWriter()).hasActiveTransaction) {
        guard();
        return result.value;
      }
    }
    await verify();
    const v = await local(await db.accountWriter());
    await verify();
    return v;
  }
  async function write<T>(
    cmd: CatalogDataCommand,
    confirmation: 'binding' | 'empty-receipt',
    local: (db: Database) => Promise<T>,
  ): Promise<T> {
    const db = await writer();
    if (!db.hasActiveTransaction) {
      const result = await accountData<T, CatalogDataCommand>(
        current,
        cmd,
        platform.catalog,
        'catalog',
        lease.generation,
        confirmation,
      );
      guard();
      if (result.native) return result.value;
    }
    await verify();
    const borrowed = await db.accountWriter();
    const result = await borrowed.withTransaction(async () => {
      await verify();
      const v = await local(borrowed);
      await verify();
      return v;
    });
    guard();
    return result;
  }
  return { guard, verify, writer, query, write };
}
