import { v4 as uuid } from 'uuid';
import type { Database } from '../services/database/database';
import type {
  DishListItem,
  DishModel,
  DishIngredientModel,
  IngredientModel,
} from '../models/management.model';
import type { CreateDishInput, DishWithIngredients } from './dish.repository';
import type { CreateDishIngredientInput } from './dish-ingredient.repository';
import { DISH_PER_SERVING } from './dish-per-serving.sql';

export function recipeLinksFromDb(db: Database, id: string): Promise<DishIngredientModel[]> {
  return db.query(
    'SELECT * FROM dish_ingredient WHERE dish_id = ? ORDER BY sort_order ASC, rowid ASC',
    [id],
  );
}
export async function insertRecipeLinks(
  db: Database,
  id: string,
  items: CreateDishIngredientInput[],
): Promise<void> {
  for (const [index, item] of items.entries()) {
    if (!Number.isFinite(item.gram_weight) || item.gram_weight <= 0)
      throw Error(
        `Invalid gram_weight for ingredient '${item.ingredient_id}': ${item.gram_weight}`,
      );
    await db.execute(
      'INSERT INTO dish_ingredient (id, dish_id, ingredient_id, gram_weight, sort_order) VALUES (?, ?, ?, ?, ?)',
      [uuid(), id, item.ingredient_id, item.gram_weight, item.sort_order ?? index],
    );
  }
}
export function removeRecipeLinks(db: Database, id: string): Promise<void> {
  return db.execute('DELETE FROM dish_ingredient WHERE dish_id = ?', [id]);
}
export async function recipeRow(
  db: Database,
  id: string,
  readLinks: () => Promise<DishIngredientModel[]>,
): Promise<DishWithIngredients | null> {
  const recipe = await db.getOne<DishListItem>(`SELECT * FROM ${DISH_PER_SERVING} WHERE id = ?`, [
    id,
  ]);
  return recipe ? { ...recipe, ingredients: await readLinks() } : null;
}
export async function recipeByName(db: Database, name: string): Promise<DishListItem | null> {
  return name.trim()
    ? db.getOne<DishListItem>(
        `SELECT * FROM ${DISH_PER_SERVING} WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1`,
        [name.trim()],
      )
    : null;
}
export async function writeRecipeRow(
  db: Database,
  editing: boolean,
  id: string,
  data: CreateDishInput,
  writeLinks: () => Promise<void>,
  removeLinks: () => Promise<void>,
): Promise<void> {
  let source = data.source;
  if (editing) {
    const existing = await db.getOne<DishModel>('SELECT * FROM dish WHERE id = ?', [id]);
    if (!existing) throw Error(`Dish '${id}' not found.`);
    source = existing.source === 'db' ? 'custom' : existing.source;
  }
  await db.withTransaction(async () => {
    const fields = [
      data.name,
      data.description,
      data.type,
      source,
      data.servings,
      data.image_url,
      data.meal_tag ?? null,
    ];
    if (editing) {
      await db.execute(
        "UPDATE dish SET name = ?, description = ?, type = ?, source = ?, servings = ?, image_url = ?, meal_tag = ?, updated_at = datetime('now') WHERE id = ?",
        [...fields, id],
      );
      await removeLinks();
    } else {
      await db.execute(
        'INSERT INTO dish (id, name, description, type, source, servings, image_url, meal_tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, ...fields],
      );
    }
    await writeLinks();
  });
}
export function recentlyUsedIngredients(db: Database, limit: number): Promise<IngredientModel[]> {
  return db.query(
    `SELECT i.* FROM ingredient i INNER JOIN (
 SELECT di.ingredient_id, MAX(COALESCE(d.updated_at, d.created_at)) AS last_used
 FROM dish_ingredient di INNER JOIN dish d ON d.id = di.dish_id GROUP BY di.ingredient_id
 ) recent ON recent.ingredient_id = i.id ORDER BY recent.last_used DESC LIMIT ?`,
    [limit],
  );
}
