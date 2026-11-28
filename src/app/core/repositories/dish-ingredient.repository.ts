import { inject, Injectable } from '@angular/core';
import { recipeLinksFromDb, insertRecipeLinks, removeRecipeLinks } from './recipe-editor-rows';
import type { DishIngredientModel } from '../models/management.model';
import { Database } from '../services/database/database';

/**
 * Dish-ingredient repository — gram-only revision (schema v6).
 *
 * Mỗi link chỉ lưu `gram_weight` (đã chuẩn hoá về gram). Không còn unit picker
 * hay normalized_amount + amount_value/unit_id.
 */

export interface CreateDishIngredientInput {
  ingredient_id: string;
  /** Gram weight, must be > 0 (DB CHECK enforces). */
  gram_weight: number;
  /** Optional explicit ordering; defaults to insertion order. */
  sort_order?: number;
}

@Injectable({ providedIn: 'root' })
export class DishIngredientRepository {
  private readonly db = inject(Database);

  async listByDish(dishId: string): Promise<DishIngredientModel[]> {
    return recipeLinksFromDb(this.db, dishId);
  }

  async bulkInsert(dishId: string, items: CreateDishIngredientInput[]): Promise<void> {
    await insertRecipeLinks(this.db, dishId, items);
  }

  async deleteByDish(dishId: string): Promise<void> {
    await removeRecipeLinks(this.db, dishId);
  }
}
