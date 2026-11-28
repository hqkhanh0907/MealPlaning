import type { Database } from '../services/database/database';
import type { DishListItem, IngredientModel } from '../models/management.model';
import { normalize } from '../utils/fuzzy-match';
import { DISH_PER_SERVING } from './dish-per-serving.sql';

export type ManagementTab = 'ingredients' | 'dishes';

export async function ingredientRows(db: Database, query?: string): Promise<IngredientModel[]> {
  if (query === undefined)
    return db.query<IngredientModel>('SELECT * FROM ingredient ORDER BY name COLLATE NOCASE ASC');
  const term = normalize(query);
  const rows = await db.query<IngredientModel & { direct_match: number }>(
    'SELECT *, name LIKE ? AS direct_match FROM ingredient ORDER BY name COLLATE NOCASE ASC',
    [`%${query}%`],
  );
  const matches: IngredientModel[] = [];
  for (const { direct_match, ...item } of rows)
    if (direct_match || (term && normalize(item.name).includes(term))) matches.push(item);
  return matches;
}
export function dishRows(db: Database, query?: string): Promise<DishListItem[]> {
  return query === undefined
    ? db.query<DishListItem>(`SELECT * FROM ${DISH_PER_SERVING} ORDER BY name COLLATE NOCASE ASC`)
    : db.query<DishListItem>(
        `SELECT * FROM ${DISH_PER_SERVING} WHERE name LIKE ? ORDER BY name COLLATE NOCASE ASC`,
        [`%${query}%`],
      );
}
export async function listReferences(
  db: Database,
  tab: ManagementTab,
  id: string,
): Promise<number> {
  const sql =
    tab === 'ingredients'
      ? 'SELECT COUNT(*) AS ref_count FROM dish_ingredient WHERE ingredient_id = ?'
      : 'SELECT COUNT(*) AS ref_count FROM planned_dish WHERE dish_id = ?';
  return (await db.getOne<{ ref_count: number }>(sql, [id]))?.ref_count ?? 0;
}
export function removeListRow(db: Database, tab: ManagementTab, id: string): Promise<void> {
  return db.execute(
    tab === 'ingredients' ? 'DELETE FROM ingredient WHERE id = ?' : 'DELETE FROM dish WHERE id = ?',
    [id],
  );
}
