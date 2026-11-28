import type { Database } from '../services/database/database';
import type { DishListItem, IngredientModel } from '../models/management.model';
import type { CreateIngredientInput, UpdateIngredientInput } from './ingredient.repository';
import { DISH_PER_SERVING } from './dish-per-serving.sql';

const editable = ['name', 'category', 'calories', 'protein', 'carbs', 'fat', 'fiber'] as const;
const editableColumns = new Set<string>(editable);

export function ingredientRow(db: Database, id: string): Promise<IngredientModel | null> {
  return db.getOne<IngredientModel>('SELECT * FROM ingredient WHERE id = ?', [id]);
}
export async function insertIngredientRow(
  db: Database,
  id: string,
  data: CreateIngredientInput,
): Promise<void> {
  await db.execute(
    'INSERT INTO ingredient (id, name, category, calories, protein, carbs, fat, fiber, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, ...editable.map((key) => data[key]), data.source],
  );
}
export async function updateIngredientRow(
  db: Database,
  id: string,
  data: UpdateIngredientInput,
): Promise<void> {
  const values: unknown[] = [];
  const fields: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || key === 'source') continue;
    if (!editableColumns.has(key))
      throw Error(`IngredientRepository: update field '${key}' is not allowed.`);
    fields.push(key + ' = ?');
    values.push(value);
  }
  fields.push('source = ?');
  values.push('manual', id);
  await db.execute(
    `UPDATE ingredient SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
    values,
  );
}
export function dishesUsingIngredientRows(db: Database, id: string): Promise<DishListItem[]> {
  return db.query<DishListItem>(
    `SELECT DISTINCT d.* FROM ${DISH_PER_SERVING} d
    INNER JOIN dish_ingredient di ON di.dish_id = d.id WHERE di.ingredient_id = ?
    ORDER BY d.name COLLATE NOCASE ASC`,
    [id],
  );
}
