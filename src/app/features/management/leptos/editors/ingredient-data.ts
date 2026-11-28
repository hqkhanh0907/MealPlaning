import { editorDatabase } from './editor-database';
import type { DishListItem, IngredientModel } from '../../../../core/models/management.model';
import {
  ingredientRow,
  insertIngredientRow,
  updateIngredientRow,
  dishesUsingIngredientRows,
} from '../../../../core/repositories/ingredient-editor-rows';
import type { CreateIngredientInput } from '../../../../core/repositories/ingredient.repository';
import {
  androidManagementPlatform,
  managementData,
  type ManagementLease,
} from '../standalone/data';

export interface IngredientData {
  get(id: string): Promise<IngredientModel | null>;
  list(): Promise<IngredientModel[]>;
  usedBy(id: string): Promise<DishListItem[]>;
  count(id: string): Promise<number>;
  save(editingId: string | null, id: string, draft: CreateIngredientInput): Promise<{ id: string }>;
  remove(id: string): Promise<void>;
}
function contents(row: CreateIngredientInput, source = row.source): string {
  return JSON.stringify([
    row.name,
    row.category,
    row.calories,
    row.protein,
    row.carbs,
    row.fat,
    row.fiber,
    source,
  ]);
}
export function ingredientEditorData(
  lease: ManagementLease,
  platform = androidManagementPlatform,
): IngredientData {
  const catalogue = managementData(lease, platform);
  const sql = editorDatabase(lease, platform);
  const { guard, verify, writer } = sql;
  let attempted:
    | { id: string; before: string | null; submitted: string; update: boolean }
    | undefined;
  async function get(id: string): Promise<IngredientModel | null> {
    const db = await writer();
    if (!db.hasActiveTransaction) {
      try {
        const reply = await platform.catalogRead({
          ownerId: lease.ownerId,
          command: { op: 'getById', id },
        });
        await verify();
        if (
          reply.ownerId !== lease.ownerId ||
          reply.op !== 'getById' ||
          !Object.hasOwn(reply, 'value')
        )
          throw Error('Invalid ingredient reply.');
        if (!(await db.accountWriter()).hasActiveTransaction) {
          guard();
          const row = reply.value;
          if (row === null) return null;
          if (typeof row !== 'object' || Array.isArray(row) || row.id !== id)
            throw Error('Invalid ingredient row.');
          return row;
        }
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
        if (code !== 'UNIMPLEMENTED' && code !== 'catalog_native_unavailable') throw err;
      }
    }
    await verify();
    const row = await ingredientRow(await db.accountWriter(), id);
    await verify();
    return row;
  }
  return {
    get,
    async list() {
      return (await catalogue.list('ingredients', '')) as IngredientModel[];
    },
    async usedBy(id) {
      const rows = await sql.query<DishListItem[]>({ op: 'dishesUsingIngredient', id }, (db) =>
        dishesUsingIngredientRows(db, id),
      );
      if (!Array.isArray(rows)) throw Error('Invalid dish list.');
      return rows;
    },
    count: (id) => catalogue.count('ingredients', id),
    remove: (id) => catalogue.remove('ingredients', id),
    async save(editingId, id, data) {
      const key = editingId ?? id;
      const stored = await get(key);
      const before = stored && contents(stored);
      let update = editingId !== null;
      if (attempted?.id === key) {
        if (before === attempted.submitted) {
          if (before === contents(data, attempted.update ? 'manual' : data.source)) {
            attempted = undefined;
            return { id: key };
          }
          update = true;
        } else if (before === attempted.before) {
          update = attempted.update;
        } else {
          throw Error('Nguyên liệu đã thay đổi. Hãy mở lại trước khi lưu.');
        }
      } else if (!update && stored) {
        throw Error('Mã nguyên liệu đã tồn tại.');
      }
      if (update && !stored) throw Error(`Ingredient '${key}' not found.`);
      const submission = {
        id: key,
        before,
        submitted: contents(data, update ? 'manual' : data.source),
        update,
      };
      attempted = submission;
      const cmd = update
        ? { op: 'updateIngredient' as const, id: key, data }
        : { op: 'insertIngredient' as const, id: key, data };
      const row = await sql.write<IngredientModel | null>(
        cmd,
        update ? 'empty-receipt' : 'binding',
        async (local) => {
          if (update) {
            if (!(await ingredientRow(local, key))) throw Error(`Ingredient '${key}' not found.`);
            await updateIngredientRow(local, key, data);
            return null;
          }
          await insertIngredientRow(local, key, data);
          return ingredientRow(local, key);
        },
      );
      if (!update && (row?.id !== key || contents(row) !== submission.submitted))
        throw Error('Invalid ingredient write receipt.');
      attempted = undefined;
      return { id: key };
    },
  };
}
