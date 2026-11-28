import { inject, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { v4 as uuidv4 } from 'uuid';
import { CatalogRead, type CatalogCommand, type CatalogValue } from '../account/catalog-read';
import { CatalogWrite, type CatalogMutation } from '../account/catalog-write';
import type { IngredientModel } from '../models/management.model';
import { Database } from '../services/database/database';
import { normalize as normalizeForMatch } from '../utils/fuzzy-match';

/**
 * Ingredient repository — gram-only revision (schema v6).
 *
 * Tất cả nutrition lưu per-100g. Không còn unit/ingredient_unit JOIN.
 * Form/UI luôn nhập gram trực tiếp.
 */

export type IngredientListItem = IngredientModel;

export type CreateIngredientInput = Omit<IngredientModel, 'id' | 'created_at' | 'updated_at'>;

export type UpdateIngredientInput = Partial<CreateIngredientInput>;

type IngredientRow = IngredientModel;
type IngredientUpdateColumn = Exclude<keyof CreateIngredientInput, 'source'>;

const INGREDIENT_UPDATE_COLUMNS = new Set<string>([
  'name',
  'category',
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
]);

@Injectable({ providedIn: 'root' })
export class IngredientRepository {
  private readonly db = inject(Database);
  private readonly native = Capacitor.getPlatform() === 'android' ? inject(CatalogRead) : null;
  private readonly writer = Capacitor.getPlatform() === 'android' ? inject(CatalogWrite) : null;

  private write<T>(command: CatalogMutation, local: () => Promise<T>): Promise<T> {
    return this.writer ? this.writer.run(this.db, command, local) : local();
  }

  private read<C extends CatalogCommand>(
    command: C,
    local: () => Promise<CatalogValue<C>>,
  ): Promise<CatalogValue<C>> {
    return this.native ? this.native.run(this.db, command, local) : local();
  }

  async list(): Promise<IngredientListItem[]> {
    return this.read({ op: 'list' }, () =>
      this.db.query<IngredientRow>('SELECT * FROM ingredient ORDER BY name COLLATE NOCASE ASC'),
    );
  }

  async searchByName(query: string): Promise<IngredientListItem[]> {
    return this.read({ op: 'searchByName', query }, async () => {
      const term = normalizeForMatch(query);
      const rows = await this.db.query<IngredientRow & { direct_match: number }>(
        'SELECT *, name LIKE ? AS direct_match FROM ingredient ORDER BY name COLLATE NOCASE ASC',
        [`%${query}%`],
      );
      const matches: IngredientListItem[] = [];
      for (const { direct_match, ...ingredient } of rows) {
        if (direct_match || (term && normalizeForMatch(ingredient.name).includes(term))) {
          matches.push(ingredient);
        }
      }
      return matches;
    });
  }

  /**
   * Returns ingredients ordered by most recent dish usage (MRU).
   * Used by the ingredient picker in dish-edit to surface "Gần đây".
   */
  async findRecentlyUsed(limit: number): Promise<IngredientListItem[]> {
    return this.read({ op: 'findRecentlyUsed', limit }, () =>
      this.db.query<IngredientRow>(
        `SELECT i.*
       FROM ingredient i
       INNER JOIN (
         SELECT di.ingredient_id,
                MAX(COALESCE(d.updated_at, d.created_at)) AS last_used
           FROM dish_ingredient di
           INNER JOIN dish d ON d.id = di.dish_id
         GROUP BY di.ingredient_id
       ) recent ON recent.ingredient_id = i.id
       ORDER BY recent.last_used DESC
       LIMIT ?`,
        [limit],
      ),
    );
  }

  async getById(id: string): Promise<IngredientListItem | null> {
    return this.read({ op: 'getById', id }, async () => {
      const ingredient = await this.db.getOne<IngredientRow>(
        'SELECT * FROM ingredient WHERE id = ?',
        [id],
      );
      return ingredient ?? null;
    });
  }

  /**
   * Batch-fetch ingredients theo list `id`. Trả về array đúng thứ tự `ids`
   * truyền vào (dropping rows không tồn tại). Dùng cho F-02 sau khi commit
   * AI autofill transaction để bulk-merge cache.
   */
  async findByIds(ids: readonly string[]): Promise<IngredientListItem[]> {
    if (ids.length === 0) {
      return [];
    }
    return this.read({ op: 'findByIds', ids }, async () => {
      const placeholders = ids.map(() => '?').join(',');
      const rows = await this.db.query<IngredientRow>(
        `SELECT * FROM ingredient WHERE id IN (${placeholders})`,
        [...ids],
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ordered: IngredientListItem[] = [];
      for (const id of ids) {
        const row = byId.get(id);
        if (row) ordered.push(row);
      }
      return ordered;
    });
  }

  /**
   * Tìm ingredient có tên trùng (case-insensitive + bỏ dấu) với `name`.
   * Dùng cho F-02 trước khi insert ingredient mới từ AI để tránh duplicate.
   */
  async findByExactName(name: string): Promise<IngredientListItem | null> {
    const normalizedTarget = normalizeForMatch(name);
    if (normalizedTarget === '') {
      return null;
    }
    return this.read({ op: 'findByExactName', name }, async () => {
      const all = await this.db.query<IngredientRow>('SELECT * FROM ingredient');
      for (const row of all) {
        if (normalizeForMatch(row.name) === normalizedTarget) {
          return row;
        }
      }
      return null;
    });
  }

  async insert(data: CreateIngredientInput): Promise<IngredientListItem> {
    const id = uuidv4();
    return this.write({ op: 'insertIngredient', id, data }, () => this.insertLocal(id, data));
  }

  private async insertLocal(id: string, data: CreateIngredientInput): Promise<IngredientListItem> {
    await this.db.execute(
      `INSERT INTO ingredient (
        id, name, category, calories, protein, carbs, fat, fiber, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.name,
        data.category,
        data.calories,
        data.protein,
        data.carbs,
        data.fat,
        data.fiber,
        data.source,
      ],
    );

    return (await this.getById(id)) as IngredientListItem;
  }

  async update(id: string, data: UpdateIngredientInput): Promise<void> {
    await this.write({ op: 'updateIngredient', id, data }, () => this.updateLocal(id, data));
  }

  private async updateLocal(id: string, data: UpdateIngredientInput): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) {
      throw new Error(`Ingredient '${id}' not found.`);
    }

    const fields: [IngredientUpdateColumn | 'source', unknown][] = [];
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) {
        continue;
      }
      if (key === 'source') {
        continue;
      }
      if (!INGREDIENT_UPDATE_COLUMNS.has(key)) {
        throw new Error(`IngredientRepository: update field '${key}' is not allowed.`);
      }
      fields.push([key as IngredientUpdateColumn, value]);
    }
    fields.push(['source', 'manual']);

    if (fields.length === 0) {
      return;
    }

    const setClause = fields.map(([key]) => `${key} = ?`).join(', ');
    const values = fields.map(([, value]) => value);
    await this.db.execute(
      `UPDATE ingredient SET ${setClause}, updated_at = datetime('now') WHERE id = ?`,
      [...values, id],
    );
  }

  async delete(id: string): Promise<void> {
    await this.write({ op: 'deleteIngredient', id }, () =>
      this.db.execute('DELETE FROM ingredient WHERE id = ?', [id]),
    );
  }

  async countDishReferences(id: string): Promise<number> {
    return this.read({ op: 'countDishReferences', id }, async () => {
      const row = await this.db.getOne<{ ref_count: number }>(
        'SELECT COUNT(*) AS ref_count FROM dish_ingredient WHERE ingredient_id = ?',
        [id],
      );
      return row?.ref_count ?? 0;
    });
  }
}
