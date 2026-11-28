import { environment } from '../../../../../environments/environment';
import { accountData, type DataPort } from '../../../../core/account/bound-data';
import { nativeAccount } from '../../../../core/account/native-account';
import {
  nativeCatalogPort,
  type CatalogDataCommand,
} from '../../../../core/account/native-catalog-port';
import { databaseAuthority } from '../../../../core/account/native-profile';
import type { DishListItem, IngredientModel } from '../../../../core/models/management.model';
import {
  dishRows,
  ingredientRows,
  listReferences,
  removeListRow,
  type ManagementTab,
} from '../../../../core/repositories/management-list-rows';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import type { Database } from '../../../../core/services/database/database';
import { documentAccountDatabase } from '../../../../core/services/database/document-account-database';

export interface ManagementLease {
  ownerId: string;
  generation: string;
  isCurrent(): boolean;
  expire?(): void;
  identity?(): Promise<AccountReply>;
}
export interface ManagementData {
  list(tab: ManagementTab, query: string): Promise<(IngredientModel | DishListItem)[]>;
  count(tab: ManagementTab, id: string): Promise<number>;
  exists(tab: ManagementTab, id: string): Promise<boolean>;
  remove(tab: ManagementTab, id: string): Promise<void>;
}
export interface ManagementPlatform {
  authority: typeof databaseAuthority;
  catalogRead: typeof nativeAccount.catalogRead;
  catalog: DataPort<CatalogDataCommand>;
  writer(lease: ManagementLease): Promise<Database>;
}
export const androidManagementPlatform: ManagementPlatform = {
  authority: databaseAuthority,
  catalogRead: (args) => nativeAccount.catalogRead(args),
  catalog: nativeCatalogPort,
  writer: (lease) =>
    documentAccountDatabase(
      environment.dbName.replace(/\.db$/, '') + '_' + lease.ownerId,
      lease.ownerId,
      lease.generation,
    ).accountWriter(),
};

export function managementData(
  lease: ManagementLease,
  platform = androidManagementPlatform,
): ManagementData {
  const actor = { id: lease.ownerId };
  const guard = (): void => {
    if (!lease.isCurrent() || !lease.ownerId || !lease.generation)
      throw Error('Catalog account changed.');
  };
  const check = async (): Promise<void> => {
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
  };
  const current = (): { id: string } | null => (lease.isCurrent() ? actor : null);
  async function read(
    tab: ManagementTab,
    query: string,
    id?: string,
  ): Promise<(IngredientModel | DishListItem)[] | number> {
    await check();
    const db = await platform.writer(lease);
    guard();
    if (!db.hasActiveTransaction) {
      if (tab === 'ingredients') {
        const command =
          id !== undefined
            ? { op: 'countDishReferences' as const, id }
            : query
              ? { op: 'searchByName' as const, query }
              : { op: 'list' as const };
        try {
          const reply = await platform.catalogRead({ ownerId: lease.ownerId, command });
          await check();
          if (
            reply.ownerId !== lease.ownerId ||
            reply.op !== command.op ||
            !Object.hasOwn(reply, 'value')
          )
            throw Error('Unexpected catalog reply.');
          if (!(await db.accountWriter()).hasActiveTransaction) {
            if (id !== undefined && typeof reply.value === 'number') return reply.value;
            if (id === undefined && Array.isArray(reply.value)) return reply.value;
            throw Error('Invalid catalog data.');
          }
        } catch (e) {
          guard();
          const code = e && typeof e === 'object' && 'code' in e ? e.code : null;
          if (code !== 'UNIMPLEMENTED' && code !== 'catalog_native_unavailable') throw e;
        }
      } else {
        const command =
          id !== undefined
            ? { op: 'countPlannedDishReferences' as const, id }
            : query
              ? { op: 'searchDishes' as const, query }
              : { op: 'listDishes' as const };
        const result = await accountData<unknown, typeof command>(
          current,
          command,
          platform.catalog,
          'catalog',
          lease.generation,
        );
        await check();
        if (result.native && !(await db.accountWriter()).hasActiveTransaction) {
          if (id !== undefined && typeof result.value === 'number') return result.value;
          if (id === undefined && Array.isArray(result.value))
            return result.value as DishListItem[];
          throw Error('Invalid catalog data.');
        }
      }
    }
    await check();
    const writer = await db.accountWriter();
    guard();
    const rows =
      id !== undefined
        ? await listReferences(writer, tab, id)
        : tab === 'ingredients'
          ? await ingredientRows(writer, query || undefined)
          : await dishRows(writer, query || undefined);
    await check();
    return rows;
  }
  return {
    list: async (tab, query) => {
      const rows = await read(tab, query.trim());
      if (!Array.isArray(rows)) throw Error('Invalid catalog list.');
      await check();
      return rows;
    },
    count: async (tab, id) => {
      const n = await read(tab, '', id);
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
        throw Error('Invalid reference count.');
      await check();
      return n;
    },
    exists: async (tab, id) => {
      await check();
      const db = await platform.writer(lease);
      if (!db.hasActiveTransaction) {
        let value: unknown,
          reported = false;
        if (tab === 'ingredients') {
          try {
            const answer = await platform.catalogRead({
              ownerId: lease.ownerId,
              command: { op: 'getById', id },
            });
            if (
              answer.ownerId !== lease.ownerId ||
              answer.op !== 'getById' ||
              !Object.hasOwn(answer, 'value')
            )
              throw Error('Unexpected catalog reply.');
            reported = true;
            value = answer.value;
          } catch (e) {
            const code = e && typeof e === 'object' && 'code' in e ? e.code : null;
            if (code !== 'UNIMPLEMENTED' && code !== 'catalog_native_unavailable') throw e;
          }
        } else {
          const cmd = { op: 'getRecipe' as const, id },
            answer = await accountData<unknown, typeof cmd>(
              current,
              cmd,
              platform.catalog,
              'catalog',
              lease.generation,
            );
          if (answer.native) {
            reported = true;
            value = answer.value;
          }
        }
        if (reported && !(await db.accountWriter()).hasActiveTransaction) {
          await check();
          if (value === null) return false;
          if (typeof value === 'object' && value && 'id' in value && value.id === id) return true;
          throw Error('Invalid catalog item.');
        }
      }
      await check();
      const writer = await db.accountWriter(),
        item = await writer.getOne<{ id: string }>(
          tab === 'ingredients'
            ? 'SELECT id FROM ingredient WHERE id=?'
            : 'SELECT id FROM dish WHERE id=?',
          [id],
        );
      await check();
      return item !== null;
    },
    remove: async (tab, id) => {
      guard();
      const db = await platform.writer(lease);
      guard();
      if (!db.hasActiveTransaction) {
        const command =
          tab === 'ingredients'
            ? { op: 'deleteIngredient' as const, id }
            : { op: 'deleteRecipe' as const, id };
        const result = await accountData<null, typeof command>(
          current,
          command,
          platform.catalog,
          'catalog',
          lease.generation,
          'empty-receipt',
        );
        guard();
        if (result.native) return;
      }
      await check();
      const writer = await db.accountWriter();
      await writer.withTransaction(async () => {
        await check();
        await removeListRow(writer, tab, id);
        await check();
      });
    },
  };
}
