import type { ApplyRecipeIngredients } from '../../../../core/account/native-catalog-port';
import type {
  DishWithIngredients,
  CreateDishInput,
} from '../../../../core/repositories/dish.repository';
import type { CreateDishIngredientInput } from '../../../../core/repositories/dish-ingredient.repository';
import {
  recipeLinksFromDb,
  insertRecipeLinks,
  removeRecipeLinks,
  recipeRow,
  recipeByName,
  writeRecipeRow,
  recentlyUsedIngredients,
} from '../../../../core/repositories/recipe-editor-rows';
import { insertIngredientRow } from '../../../../core/repositories/ingredient-editor-rows';
import type { IngredientModel, DishListItem } from '../../../../core/models/management.model';
import { normalize } from '../../../../core/utils/fuzzy-match';
import {
  androidManagementPlatform,
  managementData,
  type ManagementLease,
} from '../standalone/data';
import { editorDatabase } from './editor-database';
export interface Applied {
  dishIngredients: CreateDishIngredientInput[];
  createdIngredientIds: string[];
}
export interface WriteDraft {
  data: CreateDishInput;
  items: CreateDishIngredientInput[];
}
type Proposed = ApplyRecipeIngredients['items'][number];
type NewProposal = Extract<Proposed, { newId: string }>;
export type Choice =
  | Extract<Proposed, { id: string }>
  | Omit<Extract<Proposed, { newId: string }>, 'newId'>;
function proposalContents(v: NewProposal['new']): string {
  return JSON.stringify([
    v.name,
    v.category,
    v.caloriesPer100g,
    v.proteinPer100g,
    v.carbsPer100g,
    v.fatPer100g,
    v.fiberPer100g,
  ]);
}
function storedContents(v: IngredientModel): string {
  return JSON.stringify([v.name, v.category, v.calories, v.protein, v.carbs, v.fat, v.fiber]);
}
export interface RecipeData {
  get(id: string): Promise<DishWithIngredients | null>;
  options(): Promise<{ all: IngredientModel[] | null; recent: IngredientModel[] }>;
  findDish(name: string): Promise<DishListItem | null>;
  count(id: string): Promise<number>;
  remove(id: string): Promise<void>;
  save(existing: string | null, id: string, draft: WriteDraft): Promise<DishWithIngredients>;
  apply(choices: Choice[]): Promise<Applied>;
}
function recipeContents(
  data: CreateDishInput,
  items: readonly CreateDishIngredientInput[],
): string {
  return JSON.stringify([
    data.name,
    data.description,
    data.type,
    data.servings,
    data.image_url,
    data.meal_tag ?? null,
    items.map((item, i) => [item.ingredient_id, item.gram_weight, item.sort_order ?? i]),
  ]);
}
export function recipeEditorData(
  lease: ManagementLease,
  platform = androidManagementPlatform,
): RecipeData {
  const sql = editorDatabase(lease, platform);
  let attempted: { id: string; contents: string; lastConfirmed: string | null } | undefined;
  const uncertainIngredients = new Map<string, string>();
  const catalog = managementData(lease, platform);
  const get = (id: string): Promise<DishWithIngredients | null> =>
    sql.query<DishWithIngredients | null>({ op: 'getRecipe', id }, (db) =>
      recipeRow(db, id, () => recipeLinksFromDb(db, id)),
    );
  async function readIngredients(ids?: readonly string[]): Promise<IngredientModel[]> {
    if (ids && !ids.length) return [];
    const command = ids
      ? { op: 'findByIds' as const, ids }
      : { op: 'findRecentlyUsed' as const, limit: 5 };
    const db = await sql.writer();
    if (!db.hasActiveTransaction) {
      try {
        const result = await platform.catalogRead({
          ownerId: lease.ownerId,
          command,
        });
        await sql.verify();
        if (
          result.ownerId !== lease.ownerId ||
          result.op !== command.op ||
          !Array.isArray(result.value)
        )
          throw Error(ids ? 'Invalid ingredient readback.' : 'Invalid recent ingredient reply.');
        if (!(await db.accountWriter()).hasActiveTransaction) {
          sql.guard();
          return result.value;
        }
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
        if (code !== 'UNIMPLEMENTED' && code !== 'catalog_native_unavailable') throw err;
      }
    }
    await sql.verify();
    const local = await db.accountWriter();
    const rows = ids
      ? await local.query<IngredientModel>(
          `SELECT * FROM ingredient WHERE id IN (${ids.map(() => '?').join(',')})`,
          [...ids],
        )
      : await recentlyUsedIngredients(local, 5);
    await sql.verify();
    return rows;
  }
  return {
    get,
    async options() {
      const [list, mru] = await Promise.allSettled([
        catalog.list('ingredients', ''),
        readIngredients(),
      ]);
      await sql.verify();
      return {
        all: list.status === 'fulfilled' ? (list.value as IngredientModel[]) : null,
        recent: mru.status === 'fulfilled' ? mru.value : [],
      };
    },
    findDish: (name: string) =>
      sql.query<DishListItem | null>({ op: 'findDishByName', name }, (db) =>
        recipeByName(db, name),
      ),
    count: (id: string) => catalog.count('dishes', id),
    remove: (id: string) => catalog.remove('dishes', id),
    async save(existing: string | null, proposedId: string, draft: WriteDraft) {
      const id = existing ?? proposedId,
        { data, items } = draft;
      if (!items.length) throw Error('Dish must contain at least one ingredient.');
      const contents = recipeContents(data, items);
      let editing = !!existing;
      let lastConfirmed: string | null = null;
      if (attempted?.id === id) {
        const stored = await get(id);
        if (stored) {
          const previous = recipeContents(stored, stored.ingredients);
          if (previous === contents) {
            attempted = undefined;
            return stored;
          }
          if (!existing && previous !== attempted.contents && previous !== attempted.lastConfirmed)
            throw Error('Món vừa thay đổi. Hãy mở lại món để tiếp tục.');
          lastConfirmed = previous;
          editing = true;
        } else if (attempted.lastConfirmed !== null) {
          throw Error('Không tìm thấy món đã lưu.');
        }
      }
      attempted = { id, contents, lastConfirmed };
      await sql.write(
        { op: editing ? 'updateRecipe' : 'insertRecipe', id, data, items },
        'empty-receipt',
        async (db) => {
          await writeRecipeRow(
            db,
            editing,
            id,
            data,
            () => insertRecipeLinks(db, id, items),
            () => removeRecipeLinks(db, id),
          );
          return null;
        },
      );
      attempted.lastConfirmed = contents;
      const item = await get(id);
      if (!item) throw Error('Missing saved recipe.');
      attempted = undefined;
      return item;
    },
    async apply(choices: Choice[]): Promise<Applied> {
      const available = Array.from(uncertainIngredients);
      const items: ApplyRecipeIngredients['items'] = choices.map((row) => {
        if (!('new' in row)) return row;
        const contents = proposalContents(row.new);
        const match = available.findIndex(([, value]) => value === contents);
        const newId = match >= 0 ? available.splice(match, 1)[0][0] : crypto.randomUUID();
        return { ...row, newId };
      });
      const proposed = items.filter((row): row is NewProposal => 'new' in row);
      const ids = new Set([...uncertainIngredients.keys(), ...proposed.map((row) => row.newId)]);
      const existing = await readIngredients(Array.from(ids));
      const restored = new Set<string>();
      for (const row of existing) {
        if (row.source !== 'ai' || uncertainIngredients.get(row.id) !== storedContents(row))
          throw Error('Nguyên liệu đề xuất đã thay đổi. Hãy mở lại trước khi áp dụng.');
        restored.add(row.id);
      }
      const recovered = Array.from(uncertainIngredients.keys()).filter((id) => restored.has(id));
      for (const row of proposed) uncertainIngredients.set(row.newId, proposalContents(row.new));
      const applied = await sql.write<Applied>(
        { op: 'applyRecipeIngredients', items },
        'binding',
        async (db) => {
          const createdIngredientIds: string[] = [],
            dishIngredients: CreateDishIngredientInput[] = [];
          for (const row of items) {
            let id: string;
            if ('id' in row) id = row.id;
            else {
              const lookup = normalize(row.new.name);
              const existing = lookup
                ? (await db.query<IngredientModel>('SELECT * FROM ingredient')).find(
                    (i) => normalize(i.name) === lookup,
                  )
                : null;
              if (existing) id = existing.id;
              else {
                id = row.newId;
                const v = row.new;
                await insertIngredientRow(db, id, {
                  name: v.name,
                  category: v.category,
                  calories: v.caloriesPer100g,
                  protein: v.proteinPer100g,
                  carbs: v.carbsPer100g,
                  fat: v.fatPer100g,
                  fiber: v.fiberPer100g,
                  source: 'ai',
                });
                createdIngredientIds.push(id);
              }
            }
            dishIngredients.push({
              ingredient_id: id,
              gram_weight: row.grams,
              sort_order: dishIngredients.length,
            });
          }
          return { createdIngredientIds, dishIngredients };
        },
      );
      if (
        !Array.isArray(applied?.dishIngredients) ||
        !Array.isArray(applied.createdIngredientIds) ||
        applied.createdIngredientIds.some((id) => !uncertainIngredients.has(id))
      )
        throw Error('Invalid recipe ingredient receipt.');
      uncertainIngredients.clear();
      return {
        ...applied,
        createdIngredientIds: Array.from(new Set([...recovered, ...applied.createdIngredientIds])),
      };
    },
  };
}
